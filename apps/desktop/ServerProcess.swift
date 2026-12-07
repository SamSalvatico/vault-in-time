import Foundation
import Darwin
import Security

struct LauncherLanguage {
    let resourcesDirectory: URL
    let preferenceURL: URL?
    let preferredLanguages: [String]

    var platformDefault: String {
        for locale in preferredLanguages {
            let language = locale.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first
            if language == "en" { return "en" }
            if language == "it" { return "it" }
        }
        return "en"
    }

    var resolved: String {
        if let preferenceURL,
           let saved = try? String(contentsOf: preferenceURL, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
           saved == "en" || saved == "it" {
            return saved
        }
        return platformDefault
    }

    func text(_ key: String) -> String {
        let bundle = Bundle(url: resourcesDirectory.appendingPathComponent(resolved + ".lproj"))
        let fallback = Bundle(url: resourcesDirectory.appendingPathComponent("en.lproj"))?.localizedString(forKey: key, value: nil, table: nil)
        return bundle?.localizedString(forKey: key, value: fallback, table: nil) ?? fallback ?? key
    }
}

enum LauncherKeychain {
    static let prefix = "Vault In Time Keychain: "
    static let lineLimit = 22000

    struct Request: Decodable, Sendable {
        enum Action: String, Decodable, Sendable { case get, set, delete }
        let id: String
        let action: Action
        let key: String
        let value: String?
    }

    static func execute(_ request: Request) throws -> String? {
        let legacy = "app.financiallife.sync." + request.key
        let current = legacy + ".native"
        switch request.action {
        case .get:
            if let value = try read(current) {
                try remove(legacy)
                return value
            }
            if let value = try read(legacy) {
                try write(current, value)
                try remove(legacy)
                return value
            }
        case .set:
            guard let value = request.value else { throw Failure() }
            try write(current, value)
            try remove(legacy)
        case .delete:
            try remove(legacy)
            try remove(current)
        }
        return nil
    }

    static func reply(to request: Request, using execute: (Request) throws -> String?) -> Data? {
        var response: [String: Any] = ["id": request.id, "value": NSNull()]
        do {
            if let value = try execute(request) { response["value"] = value }
        } catch {
            response["error"] = true
        }
        guard let data = try? JSONSerialization.data(withJSONObject: response, options: .withoutEscapingSlashes) else { return nil }
        return Data(prefix.utf8) + data + Data([10])
    }

    private struct Failure: Error {}

    private static func query(_ service: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrAccount as String: "financial-life",
         kSecAttrService as String: service]
    }

    private static func valid(_ value: String) -> Bool {
        guard value.utf8.count <= 21336, let decoded = Data(base64Encoded: value) else { return false }
        return !decoded.isEmpty && decoded.count <= 16000 && decoded.base64EncodedString() == value
    }

    private static func read(_ service: String) throws -> String? {
        var attributes = query(service)
        attributes[kSecReturnData as String] = true
        attributes[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = result as? Data,
              let value = String(data: bytes, encoding: .utf8), valid(value) else { throw Failure() }
        return value
    }

    private static func write(_ service: String, _ value: String) throws {
        guard valid(value) else { throw Failure() }
        let attributes = query(service)
        // A nil trusted list restricts protected access to this native launcher.
        var access: SecAccess?
        guard SecAccessCreate("Vault In Time" as CFString, nil, &access) == errSecSuccess,
              let access else { throw Failure() }
        let payload: [String: Any] = [kSecValueData as String: Data(value.utf8), kSecAttrAccess as String: access]
        var status = SecItemUpdate(attributes as CFDictionary, payload as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(attributes.merging(payload) { _, value in value } as CFDictionary, nil)
        }
        guard status == errSecSuccess, try read(service) == value else { throw Failure() }
    }

    private static func remove(_ service: String) throws {
        let status = SecItemDelete(query(service) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure() }
    }
}

/// Owns one local server. All callbacks and mutable state stay on the main actor.
@MainActor
final class ServerProcess {
    static let brandedHostname = "vault-in-time.localhost"
    static let languagePreferenceFile = "app-language"
    let resourcesDirectory: URL
    let dataDirectory: URL
    private let port: Int?
    private let useBrandedHostname: Bool
    var onReady: ((URL) -> Void)?
    var onExit: ((Int32) -> Void)?
    private(set) var serverURL: URL?
    private(set) var isStopping = false
    private var child: Process?
    private var input: Pipe?
    private var output: Pipe?
    private var log: FileHandle?
    private var pendingOutput = Data()
    private var droppingLine = false
    private let keychainQueue = DispatchQueue(label: "app.financiallife.keychain")
    private let keychain: @Sendable (LauncherKeychain.Request) throws -> String?
    private var startupTimer: Timer?
    private var preparingDatabase = false
    private(set) var startupTimedOut = false

    var isRunning: Bool { child?.isRunning ?? false }
    var processIdentifier: Int32 { child?.processIdentifier ?? 0 }

    init(resourcesDirectory: URL, dataDirectory: URL, port: Int? = nil, useBrandedHostname: Bool = false,
         keychain: @escaping @Sendable (LauncherKeychain.Request) throws -> String? = LauncherKeychain.execute) {
        self.resourcesDirectory = resourcesDirectory
        self.dataDirectory = dataDirectory
        self.port = port
        self.useBrandedHostname = useBrandedHostname
        self.keychain = keychain
    }

    var needsSetup: Bool {
        let database = dataDirectory.appendingPathComponent("financial-life.sqlite").resolvingSymlinksInPath()
        return !FileManager.default.fileExists(atPath: database.path + ".access/state.json")
    }

    /// The capability travels through a separate pipe, never the server log.
    func accessURL(purpose: String) throws -> URL {
        guard let serverURL, ["setup", "recover"].contains(purpose) else { throw CocoaError(.fileReadUnknown) }
        let command = Process(), result = Pipe()
        let app = resourcesDirectory.appendingPathComponent("app", isDirectory: true)
        command.executableURL = resourcesDirectory.appendingPathComponent("bin/node")
        command.arguments = [app.appendingPathComponent("apps/api/src/access-cli.ts").path, purpose, "--database", dataDirectory.appendingPathComponent("financial-life.sqlite").path, "--ui-origin", serverURL.absoluteString]
        command.currentDirectoryURL = app
        command.environment = ProcessInfo.processInfo.environment.filter { ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL"].contains($0.key) }
        command.environment?["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        command.standardOutput = result
        command.standardError = FileHandle.nullDevice
        try command.run()
        let bytes = result.fileHandleForReading.readDataToEndOfFile()
        command.waitUntilExit()
        guard command.terminationStatus == 0,
              let value = String(data: bytes, encoding: .utf8),
              let url = URL(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
              url.scheme == "http", url.host == serverURL.host,
              (url.port ?? 80) == serverURL.port, url.user == nil, url.password == nil,
              url.fragment != nil else { throw CocoaError(.fileReadUnknown) }
        return url
    }

    /// False means another launcher or its draining child still owns this dataset.
    func start() throws -> Bool {
        let files = FileManager.default
        try files.createDirectory(at: dataDirectory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: dataDirectory.path)
        let descriptor = Darwin.open(dataDirectory.appendingPathComponent("server.log").path, O_CREAT | O_RDWR | O_APPEND | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw posixError() }
        guard flock(descriptor, LOCK_EX | LOCK_NB) == 0 else {
            let code = errno
            Darwin.close(descriptor)
            if code == EWOULDBLOCK { return false }
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(code))
        }
        let log = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        self.log = log
        // The child's stderr inherits this locked file description. If the launcher
        // crashes, the lock remains held until the child finishes its safe shutdown.
        guard fchmod(descriptor, 0o600) == 0, ftruncate(descriptor, 0) == 0 else {
            self.log = nil
            throw posixError()
        }
        let child = Process(), input = Pipe(), output = Pipe()
        self.child = child
        self.input = input
        self.output = output
        let app = resourcesDirectory.appendingPathComponent("app", isDirectory: true)
        child.executableURL = resourcesDirectory.appendingPathComponent("bin/node")
        child.arguments = [app.appendingPathComponent("apps/api/src/index.ts").path]
        child.currentDirectoryURL = app
        let inherited = ProcessInfo.processInfo.environment
        var environment = inherited.filter { ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL"].contains($0.key) }
        environment["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        environment["NODE_ENV"] = "production"
        environment["PORT"] = port.map { String($0) } ?? "auto"
        environment["FINANCIAL_LIFE_DB"] = dataDirectory.appendingPathComponent("financial-life.sqlite").path
        environment["FINANCIAL_LIFE_LAUNCHER"] = "1"
        environment["FINANCIAL_LIFE_NATIVE_KEYCHAIN"] = "1"
        environment["FINANCIAL_LIFE_APP_LANGUAGE_PATH"] = dataDirectory.appendingPathComponent(Self.languagePreferenceFile).path
        environment["FINANCIAL_LIFE_APP_LANGUAGE_DEFAULT"] = LauncherLanguage(
            resourcesDirectory: resourcesDirectory, preferenceURL: nil, preferredLanguages: Locale.preferredLanguages
        ).platformDefault
        if useBrandedHostname { environment["FINANCIAL_LIFE_BRANDED_HOST"] = "1" }
        child.environment = environment
        child.standardInput = input
        child.standardOutput = output
        child.standardError = log
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.consume(data) }
        }
        child.terminationHandler = { [weak self] process in
            let status = process.terminationStatus
            DispatchQueue.main.async { self?.finished(status) }
        }
        do { try child.run() }
        catch {
            output.fileHandleForReading.readabilityHandler = nil
            self.input = nil
            self.output = nil
            self.log = nil
            self.child = nil
            throw error
        }
        scheduleStartupTimeout(20)
        return true
    }

    private func scheduleStartupTimeout(_ seconds: TimeInterval) {
        startupTimer?.invalidate()
        startupTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.serverURL == nil, !self.isStopping else { return }
                self.startupTimedOut = true
                self.stop()
            }
        }
    }

    func stop() {
        guard !isStopping else { return }
        isStopping = true
        startupTimer?.invalidate()
        if let child, child.isRunning { child.terminate() }
        try? input?.fileHandleForWriting.close()
    }

    private func consume(_ data: Data) {
        for byte in data {
            if byte == 10 {
                if !droppingLine { consumeLine(pendingOutput) }
                droppingLine = false
                pendingOutput.removeAll(keepingCapacity: true)
            } else if !droppingLine {
                if pendingOutput.count < LauncherKeychain.lineLimit { pendingOutput.append(byte) }
                else { droppingLine = true; pendingOutput.removeAll(keepingCapacity: true) }
            }
        }
    }

    private func consumeLine(_ data: Data) {
        let line = String(decoding: data, as: UTF8.self)
        if line == "Vault In Time: preparing database", serverURL == nil, !isStopping, !preparingDatabase {
            preparingDatabase = true
            scheduleStartupTimeout(180)
        }
        if line.hasPrefix(LauncherKeychain.prefix) {
            let payload = Data(line.dropFirst(LauncherKeychain.prefix.count).utf8)
            guard !isStopping,
                  let request = try? JSONDecoder().decode(LauncherKeychain.Request.self, from: payload),
                  request.id.wholeMatch(of: /[0-9a-f]{32}/) != nil,
                  request.key.wholeMatch(of: /[0-9a-f]{64}/) != nil else { return }
            keychainQueue.async { [weak self, keychain] in
                guard let response = LauncherKeychain.reply(to: request, using: keychain) else { return }
                DispatchQueue.main.async { [weak self] in
                    guard let self, !self.isStopping else { return }
                    try? self.input?.fileHandleForWriting.write(contentsOf: response)
                }
            }
        } else {
            try? log?.write(contentsOf: data + Data([10]))
            let prefix = "Financial Life: "
            guard serverURL == nil, !isStopping, line.hasPrefix(prefix),
                  let url = URL(string: String(line.dropFirst(prefix.count))),
                  url.scheme == "http", url.user == nil, url.password == nil,
                  url.path.isEmpty, url.query == nil, url.fragment == nil,
                  url.host == "127.0.0.1" || (useBrandedHostname && url.host == Self.brandedHostname),
                  let actualPort = url.port, actualPort > 0,
                  port == nil || port == 0 || actualPort == port else { return }
            startupTimer?.invalidate()
            serverURL = url
            onReady?(url)
        }
    }

    private func finished(_ status: Int32) {
        startupTimer?.invalidate()
        output?.fileHandleForReading.readabilityHandler = nil
        input = nil
        output = nil
        log = nil
        onExit?(status)
    }

    private func posixError() -> NSError {
        NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
    }
}

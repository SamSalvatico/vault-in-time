import Foundation
import Darwin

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
    private var pendingOutput = ""
    private var startupTimer: Timer?
    private(set) var startupTimedOut = false

    var isRunning: Bool { child?.isRunning ?? false }
    var processIdentifier: Int32 { child?.processIdentifier ?? 0 }

    init(resourcesDirectory: URL, dataDirectory: URL, port: Int? = nil, useBrandedHostname: Bool = false) {
        self.resourcesDirectory = resourcesDirectory
        self.dataDirectory = dataDirectory
        self.port = port
        self.useBrandedHostname = useBrandedHostname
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
        startupTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.serverURL == nil, !self.isStopping else { return }
                self.startupTimedOut = true
                self.stop()
            }
        }
        return true
    }

    func stop() {
        guard !isStopping else { return }
        isStopping = true
        startupTimer?.invalidate()
        if let child, child.isRunning { child.terminate() }
        try? input?.fileHandleForWriting.close()
    }

    private func consume(_ data: Data) {
        try? log?.write(contentsOf: data)
        pendingOutput += String(decoding: data, as: UTF8.self)
        while let newline = pendingOutput.firstIndex(of: "\n") {
            let line = String(pendingOutput[..<newline])
            pendingOutput.removeSubrange(...newline)
            let prefix = "Financial Life: "
            guard serverURL == nil, !isStopping, line.hasPrefix(prefix),
                  let url = URL(string: String(line.dropFirst(prefix.count))),
                  url.scheme == "http", url.user == nil, url.password == nil,
                  url.path.isEmpty, url.query == nil, url.fragment == nil,
                  url.host == "127.0.0.1" || (useBrandedHostname && url.host == Self.brandedHostname),
                  let actualPort = url.port, actualPort > 0,
                  port == nil || port == 0 || actualPort == port else { continue }
            startupTimer?.invalidate()
            serverURL = url
            onReady?(url)
        }
        if pendingOutput.count > 8192 { pendingOutput = "" }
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

import Foundation
import Darwin

@main
struct ServerProcessTests {
    @MainActor static func main() {
        let arguments = CommandLine.arguments
        if arguments[1] == "match-tab" {
            let origin = URL(string: arguments[2])!
            let selectedIndex = Int(arguments[3])!
            let tabs = arguments.dropFirst(4).map { $0.split(separator: "|", maxSplits: 1) }
            let match = BrowserTabs.matchingIndex(
                urls: tabs.map { String($0[0]) },
                titles: tabs.map { $0.count == 2 ? String($0[1]) : nil },
                selectedIndex: selectedIndex,
                origin: origin
            )
            print(match.map(String.init) ?? "none")
            return
        }
        if arguments[3] == "language" {
            let language = LauncherLanguage(
                resourcesDirectory: URL(fileURLWithPath: arguments[1]),
                preferenceURL: URL(fileURLWithPath: arguments[2]),
                preferredLanguages: Array(arguments.dropFirst(4))
            )
            print(language.resolved)
            print(language.text("startupFailed"))
            return
        }
        let server = ServerProcess(
            resourcesDirectory: URL(fileURLWithPath: arguments[1]),
            dataDirectory: URL(fileURLWithPath: arguments[2]),
            port: Int(arguments[3]),
            useBrandedHostname: arguments[4] == "true",
            keychain: { request in
                guard request.action == .get else { return nil }
                return Data(String(repeating: "ab", count: 32).utf8).base64EncodedString()
            }
        )
        server.onReady = { url in
            print("READY:\(url.absoluteString)")
            fflush(stdout)
        }
        server.onExit = { status in
            print("EXIT:\(status)")
            fflush(stdout)
            exit(status)
        }
        do {
            guard try server.start() else {
                print("ALREADY_RUNNING")
                exit(0)
            }
            print("PID:\(server.processIdentifier)")
            fflush(stdout)
        } catch {
            fputs("START_ERROR:\(error.localizedDescription)\n", stderr)
            exit(1)
        }
        let input = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: .main)
        input.setEventHandler {
            var bytes = [UInt8](repeating: 0, count: 100)
            let count = read(STDIN_FILENO, &bytes, bytes.count)
            let command = String(decoding: bytes.prefix(max(0, count)), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            if command == "setup-status" {
                print("NEEDS_SETUP:\(server.needsSetup)")
                fflush(stdout)
                return
            }
            if ["setup", "recover"].contains(command) {
                do { print("ACCESS_URL:\(try server.accessURL(purpose: command).absoluteString)"); fflush(stdout) }
                catch { print("ACCESS_ERROR"); fflush(stdout) }
                return
            }
            if count <= 0 || String(decoding: bytes.prefix(max(0, count)), as: UTF8.self).contains("quit") {
                input.cancel()
                server.stop()
            }
        }
        input.resume()
        RunLoop.main.run()
    }
}

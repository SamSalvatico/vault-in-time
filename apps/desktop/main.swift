import AppKit

@MainActor
final class ApplicationDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var server: ServerProcess?
    private var quitting = false
    private let openNotification = NSNotification.Name("app.financiallife.desktop.open")
    private let reuseBrowserTabPreference = "reuseBrowserTab"
    private var openItem: NSMenuItem?
    private var reuseBrowserTabItem: NSMenuItem?
    private var openingBrowser = false
    private var setupItem: NSMenuItem?
    private var resetItem: NSMenuItem?
    private var quitItem: NSMenuItem?

    private var language: LauncherLanguage {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        let data = server?.dataDirectory ?? support?.appendingPathComponent("Financial Life", isDirectory: true)
        return LauncherLanguage(
            resourcesDirectory: Bundle.main.resourceURL ?? Bundle.main.bundleURL,
            preferenceURL: data?.appendingPathComponent(ServerProcess.languagePreferenceFile),
            preferredLanguages: Locale.preferredLanguages
        )
    }

    private var canSetUpPIN: Bool {
        !quitting && server?.serverURL != nil && server?.needsSetup == true
    }

    private var defaultBrowserSupportsBrandedHostname: Bool {
        let address = URL(string: "http://\(ServerProcess.brandedHostname)")!
        guard let application = NSWorkspace.shared.urlForApplication(toOpen: address) else { return false }
        switch Bundle(url: application)?.bundleIdentifier {
        case "com.google.Chrome", "org.chromium.Chromium", "com.microsoft.edgemac", "com.brave.Browser",
             "com.vivaldi.Vivaldi", "com.operasoftware.Opera", "org.mozilla.firefox":
            return true
        case "com.apple.Safari", "com.apple.SafariTechnologyPreview":
            if #available(macOS 26.0, *) { return true }
            return false
        default:
            return false
        }
    }

    private var reusesBrowserTab: Bool {
        UserDefaults.standard.bool(forKey: reuseBrowserTabPreference)
    }

    private func tabBrowser(for url: URL) -> (BrowserTabs, URL)? {
        guard let app = NSWorkspace.shared.urlForApplication(toOpen: url),
              let id = Bundle(url: app)?.bundleIdentifier,
              let browser = BrowserTabs(rawValue: id) else { return nil }
        return (browser, app)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu(), appItem = NSMenuItem(), appMenu = NSMenu()
        let open = NSMenuItem(title: language.text("openVault"), action: #selector(openBrowser), keyEquivalent: "o")
        open.target = self
        open.isEnabled = false
        appMenu.autoenablesItems = false
        appMenu.delegate = self
        appMenu.addItem(open)
        let reuseTab = NSMenuItem(title: language.text("reuseBrowserTab"), action: #selector(toggleBrowserTabReuse), keyEquivalent: "")
        reuseTab.target = self
        reuseTab.isEnabled = false
        reuseBrowserTabItem = reuseTab
        appMenu.addItem(reuseTab)
        let setup = NSMenuItem(title: language.text("setUpAppPin"), action: #selector(setUpPIN), keyEquivalent: "")
        setup.target = self
        setup.isHidden = true
        setupItem = setup
        appMenu.addItem(setup)
        let reset = NSMenuItem(title: language.text("resetAppPin"), action: #selector(resetPIN), keyEquivalent: "")
        reset.target = self
        reset.isEnabled = false
        resetItem = reset
        appMenu.addItem(reset)
        appMenu.addItem(.separator())
        let quit = NSMenuItem(title: language.text("quitVault"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        quitItem = quit
        appMenu.addItem(quit)
        appItem.submenu = appMenu
        menu.addItem(appItem)
        NSApp.mainMenu = menu
        openItem = open
        DistributedNotificationCenter.default().addObserver(self, selector: #selector(openBrowser), name: openNotification, object: nil)
        do {
            guard let resources = Bundle.main.resourceURL else { throw CocoaError(.fileNoSuchFile) }
            let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            let owner = ServerProcess(
                resourcesDirectory: resources,
                dataDirectory: support.appendingPathComponent("Financial Life", isDirectory: true),
                useBrandedHostname: defaultBrowserSupportsBrandedHostname
            )
            server = owner
            owner.onReady = { [weak self] _ in
                guard let self else { return }
                self.openItem?.isEnabled = true
                self.resetItem?.isEnabled = true
                if self.canSetUpPIN { self.setUpPIN() }
                else { self.openBrowser() }
            }
            owner.onExit = { [weak self] _ in
                guard let self else { return }
                if self.quitting { NSApp.reply(toApplicationShouldTerminate: true) }
                else {
                    self.fail(self.language.text("serverStopped"))
                }
            }
            if try !owner.start() {
                DistributedNotificationCenter.default().postNotificationName(openNotification, object: nil, userInfo: nil, deliverImmediately: true)
                NSApp.terminate(nil)
            }
        } catch {
            fail(language.text("startupHelp") + "\n\n" + error.localizedDescription)
        }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        openItem?.title = language.text(quitting ? "stoppingVault" : "openVault")
        reuseBrowserTabItem?.title = language.text("reuseBrowserTab")
        reuseBrowserTabItem?.state = reusesBrowserTab ? .on : .off
        reuseBrowserTabItem?.isEnabled = !quitting && (reusesBrowserTab || server?.serverURL.flatMap { tabBrowser(for: $0) } != nil)
        setupItem?.title = language.text("setUpAppPin")
        resetItem?.title = language.text("resetAppPin")
        quitItem?.title = language.text("quitVault")
        setupItem?.isHidden = !canSetUpPIN
    }

    @objc private func setUpPIN() {
        guard canSetUpPIN else { return }
        openAccess(purpose: "setup")
    }

    private func openAccess(purpose: String) {
        do {
            guard let server else { return }
            let url = try server.accessURL(purpose: purpose)
            if NSWorkspace.shared.open(url) { return }
        } catch {
            if purpose == "setup" && !canSetUpPIN { return }
        }
        let alert = NSAlert()
        alert.messageText = language.text(purpose == "setup" ? "pinSetupFailed" : "pinRecoveryFailed")
        let action = language.text(purpose == "setup" ? "setUpAppPin" : "resetAppPin")
        alert.informativeText = String(format: language.text("retryAccess"), action)
        alert.addButton(withTitle: language.text("ok"))
        alert.runModal()
    }

    @objc private func resetPIN() {
        guard !quitting, server?.serverURL != nil else { return }
        let alert = NSAlert()
        alert.messageText = language.text("resetPinQuestion")
        alert.informativeText = language.text("resetPinHelp")
        alert.addButton(withTitle: language.text("confirmResetPin"))
        alert.addButton(withTitle: language.text("cancel"))
        if alert.runModal() == .alertFirstButtonReturn { openAccess(purpose: "recover") }
    }

    @objc private func openBrowser() {
        guard !quitting, !openingBrowser, let url = server?.serverURL else { return }
        guard reusesBrowserTab, let (browser, _) = tabBrowser(for: url),
              let running = NSRunningApplication.runningApplications(withBundleIdentifier: browser.rawValue).first else {
            openBrowserURL(url)
            return
        }
        openingBrowser = true
        let pid = running.processIdentifier
        Task {
            let focused = await Task.detached { browser.focus(origin: url, pid: pid) }.value
            openingBrowser = false
            guard !quitting, server?.serverURL == url else { return }
            if focused {
                if running.isActive { return }
                if #available(macOS 14.0, *) {
                    NSApp.yieldActivation(to: running)
                    if running.activate(from: .current, options: []) { return }
                } else if running.activate(options: .activateIgnoringOtherApps) { return }
            }
            openBrowserURL(url)
        }
    }

    @objc private func toggleBrowserTabReuse() {
        guard !quitting else { return }
        if reusesBrowserTab {
            UserDefaults.standard.set(false, forKey: reuseBrowserTabPreference)
            return
        }
        guard let url = server?.serverURL, let (browser, application) = tabBrowser(for: url) else { return }
        UserDefaults.standard.set(true, forKey: reuseBrowserTabPreference)
        Task {
            let config = NSWorkspace.OpenConfiguration()
            config.activates = false
            let running = NSRunningApplication.runningApplications(withBundleIdentifier: browser.rawValue).first
            let target = if let running { running } else {
                try? await NSWorkspace.shared.openApplication(at: application, configuration: config)
            }
            guard !quitting, reusesBrowserTab, let pid = target?.processIdentifier else { return }
            await Task.detached { BrowserTabs.requestPermission(for: pid) }.value
        }
    }

    private func openBrowserURL(_ url: URL) {
        if !NSWorkspace.shared.open(url) {
            let alert = NSAlert()
            alert.messageText = language.text("browserFailed")
            alert.informativeText = language.text("browserHelp")
            alert.addButton(withTitle: language.text("ok"))
            alert.runModal()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openBrowser()
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let server, server.isRunning else { return .terminateNow }
        quitting = true
        openItem?.isEnabled = false
        resetItem?.isEnabled = false
        openItem?.title = language.text("stoppingVault")
        server.stop()
        return .terminateLater
    }

    private func fail(_ message: String) {
        let alert = NSAlert()
        alert.messageText = language.text("startupFailed")
        alert.informativeText = message
        alert.addButton(withTitle: language.text("ok"))
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let application = NSApplication.shared
let delegate = ApplicationDelegate()
application.setActivationPolicy(.regular)
application.delegate = delegate
application.run()

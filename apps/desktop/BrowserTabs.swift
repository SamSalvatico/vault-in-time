import Carbon
import Foundation

enum BrowserTabs: String, Sendable {
    case safari = "com.apple.Safari"
    case chrome = "com.google.Chrome"

    static func matchingIndex(urls: [String?], titles: [String?], selectedIndex: Int, origin: URL) -> Int? {
        func matches(_ index: Int) -> Bool {
            guard let address = urls[index], let tab = URL(string: address),
                  tab.scheme == origin.scheme, tab.host == origin.host, tab.port == origin.port else {
                return false
            }
            return origin.host != "127.0.0.1" || (titles.indices.contains(index) && titles[index] == "Vault In Time")
        }

        if selectedIndex > 0 && selectedIndex <= urls.count && matches(selectedIndex - 1) {
            return selectedIndex
        }
        return urls.indices.first(where: matches).map { $0 + 1 }
    }

    static func requestPermission(for pid: pid_t) {
        let target = NSAppleEventDescriptor(processIdentifier: pid)
        guard let address = target.aeDesc else { return }
        _ = AEDeterminePermissionToAutomateTarget(address, kAECoreSuite, kAEGetData, true)
    }

    func focus(origin: URL, pid: pid_t) -> Bool {
        let browser = BrowserEvents(pid: pid)
        var allValue = OSType(kAEAll)
        guard let all = NSAppleEventDescriptor(descriptorType: typeAbsoluteOrdinal, bytes: &allValue, length: MemoryLayout<OSType>.size) else {
            return false
        }
        let windows = specifier("cwin", form: formAbsolutePosition, key: all, in: .null())
        do {
            for id in try browser.get(property("ID  ", of: windows)).items {
                let window = specifier("cwin", form: formUniqueID, key: id, in: .null())
                do {
                    if try focusTab(in: window, allTabs: all, origin: origin, browser: browser) { return true }
                } catch let error as NSError where error.domain == NSOSStatusErrorDomain &&
                    [Int(errAENoSuchObject), Int(errAEIllegalIndex)].contains(error.code) {
                    continue
                }
            }
        } catch {
            // Apple event errors can include tab URLs. The caller falls back to opening Vault.
        }
        return false
    }

    private func focusTab(in window: NSAppleEventDescriptor, allTabs: NSAppleEventDescriptor, origin: URL, browser: BrowserEvents) throws -> Bool {
        let tabClass: StaticString = self == .safari ? "bTab" : "CrTb"
        let urlProperty: StaticString = self == .safari ? "pURL" : "URL "
        let numericAddress = origin.host == "127.0.0.1"
        let tabs = specifier(tabClass, form: formAbsolutePosition, key: allTabs, in: window)
        let urls = try browser.get(property(urlProperty, of: tabs)).items.map(\.stringValue)
        guard !urls.isEmpty else { return false }
        let titles = numericAddress ? try browser.get(property("pnam", of: tabs)).items.map(\.stringValue) : []
        let activeTab = property(self == .safari ? "cTab" : "acTa", of: window)
        let index = self == .safari ? property("pidx", of: activeTab) : property("acTI", of: window)
        let selected = Int(try browser.get(index).int32Value)
        guard let match = Self.matchingIndex(urls: urls, titles: titles, selectedIndex: selected, origin: origin) else {
            return false
        }

        func stillMatches(_ reference: NSAppleEventDescriptor) throws -> Bool {
            let url = try browser.get(property(urlProperty, of: reference)).stringValue
            let title = numericAddress ? try browser.get(property("pnam", of: reference)).stringValue : nil
            return Self.matchingIndex(urls: [url], titles: [title], selectedIndex: 1, origin: origin) != nil
        }

        // Tab positions can change between Apple events.
        if match != selected {
            let position = NSAppleEventDescriptor(int32: Int32(match))
            let tab = specifier(tabClass, form: formAbsolutePosition, key: position, in: window)
            guard try stillMatches(tab) else { return false }
            if self == .safari {
                try browser.set(activeTab, to: tab)
            } else {
                try browser.set(index, to: position)
            }
        }
        guard try stillMatches(activeTab) else { return false }
        let minimized = property("pmnd", of: window)
        if try browser.get(minimized).booleanValue {
            try browser.set(minimized, to: NSAppleEventDescriptor(boolean: false))
        }
        try browser.set(property("pidx", of: window), to: NSAppleEventDescriptor(int32: 1))
        return true
    }
}

private struct BrowserEvents {
    let pid: pid_t

    func get(_ object: NSAppleEventDescriptor) throws -> NSAppleEventDescriptor {
        try send(kAEGetData, to: object)
    }

    func set(_ object: NSAppleEventDescriptor, to value: NSAppleEventDescriptor) throws {
        _ = try send(kAESetData, to: object, value: value)
    }

    private func send(_ id: AEEventID, to object: NSAppleEventDescriptor, value: NSAppleEventDescriptor? = nil) throws -> NSAppleEventDescriptor {
        let event = NSAppleEventDescriptor(eventClass: kAECoreSuite, eventID: id,
                                          targetDescriptor: NSAppleEventDescriptor(processIdentifier: pid),
                                          returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID))
        event.setParam(object, forKeyword: keyDirectObject)
        if let value { event.setParam(value, forKeyword: keyAEData) }
        let noConsentPrompt = NSAppleEventDescriptor.SendOptions(rawValue: UInt(kAEDoNotPromptForUserConsent))
        let reply = try event.sendEvent(options: [.waitForReply, .neverInteract, noConsentPrompt], timeout: 1)
        if let status = reply.paramDescriptor(forKeyword: keyErrorNumber), status.int32Value != 0 {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status.int32Value))
        }
        return reply.paramDescriptor(forKeyword: keyDirectObject) ?? .null()
    }
}

private func code(_ name: StaticString) -> OSType {
    name.withUTF8Buffer { $0.reduce(0) { ($0 << 8) | OSType($1) } }
}

private func property(_ name: StaticString, of object: NSAppleEventDescriptor) -> NSAppleEventDescriptor {
    specifier("prop", form: formPropertyID, key: NSAppleEventDescriptor(typeCode: code(name)), in: object)
}

private func specifier(_ type: StaticString, form: Int, key: NSAppleEventDescriptor, in container: NSAppleEventDescriptor) -> NSAppleEventDescriptor {
    let record = NSAppleEventDescriptor.record()
    record.setDescriptor(NSAppleEventDescriptor(typeCode: code(type)), forKeyword: AEKeyword(keyAEDesiredClass))
    record.setDescriptor(NSAppleEventDescriptor(enumCode: OSType(form)), forKeyword: AEKeyword(keyAEKeyForm))
    record.setDescriptor(key, forKeyword: AEKeyword(keyAEKeyData))
    record.setDescriptor(container, forKeyword: AEKeyword(keyAEContainer))
    return record.coerce(toDescriptorType: typeObjectSpecifier)!
}

private extension NSAppleEventDescriptor {
    var items: [NSAppleEventDescriptor] {
        (0..<numberOfItems).map { atIndex($0 + 1) ?? .null() }
    }
}

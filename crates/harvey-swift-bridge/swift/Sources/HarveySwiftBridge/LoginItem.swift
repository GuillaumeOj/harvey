import Foundation
import ServiceManagement

// `SMAppService.mainApp` behind a C ABI. Only integers cross it, so the package needs no dependency and no error text
// can reach a log. Declared again in `src/macos.rs`: keep both in sync. Never call these on the main thread.

/// The raw `SMAppService.Status`: 0 not registered, 1 enabled, 2 requires approval, 3 not found.
@_cdecl("harvey_login_item_status")
public func harveyLoginItemStatus() -> Int {
    SMAppService.mainApp.status.rawValue
}

/// Registers the app as a login item. 0 on success, otherwise the `NSError` code.
@_cdecl("harvey_login_item_register")
public func harveyLoginItemRegister() -> Int {
    errorCode { try SMAppService.mainApp.register() }
}

/// Unregisters the app. 0 on success, otherwise the `NSError` code.
@_cdecl("harvey_login_item_unregister")
public func harveyLoginItemUnregister() -> Int {
    errorCode { try SMAppService.mainApp.unregister() }
}

/// Opens System Settings › General › Login Items.
@_cdecl("harvey_open_login_items_settings")
public func harveyOpenLoginItemsSettings() {
    SMAppService.openSystemSettingsLoginItems()
}

/// 0 when `body` succeeds, otherwise its error's code (-1 for a code of 0, which would read as success).
private func errorCode(_ body: () throws -> Void) -> Int {
    do {
        try body()
        return 0
    } catch {
        let code = (error as NSError).code
        return code == 0 ? -1 : code
    }
}

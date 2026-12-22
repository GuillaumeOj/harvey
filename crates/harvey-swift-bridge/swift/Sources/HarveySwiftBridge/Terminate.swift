import AppKit
import ObjectiveC

// `applicationShouldTerminate:` for tao's app delegate, which does not implement it: Dock › Quit, logout and shutdown
// call `terminate:`, and without this method the process ends at once. Declared again in `src/macos.rs`.

/// Adds `applicationShouldTerminate:` to the class of the current app delegate; it answers what `callback` returns, a
/// raw `NSApplication.TerminateReply`. Never replaces an existing method. 0 on success, 1 when there is no delegate,
/// 2 off the main thread, 3 when the delegate already has the method.
@_cdecl("harvey_install_should_terminate")
public func harveyInstallShouldTerminate(_ callback: @convention(c) @Sendable () -> Int) -> Int {
    guard Thread.isMainThread else { return 2 }
    return MainActor.assumeIsolated {
        guard let delegate = NSApplication.shared.delegate else { return 1 }
        let selector = #selector(NSApplicationDelegate.applicationShouldTerminate(_:))
        guard !delegate.responds(to: selector) else { return 3 }
        let method: @convention(block) (AnyObject, AnyObject) -> UInt = { _, _ in UInt(bitPattern: callback()) }
        // NSUInteger (id self, SEL _cmd, id sender)
        let added = class_addMethod(type(of: delegate), selector, imp_implementationWithBlock(method), "Q@:@")
        return added ? 0 : 3
    }
}

/// Tells AppKit, which waits since `callback` answered « later », to end the process. Any thread. Runs in every common
/// run-loop mode (AppKit waits in the modal panel one) and on a turn of its own, outside tao's event handler:
/// `applicationWillTerminate:` takes the lock that handler holds.
@_cdecl("harvey_reply_should_terminate")
public func harveyReplyShouldTerminate() {
    let main = CFRunLoopGetMain()
    CFRunLoopPerformBlock(main, CFRunLoopMode.commonModes.rawValue) {
        MainActor.assumeIsolated {
            NSApplication.shared.reply(toApplicationShouldTerminate: true)
        }
    }
    CFRunLoopWakeUp(main)
}

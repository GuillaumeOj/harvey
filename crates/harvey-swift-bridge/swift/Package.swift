// swift-tools-version: 6.0
// 6.0 and not newer: CI builds this package with the Xcode 16.4 toolchain (Swift 6.1) of the macos-15 runners.
// No dependency: the C ABI only carries integers and one function pointer (see Sources/HarveySwiftBridge/).
import PackageDescription

// The package, the library and the module share one name: swift-rs links `lib<package>.a`, and with Xcode 27 it only
// exports the `@_cdecl` symbols of the module named like the package.
let package = Package(
    name: "HarveySwiftBridge",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "HarveySwiftBridge", type: .static, targets: ["HarveySwiftBridge"])
    ],
    targets: [
        .target(name: "HarveySwiftBridge")
    ]
)

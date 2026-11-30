// SPIKE(#26): Swift → UniFFI → Rust round trip, and the French error mapping.

import XCTest

final class SpikeStoreTests: XCTestCase {
    /// One test method: `spike_open` binds the process to one directory, so order matters.
    func testOpenIncrementAndErrors() throws {
        let base = FileManager.default.temporaryDirectory
            .appendingPathComponent("harvey-spike-\(UUID().uuidString)", isDirectory: true)
        let dir = base.appendingPathComponent(Spike.dataDirName, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: base) }

        // Calls before open fail with NotOpen.
        XCTAssertThrowsError(try spikeCounterGet()) { error in
            XCTAssertEqual(error as? FfiError, .NotOpen)
        }
        // The extension never creates the folder: a missing dir is NotInitialized.
        XCTAssertThrowsError(try SpikeStore.open(dataDirectory: dir)) { error in
            XCTAssertEqual(error as? FfiError, .NotInitialized)
            XCTAssertEqual(SpikeState.from(error: error), .failure("Ouvrez Harvey une première fois"))
        }

        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try SpikeStore.open(dataDirectory: dir)
        try SpikeStore.open(dataDirectory: dir)  // idempotent
        XCTAssertEqual(try spikeCounterGet(), 0)
        XCTAssertEqual(try spikeCounterIncrement(), 1)
        XCTAssertEqual(try spikeCounterIncrement(), 2)
        XCTAssertEqual(try spikeCounterGet(), 2)

        XCTAssertThrowsError(try spikeSchemaCheck(expected: 42)) { error in
            XCTAssertEqual(error as? FfiError, .SchemaMismatch(found: 0, expected: 42))
            XCTAssertEqual(SpikeState.from(error: error), .failure("Ouvrez Harvey pour mettre à jour"))
        }
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("spike.sqlite").path))

        let info = spikeRuntimeInfo()
        XCTAssertTrue(["tokio-current-thread+sqlx", "sync+rusqlite"].contains(info.variant), info.variant)
        XCTAssertGreaterThan(info.physFootprintBytes, 0)
        XCTAssertGreaterThan(Footprint.current(), 0)
    }

    func testAppGroupIDRejectsMissingTeam() {
        // The test bundle has no HarveyAppGroup key; an unsigned build yields ".com.harvey.dev".
        XCTAssertNil(SpikeStore.appGroupID(bundle: Bundle(for: Self.self)))
        XCTAssertThrowsError(try SpikeStore.dataDirectory(bundle: Bundle(for: Self.self))) { error in
            XCTAssertEqual(error as? SpikeStoreError, .noAppGroup(""))
            XCTAssertEqual(SpikeStore.message(for: error), "Groupe d'apps indisponible")
        }
    }
}

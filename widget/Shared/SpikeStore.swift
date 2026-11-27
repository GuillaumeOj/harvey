// SPIKE(#26): replaced by #88. Shared by the host app, the widget extension and the tests.

import Foundation
import os

enum Spike {
    static let subsystem = "com.harvey.dev.spike"
    static let widgetKind = "HarveySpikeWidget"
    /// Sub-folder of the App Group container. Only the host app creates it.
    static let dataDirName = "Harvey-spike"
    /// `PRAGMA user_version` this build expects (the spike never migrates).
    static let expectedSchema: Int64 = 0

    static let logger = Logger(subsystem: subsystem, category: "spike")
    static let signposter = OSSignposter(subsystem: subsystem, category: .pointsOfInterest)
}

/// What the UI shows: a value, or a French placeholder for a known failure.
enum SpikeState: Equatable {
    case value(Int64)
    case failure(String)

    static func from(error: Error) -> SpikeState {
        .failure(SpikeStore.message(for: error))
    }
}

enum SpikeStoreError: Error, Equatable {
    /// The App Group container is not available (missing entitlement or unsigned build).
    case noAppGroup(String)
}

enum SpikeStore {
    /// App Group ID from Info.plist (`$(DEVELOPMENT_TEAM).com.harvey.dev`).
    static func appGroupID(bundle: Bundle = .main) -> String? {
        guard let id = bundle.object(forInfoDictionaryKey: "HarveyAppGroup") as? String,
              !id.isEmpty, !id.hasPrefix(".")
        else { return nil }
        return id
    }

    /// `<group container>/Harvey-spike/`, resolved through the App Group API. Never `$HOME`,
    /// which inside the sandbox points at the extension's own container.
    static func dataDirectory(bundle: Bundle = .main) throws -> URL {
        let id = appGroupID(bundle: bundle) ?? ""
        guard !id.isEmpty,
              let container = FileManager.default.containerURL(
                  forSecurityApplicationGroupIdentifier: id)
        else { throw SpikeStoreError.noAppGroup(id) }
        return container.appendingPathComponent(Spike.dataDirName, isDirectory: true)
    }

    /// Opens the store (idempotent) and checks the schema.
    static func open(dataDirectory dir: URL) throws {
        try spikeOpen(dbDir: dir.path)
        try spikeSchemaCheck(expected: Spike.expectedSchema)
    }

    static func message(for error: Error) -> String {
        switch error {
        case FfiError.NotInitialized:
            return "Ouvrez Harvey une première fois"
        case FfiError.SchemaMismatch:
            return "Ouvrez Harvey pour mettre à jour"
        case FfiError.NotOpen:
            return "Données non ouvertes"
        case let FfiError.Storage(key):
            return "Erreur de stockage (\(key))"
        case FfiError.Internal:
            return "Erreur interne"
        case SpikeStoreError.noAppGroup:
            return "Groupe d'apps indisponible"
        default:
            return "Erreur inconnue"
        }
    }

    /// Logs the runtime variant and the process footprint at a named point.
    static func logPoint(_ point: StaticString) {
        let info = spikeRuntimeInfo()
        Spike.logger.info(
            "\(point, privacy: .public) variant=\(info.variant, privacy: .public) uniffi=\(info.uniffiVersion, privacy: .public) phys_footprint=\(Footprint.current()) rust_phys_footprint=\(info.physFootprintBytes)"
        )
    }
}

enum Footprint {
    /// `phys_footprint` of the current process in bytes (the value jetsam limits apply to).
    static func current() -> UInt64 {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(
            MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? info.phys_footprint : 0
    }
}

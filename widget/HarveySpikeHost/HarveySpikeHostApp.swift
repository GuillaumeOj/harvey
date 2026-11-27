// SPIKE(#26): stands in for Harvey.app. Not sandboxed; owns the App Group folder layout.

import SwiftUI
import WidgetKit

@main
struct HarveySpikeHostApp: App {
    var body: some Scene {
        WindowGroup("Harvey Spike Host") {
            HostView()
                .frame(minWidth: 420, minHeight: 220)
        }
    }
}

@MainActor
final class HostModel: ObservableObject {
    @Published var path = "…"
    @Published var state: SpikeState = .failure("…")
    private var opened = false

    func load() {
        do {
            let dir = try SpikeStore.dataDirectory()
            path = dir.path
            Spike.logger.info("host group path: \(dir.path, privacy: .public)")
            // Only the host creates the data folder (Harvey owns the container layout).
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try SpikeStore.open(dataDirectory: dir)
            opened = true
            SpikeStore.logPoint("host.opened")
            state = .value(try spikeCounterGet())
        } catch {
            Spike.logger.error("host load failed: \(String(describing: error), privacy: .public)")
            state = .from(error: error)
        }
    }

    /// Retries `load()` when it failed, so a button shows the real cause ("Groupe d'apps
    /// indisponible"…) rather than the `NotOpen` that follows a failed open.
    private func ensureOpen() -> Bool {
        if !opened { load() }
        return opened
    }

    func increment() {
        guard ensureOpen() else { return }
        do {
            state = .value(try spikeCounterIncrement())
            WidgetCenter.shared.reloadTimelines(ofKind: Spike.widgetKind)
        } catch {
            state = .from(error: error)
        }
    }

    func refresh() {
        guard ensureOpen() else { return }
        do { state = .value(try spikeCounterGet()) } catch { state = .from(error: error) }
    }
}

struct HostView: View {
    @StateObject private var model = HostModel()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("App Group").font(.headline)
            Text(model.path).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            switch model.state {
            case let .value(value):
                Text("Compteur : \(value)").font(.title)
            case let .failure(message):
                Text(message).foregroundStyle(.red)
            }
            HStack {
                Button("Incrémenter") { model.increment() }
                Button("Relire") { model.refresh() }
                Button("Recharger le widget") { WidgetCenter.shared.reloadAllTimelines() }
            }
        }
        .padding()
        .task { model.load() }
    }
}

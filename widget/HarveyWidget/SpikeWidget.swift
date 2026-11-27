// SPIKE(#26): replaced by #88. Throwaway layout: one number, one button, one ticking timer.

import AppIntents
import SwiftUI
import WidgetKit

@main
struct HarveySpikeWidgetBundle: WidgetBundle {
    var body: some Widget {
        HarveySpikeWidget()
    }
}

struct HarveySpikeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: Spike.widgetKind, provider: SpikeProvider()) { entry in
            SpikeWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Harvey (spike)")
        .description("Compteur de test #26")
        .supportedFamilies([.systemSmall])
    }
}

struct SpikeEntry: TimelineEntry {
    let date: Date
    let state: SpikeState
    /// Fixed start for `Text(timerInterval:)`, so the timer ticks without timeline reloads.
    let timerStart: Date
}

/// Opens the store (never creates the data folder) and reads the counter.
enum WidgetStore {
    static func read() -> SpikeState {
        do {
            let dir = try SpikeStore.dataDirectory()
            Spike.logger.info("extension group path: \(dir.path, privacy: .public)")
            try SpikeStore.open(dataDirectory: dir)
            return .value(try spikeCounterGet())
        } catch {
            Spike.logger.error("extension read failed: \(String(describing: error), privacy: .public)")
            return .from(error: error)
        }
    }

    static func increment() -> SpikeState {
        do {
            try SpikeStore.open(dataDirectory: try SpikeStore.dataDirectory())
            return .value(try spikeCounterIncrement())
        } catch {
            Spike.logger.error("extension increment failed: \(String(describing: error), privacy: .public)")
            return .from(error: error)
        }
    }
}

struct SpikeProvider: TimelineProvider {
    static var timerStart: Date { Calendar.current.startOfDay(for: Date()) }

    func placeholder(in context: Context) -> SpikeEntry {
        SpikeEntry(date: Date(), state: .value(0), timerStart: Self.timerStart)
    }

    func getSnapshot(in context: Context, completion: @escaping (SpikeEntry) -> Void) {
        completion(SpikeEntry(date: Date(), state: WidgetStore.read(), timerStart: Self.timerStart))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SpikeEntry>) -> Void) {
        let signposter = Spike.signposter
        let state = signposter.beginInterval("getTimeline", id: signposter.makeSignpostID())
        SpikeStore.logPoint("getTimeline.enter")
        let value = WidgetStore.read()
        signposter.emitEvent("getTimeline.ffiReturned")
        SpikeStore.logPoint("getTimeline.ffiReturned")
        let entry = SpikeEntry(date: Date(), state: value, timerStart: Self.timerStart)
        completion(Timeline(entries: [entry], policy: .never))
        SpikeStore.logPoint("getTimeline.completed")
        signposter.endInterval("getTimeline", state)
    }
}

struct SpikeIncrementIntent: AppIntent {
    static var title: LocalizedStringResource = "Incrémenter le compteur (spike)"
    static var isDiscoverable = false

    func perform() async throws -> some IntentResult {
        let signposter = Spike.signposter
        let state = signposter.beginInterval("intent", id: signposter.makeSignpostID())
        SpikeStore.logPoint("intent.perform")
        let result = WidgetStore.increment()
        // Only a committed write is "ffiReturned": widget-measure.sh times it as the DB commit.
        if case let .value(value) = result {
            signposter.emitEvent("intent.ffiReturned")
            SpikeStore.logPoint("intent.ffiReturned")
            Spike.logger.info("intent committed value=\(value)")
        } else {
            signposter.emitEvent("intent.ffiFailed")
            SpikeStore.logPoint("intent.ffiFailed")
        }
        WidgetCenter.shared.reloadTimelines(ofKind: Spike.widgetKind)
        SpikeStore.logPoint("intent.reloadRequested")
        signposter.endInterval("intent", state)
        return .result()
    }
}

struct SpikeWidgetView: View {
    let entry: SpikeEntry

    var body: some View {
        VStack(spacing: 8) {
            switch entry.state {
            case let .value(value):
                Text("\(value)")
                    .font(.system(size: 40, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .contentTransition(.numericText())
            case let .failure(message):
                Text(message)
                    .font(.caption)
                    .multilineTextAlignment(.center)
            }
            Button(intent: SpikeIncrementIntent()) {
                Label("+1", systemImage: "plus")
            }
            // Open-ended: with `.never` a 24 h range would freeze the timer at the next midnight.
            Text(timerInterval: entry.timerStart...Date.distantFuture, countsDown: false)
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
        }
    }
}

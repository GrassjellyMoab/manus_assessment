import AppKit
import SwiftUI

final class HUDModel: ObservableObject {
    enum State: Equatable {
        case hidden
        case recording(latched: Bool)
        case processing
        case notice(symbol: String, text: String)
    }

    static let barCount = 9
    @Published var state: State = .hidden
    @Published var levels: [Float] = Array(repeating: -90, count: barCount)
}

/// A small capsule at the bottom of the screen under the mouse. It never takes focus or clicks,
/// and it appears and disappears without animation because a keyboard shortcut drives it.
final class HUDController {
    let model = HUDModel()
    private lazy var panel: NSPanel = makePanel()
    private var hideWork: DispatchWorkItem?
    private var pendingLevel: Float = -120
    private var lastPush = Date.distantPast

    func show(_ state: HUDModel.State) {
        hideWork?.cancel()
        if case .recording = state, !isRecording { model.levels = Array(repeating: -90, count: HUDModel.barCount) }
        model.state = state
        position()
        panel.orderFrontRegardless()
    }

    func notice(_ symbol: String, _ text: String, seconds: TimeInterval = 2) {
        show(.notice(symbol: symbol, text: text))
        let work = DispatchWorkItem { [weak self] in self?.hide() }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    func hide() {
        hideWork?.cancel()
        model.state = .hidden
        panel.orderOut(nil)
    }

    /// Levels arrive about 40 times a second. The meter shows the loudest level of each 50 ms.
    func push(level: Float) {
        guard isRecording else { return }
        pendingLevel = max(pendingLevel, level)
        guard Date().timeIntervalSince(lastPush) >= 0.05 else { return }
        model.levels.removeFirst()
        model.levels.append(pendingLevel)
        pendingLevel = -120
        lastPush = Date()
    }

    private var isRecording: Bool {
        if case .recording = model.state { return true }
        return false
    }

    private func makePanel() -> NSPanel {
        let p = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 420, height: 64),
                        styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: true)
        p.isFloatingPanel = true
        p.level = .statusBar
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.ignoresMouseEvents = true
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = false
        p.hidesOnDeactivate = false
        p.animationBehavior = .none
        p.contentView = NSHostingView(rootView: HUDView(model: model))
        return p
    }

    private func position() {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
        guard let frame = screen?.visibleFrame else { return }
        panel.setFrameOrigin(NSPoint(x: frame.midX - panel.frame.width / 2, y: frame.minY + 24))
    }
}

struct HUDView: View {
    @ObservedObject var model: HUDModel

    var body: some View {
        content
            .padding(.horizontal, 14)
            .frame(height: 36)
            .background(.regularMaterial, in: Capsule())
            .overlay(Capsule().strokeBorder(Color.primary.opacity(0.08)))
            .shadow(color: .black.opacity(0.18), radius: 10, y: 3)
            .opacity(model.state == .hidden ? 0 : 1)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .hidden:
            EmptyView()
        case .recording(let latched):
            HStack(spacing: 8) {
                Circle().fill(Color.red).frame(width: 8, height: 8)
                LevelBars(levels: model.levels)
                if latched {
                    Image(systemName: "lock.fill").font(.system(size: 11, weight: .semibold)).foregroundColor(.secondary)
                }
            }
        case .processing:
            HStack(spacing: 8) {
                ProgressView().controlSize(.small).scaleEffect(0.7).frame(width: 14, height: 14)
                Text("Transcribing").font(.system(size: 13, weight: .medium))
            }
        case .notice(let symbol, let text):
            HStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).foregroundColor(.secondary)
                Text(text).font(.system(size: 13, weight: .medium)).lineLimit(1)
            }
        }
    }
}

struct LevelBars: View {
    let levels: [Float]

    var body: some View {
        HStack(spacing: 3) {
            ForEach(levels.indices, id: \.self) { i in
                Capsule().fill(Color.primary.opacity(0.75)).frame(width: 3, height: height(levels[i]))
            }
        }
        .frame(height: 20)
        .animation(.linear(duration: 0.05), value: levels)
    }

    private func height(_ db: Float) -> CGFloat {
        let n = max(0, min(1, (db + 55) / 40))
        return 3 + CGFloat(n) * 17
    }
}

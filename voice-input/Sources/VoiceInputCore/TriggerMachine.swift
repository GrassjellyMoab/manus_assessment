import Foundation

/// Raw key input after the event tap has decided which physical key it saw.
public enum TriggerEvent: Equatable {
    case triggerDown(at: TimeInterval)
    case triggerUp(at: TimeInterval)
    /// Any other key or modifier pressed while the trigger is involved.
    case otherKey
    case escape
}

public enum TriggerCommand: Equatable {
    case none
    /// Begin recording. Sent on key down so the first word is not lost.
    case start
    /// Stop recording and process the audio.
    case stop
    /// Stop recording and throw the audio away.
    case cancel
}

/// Hold the trigger to talk, release to send. A tap shorter than `tapThreshold` latches hands-free recording,
/// and the next press sends. Any other key during a hold means the user was typing a shortcut, so the recording is cancelled.
public struct TriggerMachine: Equatable {
    public enum State: Equatable {
        case idle
        case pressed(since: TimeInterval)
        case latched
        /// The press that ended a latched recording, or a cancelled chord. Its release is ignored.
        case awaitingRelease
    }

    public private(set) var state: State = .idle
    public let tapThreshold: TimeInterval

    public init(tapThreshold: TimeInterval = 0.3) {
        self.tapThreshold = tapThreshold
    }

    /// True while a recording started by this machine is live, so Escape belongs to us.
    public var isRecording: Bool {
        switch state {
        case .pressed, .latched: return true
        case .idle, .awaitingRelease: return false
        }
    }

    public mutating func handle(_ event: TriggerEvent) -> TriggerCommand {
        switch (state, event) {
        case (.idle, .triggerDown(let t)):
            state = .pressed(since: t)
            return .start
        case (.pressed(let since), .triggerUp(let t)):
            if t - since < tapThreshold {
                state = .latched
                return .none
            }
            state = .idle
            return .stop
        case (.pressed, .otherKey), (.pressed, .escape):
            state = .awaitingRelease
            return .cancel
        case (.latched, .triggerDown):
            state = .awaitingRelease
            return .stop
        case (.latched, .escape):
            state = .idle
            return .cancel
        case (.awaitingRelease, .triggerUp):
            state = .idle
            return .none
        default:
            return .none
        }
    }

    /// Called when the app ends a session on its own (error, time limit, busy) so the next press starts fresh.
    public mutating func reset() {
        switch state {
        case .pressed: state = .awaitingRelease
        default: state = .idle
        }
    }
}

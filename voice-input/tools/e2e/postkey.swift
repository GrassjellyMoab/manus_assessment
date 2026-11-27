// Posts the trigger key the way a keyboard would, for scripts/e2e.sh.
//   swift tools/e2e/postkey.swift hold <seconds>   press Right Option, wait, release
//   swift tools/e2e/postkey.swift tap              a 0.1 s press, which starts hands-free mode
//   swift tools/e2e/postkey.swift escape
// The process running this needs Accessibility permission to post events.
import CoreGraphics
import Foundation

let rightOption: CGKeyCode = 61
let rightOptionDown = CGEventFlags(rawValue: CGEventFlags.maskAlternate.rawValue | 0x40)
let source = CGEventSource(stateID: .hidSystemState)

func modifier(down: Bool) {
    let e = CGEvent(keyboardEventSource: source, virtualKey: rightOption, keyDown: down)!
    e.type = .flagsChanged
    e.flags = down ? rightOptionDown : []
    e.post(tap: .cghidEventTap)
}

func key(_ code: CGKeyCode) {
    for down in [true, false] {
        CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)!.post(tap: .cghidEventTap)
    }
}

let args = CommandLine.arguments.dropFirst()
switch args.first {
case "hold":
    modifier(down: true)
    Thread.sleep(forTimeInterval: Double(args.dropFirst().first ?? "1.5") ?? 1.5)
    modifier(down: false)
case "tap":
    modifier(down: true)
    Thread.sleep(forTimeInterval: 0.1)
    modifier(down: false)
case "escape":
    key(53)
default:
    FileHandle.standardError.write("usage: postkey.swift hold <s> | tap | escape\n".data(using: .utf8)!)
    exit(2)
}

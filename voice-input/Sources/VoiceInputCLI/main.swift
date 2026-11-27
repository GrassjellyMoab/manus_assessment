import Foundation
import VoiceInputCore

/// Runs the same pipeline as the app on WAV files, without a microphone or Accessibility permission.
///   VoiceInputCLI gate <wav>...                  prints silence gate statistics and verdicts
///   VoiceInputCLI transcribe [--style s] <wav>   prints the final text as JSON
/// The key comes from OPENROUTER_API_KEY, or from the .env file named by VOICEINPUT_ENV or found in a parent directory.

func loadEnv() -> [String: String] {
    var env = ProcessInfo.processInfo.environment
    var candidates = [String]()
    if let explicit = env["VOICEINPUT_ENV"] { candidates.append(explicit) }
    var dir = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
    for _ in 0..<5 {
        candidates.append(dir.appendingPathComponent(".env").path)
        dir.deleteLastPathComponent()
    }
    for path in candidates {
        if let text = try? String(contentsOfFile: path) {
            for (k, v) in DotEnv.parse(text) where env[k] == nil { env[k] = v }
            break
        }
    }
    return env
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(2)
}

func samples(_ path: String) -> [Float] {
    do { return try WAV.decode(Data(contentsOf: URL(fileURLWithPath: path))) } catch { fail("cannot read \(path): \(error)") }
}

func json(_ object: [String: Any]) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]), encoding: .utf8)!
}

var args = Array(CommandLine.arguments.dropFirst())
guard let command = args.first else { fail("usage: VoiceInputCLI gate|transcribe ...") }
args.removeFirst()

switch command {
case "gate":
    let gate = SilenceGate()
    for path in args {
        let a = gate.analyze(samples(path))
        print(String(format: "%@\t%@\tdur=%.2f p10=%.1f p90=%.1f peak=%.1f voiced=%.2f", "\(gate.verdict(a))",
                     (path as NSString).lastPathComponent, a.duration, a.p10, a.p90, a.peak, a.voicedSeconds))
    }
case "transcribe":
    var style = WritingStyle.prose
    var vocabulary = [String]()
    var files = [String]()
    var i = 0
    while i < args.count {
        switch args[i] {
        case "--style":
            i += 1
            guard i < args.count, let s = WritingStyle(rawValue: args[i]) else { fail("--style prose|chat|literal") }
            style = s
        case "--vocab":
            i += 1
            guard i < args.count else { fail("--vocab a,b,c") }
            vocabulary = args[i].components(separatedBy: ",")
        default: files.append(args[i])
        }
        i += 1
    }
    let env = loadEnv()
    guard let key = env["OPENROUTER_API_KEY"], !key.isEmpty else { fail("OPENROUTER_API_KEY not found") }
    var config = OpenRouterConfig(apiKey: key)
    if let base = env["BASE_URL"], let url = URL(string: base) { config.baseURL = url }
    if let models = env["VOICEINPUT_MODELS"] { config.models = models.components(separatedBy: ",") }
    let client = OpenRouterClient(config: config)
    let profile = AppProfile(style: style, allowNewlines: style != .literal)
    let done = DispatchSemaphore(value: 0)
    let inputs = files
    let terms = vocabulary
    Task {
        for path in inputs {
            let start = Date()
            let result = await DictationPipeline.run(samples: samples(path), profile: profile, vocabulary: terms, client: client)
            var out: [String: Any] = ["file": (path as NSString).lastPathComponent, "seconds": (Date().timeIntervalSince(start) * 100).rounded() / 100]
            switch result {
            case .text(let t): out["result"] = "text"; out["text"] = t
            case .noSpeech: out["result"] = "noSpeech"
            case .tooShort: out["result"] = "tooShort"
            case .failed(let m): out["result"] = "failed"; out["error"] = m
            }
            print(json(out))
        }
        done.signal()
    }
    done.wait()
default:
    fail("unknown command \(command)")
}

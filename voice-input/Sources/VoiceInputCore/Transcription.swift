import Foundation

public struct OpenRouterConfig: Equatable {
    public var apiKey: String
    public var baseURL: URL
    /// Tried in order. The second model is used only when the first errors.
    public var models: [String]

    public static let defaultBaseURL = URL(string: "https://openrouter.ai/api/v1")!
    public static let defaultModels = ["google/gemini-3-flash-preview", "google/gemini-3.1-flash-lite"]

    public init(apiKey: String, baseURL: URL = defaultBaseURL, models: [String] = defaultModels) {
        self.apiKey = apiKey
        self.baseURL = baseURL
        self.models = models
    }
}

public enum TranscriptionError: Error, Equatable, CustomStringConvertible {
    case missingKey
    case http(status: Int, message: String)
    case network(String)
    case badResponse
    /// The model hit its output limit, so the text is missing its end.
    case truncated

    public var description: String {
        switch self {
        case .missingKey: return "No OpenRouter API key"
        case .http(let status, let message): return "OpenRouter error \(status): \(message)"
        case .network(let m): return "Network error: \(m)"
        case .badResponse: return "Unexpected response from OpenRouter"
        case .truncated: return "The model stopped before the end of the dictation"
        }
    }

    var isRetryable: Bool {
        switch self {
        case .missingKey, .truncated: return false
        case .http(let status, _): return status == 404 || status == 408 || status == 429 || status >= 500
        case .network, .badResponse: return true
        }
    }
}

public enum OpenRouterRequest {
    public static func body(model: String, wav: Data, style: WritingStyle, vocabulary: [String]) -> [String: Any] {
        let user: [[String: Any]] = [
            ["type": "text", "text": "Transcribe this dictation."],
            ["type": "input_audio", "input_audio": ["data": wav.base64EncodedString(), "format": "wav"]],
        ]
        let messages: [[String: Any]] = [
            ["role": "system", "content": Prompts.system(style: style, vocabulary: vocabulary)],
            ["role": "user", "content": user],
        ]
        return [
            "model": model,
            "temperature": 0,
            "max_tokens": 4096,
            "reasoning": ["effort": "minimal"],
            "messages": messages,
        ]
    }

    public static func parse(data: Data, status: Int) throws -> String {
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard (200..<300).contains(status) else {
            let message = ((json?["error"] as? [String: Any])?["message"] as? String) ?? String(data: data.prefix(300), encoding: .utf8) ?? ""
            throw TranscriptionError.http(status: status, message: String(message.prefix(300)))
        }
        if let error = json?["error"] as? [String: Any] {
            throw TranscriptionError.http(status: (error["code"] as? Int) ?? 500, message: (error["message"] as? String) ?? "")
        }
        guard let choices = json?["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any] else { throw TranscriptionError.badResponse }
        if (choices.first?["finish_reason"] as? String) == "length" { throw TranscriptionError.truncated }
        if let text = message["content"] as? String { return text }
        if let parts = message["content"] as? [[String: Any]] {
            return parts.compactMap { $0["text"] as? String }.joined()
        }
        if message["content"] is NSNull { return "" }
        throw TranscriptionError.badResponse
    }
}

public final class OpenRouterClient {
    let config: OpenRouterConfig
    let session: URLSession

    public init(config: OpenRouterConfig, session: URLSession = URLSession(configuration: .ephemeral)) {
        self.config = config
        self.session = session
    }

    public func transcribe(wav: Data, audioSeconds: TimeInterval, style: WritingStyle, vocabulary: [String]) async throws -> String {
        guard !config.apiKey.isEmpty else { throw TranscriptionError.missingKey }
        var lastError = TranscriptionError.badResponse
        for model in config.models {
            do {
                return try await send(model: model, wav: wav, audioSeconds: audioSeconds, style: style, vocabulary: vocabulary)
            } catch let error as TranscriptionError {
                lastError = error
                if !error.isRetryable { throw error }
            }
            try Task.checkCancellation()
        }
        throw lastError
    }

    func send(model: String, wav: Data, audioSeconds: TimeInterval, style: WritingStyle, vocabulary: [String]) async throws -> String {
        var request = URLRequest(url: config.baseURL.appendingPathComponent("chat/completions"))
        request.httpMethod = "POST"
        request.timeoutInterval = 15 + audioSeconds / 5
        request.setValue("Bearer \(config.apiKey)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("VoiceInput", forHTTPHeaderField: "X-Title")
        request.httpBody = try JSONSerialization.data(withJSONObject: OpenRouterRequest.body(model: model, wav: wav, style: style, vocabulary: vocabulary))
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw TranscriptionError.network(error.localizedDescription)
        }
        return try OpenRouterRequest.parse(data: data, status: (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}

/// What a finished dictation produced, before insertion.
public enum DictationResult: Equatable {
    case text(String)
    /// The gate or the model found no speech. Nothing is inserted.
    case noSpeech
    case tooShort
    case failed(String)
}

public enum DictationPipeline {
    public static func run(samples: [Float], profile: AppProfile, vocabulary: [String], client: OpenRouterClient,
                           gate: SilenceGate = SilenceGate()) async -> DictationResult {
        switch gate.verdict(gate.analyze(samples)) {
        case .silence: return .noSpeech
        case .tooShort: return .tooShort
        case .speech: break
        }
        let seconds = Double(samples.count) / Double(WAV.sampleRate)
        do {
            let raw = try await client.transcribe(wav: WAV.encode(samples), audioSeconds: seconds, style: profile.style, vocabulary: vocabulary)
            switch TranscriptGuard.check(raw, audioSeconds: seconds, profile: profile) {
            case .text(let t): return .text(t)
            case .empty: return .noSpeech
            case .implausible: return .failed("The model returned text that does not match the recording")
            }
        } catch is CancellationError {
            return .failed("Cancelled")
        } catch {
            return .failed(String(describing: error))
        }
    }
}

public enum DotEnv {
    public static func parse(_ text: String) -> [String: String] {
        var out = [String: String]()
        let body = text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
        for line in body.components(separatedBy: .newlines) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard !trimmed.hasPrefix("#"), let eq = trimmed.firstIndex(of: "=") else { continue }
            var key = trimmed[..<eq].trimmingCharacters(in: .whitespaces)
            if key.hasPrefix("export ") { key = String(key.dropFirst(7)).trimmingCharacters(in: .whitespaces) }
            let raw = trimmed[trimmed.index(after: eq)...].trimmingCharacters(in: .whitespaces)
            out[key] = value(raw)
        }
        return out
    }

    /// A quoted value ends at its closing quote. An unquoted value ends at " #", which starts a comment.
    static func value(_ raw: String) -> String {
        if let q = raw.first, q == "\"" || q == "'", let close = raw.dropFirst().firstIndex(of: q) {
            return String(raw[raw.index(after: raw.startIndex)..<close])
        }
        if let comment = raw.range(of: " #") { return raw[..<comment.lowerBound].trimmingCharacters(in: .whitespaces) }
        return raw
    }
}

import Foundation

public enum TranscriptGuard {
    public enum Result: Equatable {
        case text(String)
        case empty
        /// The model returned far more words than anyone could speak in the clip, which means it generated instead of transcribed.
        case implausible
    }

    /// Fast speech is about 3.5 words per second. Five plus slack leaves room for spelled-out numbers.
    static let maxWordsPerSecond = 5.0
    static let slackWords = 8.0
    /// Preambles models add despite the prompt. Narrow on purpose, so dictated words are never eaten.
    static let labelPattern = #"^(here is|here's) (the |your )?(cleaned[- ]up |cleaned |clean |final )?(text|transcript|transcription|dictation)( text)?:\s*|^(transcript|transcription|cleaned text):\s*"#

    public static func check(_ raw: String, audioSeconds: TimeInterval, profile: AppProfile) -> Result {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("```") {
            text = text.components(separatedBy: "\n").filter { !$0.hasPrefix("```") }.joined(separator: "\n")
                .trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if let label = text.range(of: labelPattern, options: [.regularExpression, .caseInsensitive]) {
            text = String(text[label.upperBound...])
        }
        for (open, close) in [("\"", "\""), ("\u{201C}", "\u{201D}")] where text.count > 1 && text.hasPrefix(open) && text.hasSuffix(close) {
            text = String(text.dropFirst().dropLast())
        }
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if text == Prompts.emptySentinel { return .empty }
        if !profile.allowNewlines {
            text = text.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " ")
        }
        guard !text.isEmpty else { return .empty }
        let words = Double(text.split(whereSeparator: { $0.isWhitespace }).count)
        if words > audioSeconds * maxWordsPerSecond + slackWords { return .implausible }
        return .text(text)
    }
}

/// Fits dictated text to the characters already before the cursor: a leading space after a word,
/// and a lowercase start when the cursor sits mid-sentence. Literal text keeps its case, because
/// `cat The` and `cat the` name different files.
public enum TextJoiner {
    static let opening: Set<Character> = ["(", "[", "{", "\u{201C}", "\u{2018}", "/", "-", "@", "#", "$"]
    static let closing: Set<Character> = [")", "]", "}", "\"", "'", "\u{201D}", "\u{2019}"]
    static let sentenceEnd: Set<Character> = [".", "!", "?", ":"]
    /// Words that are safe to lowercase. A name such as "Priya" never appears here, so it keeps its capital.
    static let commonStarters: Set<String> = [
        "a", "an", "the", "and", "but", "or", "so", "then", "because", "if", "when", "while", "also", "maybe",
        "we", "you", "they", "he", "she", "it", "this", "that", "these", "those", "there", "here", "my", "our",
        "your", "their", "his", "her", "its", "to", "for", "with", "in", "on", "at", "of", "from", "by", "as",
        "is", "are", "was", "were", "be", "can", "could", "would", "should", "will", "just", "not", "no", "yes",
        "let's", "lets", "please", "thanks", "which", "who", "what", "how", "why", "where", "all", "some", "any",
        "more", "most", "very", "really", "still", "even", "only", "now", "today", "tomorrow", "yesterday",
    ]

    public static func join(_ text: String, after preceding: String?, literal: Bool = false) -> String {
        guard let preceding = preceding, let last = preceding.last, let first = text.first else { return text }
        var body = text
        if !literal && isMidSentence(preceding), let firstWord = body.split(separator: " ").first {
            let stripped = firstWord.trimmingCharacters(in: .punctuationCharacters)
            let isSimpleCapital = stripped.first?.isUppercase == true && stripped.dropFirst().allSatisfy { !$0.isUppercase }
            if isSimpleCapital && commonStarters.contains(stripped.lowercased()) {
                body = body.prefix(1).lowercased() + body.dropFirst()
            }
        }
        if last.isWhitespace || last.isNewline || opening.contains(last) || isCJK(last) || isCJK(first) { return body }
        if (last == "\"" || last == "'") && isOpeningStraightQuote(in: preceding) { return body }
        if [",", ".", "!", "?", ";", ":", ")"].contains(first) { return body }
        return " " + body
    }

    static func isMidSentence(_ preceding: String) -> Bool {
        var trimmed = Substring(preceding)
        while let c = trimmed.last, c == " " || c == "\t" { trimmed = trimmed.dropLast() }
        guard let last = trimmed.last, !last.isNewline else { return false }
        while let c = trimmed.last, closing.contains(c) { trimmed = trimmed.dropLast() }
        guard let end = trimmed.last else { return false }
        return !sentenceEnd.contains(end)
    }

    /// A straight quote opens when nothing or whitespace comes before it.
    static func isOpeningStraightQuote(in preceding: String) -> Bool {
        let before = preceding.dropLast().last
        return before == nil || before!.isWhitespace || opening.contains(before!)
    }

    /// Chinese, Japanese, and Korean text is written without spaces between words.
    static func isCJK(_ c: Character) -> Bool {
        guard let v = c.unicodeScalars.first?.value else { return false }
        return (0x3000...0x9FFF).contains(v) || (0xAC00...0xD7AF).contains(v) || (0xF900...0xFAFF).contains(v) || (0xFF00...0xFFEF).contains(v)
    }
}

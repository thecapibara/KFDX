import Foundation
import UIKit

final class KfdxSubtitleView: UIView {
    private struct Cue {
        let startSec: Double
        let endSec: Double
        let text: String
    }

    private let label = UILabel()
    private let bgView = UIView()
    private var cues: [Cue] = []
    private var activeTask: URLSessionDataTask?
    private var lastText = ""

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear

        bgView.backgroundColor = UIColor.black.withAlphaComponent(0.68)
        bgView.layer.cornerRadius = 8
        bgView.isHidden = true
        bgView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(bgView)

        label.textColor = .white
        label.font = UIFont.systemFont(ofSize: 17, weight: .semibold)
        label.textAlignment = .center
        label.numberOfLines = 0
        label.lineBreakMode = .byWordWrapping
        label.translatesAutoresizingMaskIntoConstraints = false
        bgView.addSubview(label)

        NSLayoutConstraint.activate([
            bgView.centerXAnchor.constraint(equalTo: centerXAnchor),
            bgView.leadingAnchor.constraint(greaterThanOrEqualTo: safeAreaLayoutGuide.leadingAnchor, constant: 20),
            bgView.trailingAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.trailingAnchor, constant: -20),
            bgView.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -68),

            label.topAnchor.constraint(equalTo: bgView.topAnchor, constant: 6),
            label.bottomAnchor.constraint(equalTo: bgView.bottomAnchor, constant: -6),
            label.leadingAnchor.constraint(equalTo: bgView.leadingAnchor, constant: 12),
            label.trailingAnchor.constraint(equalTo: bgView.trailingAnchor, constant: -12)
        ])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func load(urlString: String, referer: String) {
        clear()
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let url = URL(string: trimmed) else { return }

        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue(KfdxHttpClient.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        if !referer.isEmpty {
            request.setValue(referer, forHTTPHeaderField: "Referer")
        }

        let task = URLSession.shared.dataTask(with: request) { [weak self] data, _, error in
            guard error == nil, let data = data else { return }
            let raw = String(data: data, encoding: .utf8)
                ?? String(data: data, encoding: .windowsCP1251)
                ?? ""
            let parsed = Self.parseSubtitles(raw)
            DispatchQueue.main.async {
                self?.cues = parsed
            }
        }
        activeTask = task
        task.resume()
    }

    func update(timeSec: Double) {
        guard !cues.isEmpty else {
            if !bgView.isHidden {
                bgView.isHidden = true
                lastText = ""
            }
            return
        }

        let matched = cues.first(where: { timeSec >= $0.startSec && timeSec <= $0.endSec })?.text ?? ""
        if matched != lastText {
            lastText = matched
            label.text = matched
            bgView.isHidden = matched.isEmpty
        }
    }

    func clear() {
        activeTask?.cancel()
        activeTask = nil
        cues = []
        lastText = ""
        label.text = ""
        bgView.isHidden = true
    }

    // MARK: - VTT / SRT Parser

    private static func parseSubtitles(_ raw: String) -> [Cue] {
        let normalized = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let blocks = normalized.components(separatedBy: "\n\n")
        var result: [Cue] = []

        for block in blocks {
            let lines = block
                .components(separatedBy: "\n")
                .map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
            guard let timeLineIdx = lines.firstIndex(where: { $0.contains("-->") }) else {
                continue
            }
            let timeLine = lines[timeLineIdx]
            let parts = timeLine.components(separatedBy: "-->")
            guard parts.count == 2 else { continue }

            let startRaw = parts[0].trimmingCharacters(in: .whitespaces)
            let endRaw = parts[1].trimmingCharacters(in: .whitespaces).components(separatedBy: " ").first ?? ""
            guard let start = parseTimestamp(startRaw), let end = parseTimestamp(endRaw), end > start else {
                continue
            }

            let textLines = lines[(timeLineIdx + 1)...].joined(separator: "\n")
            let cleanText = stripTags(textLines).trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleanText.isEmpty {
                result.append(Cue(startSec: start, endSec: end, text: cleanText))
            }
        }
        return result
    }

    private static func parseTimestamp(_ value: String) -> Double? {
        let normalized = value.replacingOccurrences(of: ",", with: ".")
        let components = normalized.components(separatedBy: ":")
        if components.count == 3 {
            guard
                let h = Double(components[0]),
                let m = Double(components[1]),
                let s = Double(components[2])
            else { return nil }
            return h * 3600 + m * 60 + s
        } else if components.count == 2 {
            guard
                let m = Double(components[0]),
                let s = Double(components[1])
            else { return nil }
            return m * 60 + s
        }
        return nil
    }

    private static func stripTags(_ input: String) -> String {
        var text = input
        // Remove HTML-like tags (<i...>, <b>, <font ...>) and ASS override blocks ({\an8})
        text = text.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        text = text.replacingOccurrences(of: "\\{[^}]+\\}", with: "", options: .regularExpression)
        return text
    }
}

import Foundation

final class KfdxHttpClient {
    static let shared = KfdxHttpClient()

    static let defaultUserAgent =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"

    private static let maxBodyBytes = 4 * 1024 * 1024
    private static let dohKey = "kfdx.net.dohEnabled"
    private static let proxyKey = "kfdx.net.proxyUrl"

    private let lock = NSLock()
    private var refererByUrl: [String: String] = [:]
    private var refererByHost: [String: String] = [:]
    private var dohEnabled: Bool
    private var proxyUrl: String

    private var session: URLSession!

    private init() {
        if UserDefaults.standard.object(forKey: Self.dohKey) == nil {
            self.dohEnabled = true
        } else {
            self.dohEnabled = UserDefaults.standard.bool(forKey: Self.dohKey)
        }
        self.proxyUrl = (UserDefaults.standard.string(forKey: Self.proxyKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        self.session = Self.makeSession(proxyUrl: self.proxyUrl)
    }

    func configure(dohEnabled: Bool, proxyUrl: String) {
        let cleanProxy = proxyUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        lock.lock()
        let changed = (self.dohEnabled != dohEnabled || self.proxyUrl != cleanProxy)
        self.dohEnabled = dohEnabled
        self.proxyUrl = cleanProxy
        if changed {
            self.session = Self.makeSession(proxyUrl: cleanProxy)
        }
        lock.unlock()

        UserDefaults.standard.set(dohEnabled, forKey: Self.dohKey)
        UserDefaults.standard.set(cleanProxy, forKey: Self.proxyKey)
    }

    private static func makeSession(proxyUrl: String) -> URLSession {
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 45
        config.urlCache = nil

        if !proxyUrl.isEmpty {
            let normalized = proxyUrl.contains("://") ? proxyUrl : "http://\(proxyUrl)"
            if let u = URL(string: normalized), let host = u.host, !host.isEmpty {
                let scheme = (u.scheme ?? "http").lowercased()
                let isSocks = scheme.hasPrefix("socks")
                let port = u.port ?? (isSocks ? 1080 : 8080)
                if isSocks {
                    config.connectionProxyDictionary = [
                        "SOCKSEnable": 1,
                        "SOCKSProxy": host,
                        "SOCKSPort": port
                    ]
                } else {
                    config.connectionProxyDictionary = [
                        "HTTPEnable": 1,
                        "HTTPProxy": host,
                        "HTTPPort": port,
                        "HTTPSEnable": 1,
                        "HTTPSProxy": host,
                        "HTTPSPort": port
                    ]
                }
            }
        }
        return URLSession(configuration: config)
    }

    func registerReferer(url: String, referer: String) {
        let clean = referer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        lock.lock()
        refererByUrl[url] = clean
        if let host = URL(string: url)?.host, !host.isEmpty {
            refererByHost[host] = clean
        }
        lock.unlock()
    }

    func resolveReferer(for url: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        if let direct = refererByUrl[url] {
            return direct
        }
        if let host = URL(string: url)?.host, let byHost = refererByHost[host] {
            return byHost
        }
        return nil
    }

    func executeRequest(payloadJson: String, completion: @escaping (String) -> Void) {
        guard
            let payloadData = payloadJson.data(using: .utf8),
            let obj = try? JSONSerialization.jsonObject(with: payloadData) as? [String: Any],
            let urlString = obj["url"] as? String,
            let url = URL(string: urlString)
        else {
            completion(Self.encodeError("Invalid request payload"))
            return
        }

        let method = ((obj["method"] as? String) ?? "GET").uppercased()
        let timeoutMs = (obj["timeoutMs"] as? NSNumber)?.doubleValue ?? 12_000
        let timeoutSec = min(45.0, max(2.0, timeoutMs / 1000.0))

        var request = URLRequest(url: url, timeoutInterval: timeoutSec)
        request.httpMethod = method

        var hasUserAgent = false
        var hasReferer = false
        var hasContentType = false

        if let headers = obj["headers"] as? [String: Any] {
            for (key, value) in headers {
                let strVal = String(describing: value)
                let lower = key.lowercased()
                if lower == "user-agent" { hasUserAgent = true }
                if lower == "referer" { hasReferer = true }
                if lower == "content-type" { hasContentType = true }
                request.setValue(strVal, forHTTPHeaderField: key)
            }
        }

        if !hasUserAgent {
            request.setValue(Self.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        }
        if !hasReferer, let savedReferer = resolveReferer(for: urlString) {
            request.setValue(savedReferer, forHTTPHeaderField: "Referer")
        }

        if method == "POST" || method == "PUT" {
            if !hasContentType {
                request.setValue("application/x-www-form-urlencoded; charset=UTF-8", forHTTPHeaderField: "Content-Type")
            }
            if let bodyStr = obj["body"] as? String {
                request.httpBody = bodyStr.data(using: .utf8)
            }
        }

        let task = session.dataTask(with: request) { data, response, error in
            if let error = error {
                completion(Self.encodeError(error.localizedDescription))
                return
            }

            guard let httpResponse = response as? HTTPURLResponse else {
                completion(Self.encodeError("Invalid HTTP response"))
                return
            }

            let finalUrl = httpResponse.url?.absoluteString ?? urlString
            let status = httpResponse.statusCode
            let ok = (200...299).contains(status)

            var bodyText = ""
            if let rawData = data {
                let capped = rawData.count > Self.maxBodyBytes
                    ? rawData.prefix(Self.maxBodyBytes)
                    : rawData[...]
                bodyText = String(data: capped, encoding: .utf8)
                    ?? String(data: capped, encoding: .isoLatin1)
                    ?? ""
            }

            let result: [String: Any] = [
                "status": status,
                "ok": ok,
                "url": finalUrl,
                "body": bodyText,
                "dohBypass": false
            ]
            completion(Self.encodeJSON(result))
        }
        task.resume()
    }

    private static func encodeError(_ message: String) -> String {
        encodeJSON([
            "status": 0,
            "ok": false,
            "url": "",
            "body": "",
            "dohBypass": false,
            "error": message
        ])
    }

    private static func encodeJSON(_ dict: [String: Any]) -> String {
        guard
            let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
            let str = String(data: data, encoding: .utf8)
        else {
            return #"{"status":0,"ok":false,"url":"","body":"","dohBypass":false,"error":"JSON encode failed"}"#
        }
        return str
    }
}

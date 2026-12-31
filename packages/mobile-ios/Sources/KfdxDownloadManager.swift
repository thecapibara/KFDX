import AVFoundation
import Foundation

protocol KfdxDownloadDelegate: AnyObject {
    func downloadsDidUpdate(downloadsJson: String, storageJson: String)
}

final class KfdxDownloadManager: NSObject, AVAssetDownloadDelegate, URLSessionDownloadDelegate {
    static let shared = KfdxDownloadManager()

    weak var delegate: KfdxDownloadDelegate?

    private static let wifiOnlyKey = "kfdx.offline.wifiOnly"
    private static let metaFileName = "meta.json"
    private static let progressEmitInterval: TimeInterval = 0.8

    private let lock = NSLock()
    private let downloadsDir: URL
    private let metaURL: URL

    private var records: [String: [String: Any]] = [:]
    private var localPaths: [String: String] = [:]
    private var taskToId: [Int: String] = [:]
    private var idToTask: [String: URLSessionTask] = [:]
    private var lastEmitAt: TimeInterval = 0
    private var wifiOnly: Bool

    private var fileSession: URLSession!
    private var hlsSession: AVAssetDownloadURLSession!

    private override init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support", isDirectory: true)
        self.downloadsDir = appSupport.appendingPathComponent("KFDXDownloads", isDirectory: true)
        self.metaURL = downloadsDir.appendingPathComponent(Self.metaFileName)

        if UserDefaults.standard.object(forKey: Self.wifiOnlyKey) == nil {
            self.wifiOnly = true
        } else {
            self.wifiOnly = UserDefaults.standard.bool(forKey: Self.wifiOnlyKey)
        }

        super.init()

        try? FileManager.default.createDirectory(at: downloadsDir, withIntermediateDirectories: true)
        loadMeta()
        rebuildSessions()
    }

    private func rebuildSessions() {
        let fileConfig = URLSessionConfiguration.default
        fileConfig.allowsExpensiveNetworkAccess = !wifiOnly
        fileConfig.timeoutIntervalForRequest = 30
        fileConfig.timeoutIntervalForResource = 3600
        self.fileSession = URLSession(configuration: fileConfig, delegate: self, delegateQueue: nil)

        let hlsIdentifier = "com.kfdx.ios.hls.\(Bundle.main.bundleIdentifier ?? "app").\(wifiOnly ? "wifi" : "any")"
        let hlsConfig = URLSessionConfiguration.background(withIdentifier: hlsIdentifier)
        hlsConfig.allowsExpensiveNetworkAccess = !wifiOnly
        self.hlsSession = AVAssetDownloadURLSession(
            configuration: hlsConfig,
            assetDownloadDelegate: self,
            delegateQueue: OperationQueue()
        )
    }

    // MARK: - Public API

    func start(payloadJson: String) {
        guard
            let data = payloadJson.data(using: .utf8),
            var obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let id = obj["id"] as? String, !id.isEmpty,
            let streamUrl = obj["streamUrl"] as? String,
            let url = URL(string: streamUrl)
        else {
            return
        }

        let referer = (obj["referer"] as? String) ?? ""
        if !referer.isEmpty {
            KfdxHttpClient.shared.registerReferer(url: streamUrl, referer: referer)
        }

        obj["status"] = "queued"
        obj["progress"] = (obj["progress"] as? NSNumber)?.doubleValue ?? 0
        obj["bytesDownloaded"] = (obj["bytesDownloaded"] as? NSNumber)?.int64Value ?? 0
        obj["totalBytes"] = (obj["totalBytes"] as? NSNumber)?.int64Value ?? 0
        obj["error"] = NSNull()

        lock.lock()
        cancelExistingTaskLocked(for: id)
        records[id] = obj
        saveMetaLocked()
        lock.unlock()

        emitNow()
        enqueueTask(id: id, url: url, referer: referer, title: (obj["title"] as? String) ?? id)
    }

    func pause(id: String) {
        lock.lock()
        if let task = idToTask[id] {
            task.suspend()
        }
        if var rec = records[id] {
            rec["status"] = "paused"
            records[id] = rec
            saveMetaLocked()
        }
        lock.unlock()
        emitNow()
    }

    func resume(id: String) {
        lock.lock()
        let existingTask = idToTask[id]
        let rec = records[id]
        lock.unlock()

        if let task = existingTask, task.state == .suspended {
            updateRecord(id: id) { $0["status"] = "downloading" }
            task.resume()
            emitNow()
            return
        }

        guard
            let record = rec,
            let streamUrl = record["streamUrl"] as? String,
            let url = URL(string: streamUrl)
        else {
            return
        }
        let referer = (record["referer"] as? String) ?? ""
        let title = (record["title"] as? String) ?? id
        updateRecord(id: id) {
            $0["status"] = "queued"
            $0["error"] = NSNull()
        }
        emitNow()
        enqueueTask(id: id, url: url, referer: referer, title: title)
    }

    func remove(id: String) {
        lock.lock()
        cancelExistingTaskLocked(for: id)
        let savedPath = localPaths.removeValue(forKey: id)
        records.removeValue(forKey: id)
        saveMetaLocked()
        lock.unlock()

        if let path = savedPath {
            try? FileManager.default.removeItem(at: resolveStoredURL(path))
        }
        let fallbackMp4 = downloadsDir.appendingPathComponent("\(Self.safeFileName(id)).mp4")
        try? FileManager.default.removeItem(at: fallbackMp4)
        emitNow()
    }

    func clearCache() {
        lock.lock()
        for (_, task) in idToTask {
            task.cancel()
        }
        idToTask.removeAll()
        taskToId.removeAll()
        let paths = Array(localPaths.values)
        localPaths.removeAll()
        records.removeAll()
        saveMetaLocked()
        lock.unlock()

        for path in paths {
            try? FileManager.default.removeItem(at: resolveStoredURL(path))
        }
        if let contents = try? FileManager.default.contentsOfDirectory(at: downloadsDir, includingPropertiesForKeys: nil) {
            for item in contents where item.lastPathComponent != Self.metaFileName {
                try? FileManager.default.removeItem(at: item)
            }
        }
        emitNow()
    }

    func setWifiOnly(_ enabled: Bool) {
        guard enabled != wifiOnly else { return }
        wifiOnly = enabled
        UserDefaults.standard.set(enabled, forKey: Self.wifiOnlyKey)
        rebuildSessions()
    }

    func localPlaybackURL(for streamUrl: String) -> URL? {
        lock.lock()
        var matchedPath: String?
        for (id, rec) in records {
            let status = (rec["status"] as? String) ?? ""
            guard status == "completed" else { continue }
            if (rec["streamUrl"] as? String) == streamUrl {
                matchedPath = localPaths[id]
                break
            }
        }
        lock.unlock()

        guard let path = matchedPath else { return nil }
        let fileURL = resolveStoredURL(path)
        return FileManager.default.fileExists(atPath: fileURL.path) ? fileURL : nil
    }

    func snapshotJson() -> String {
        lock.lock()
        let list = records.values.sorted {
            let a = ($0["addedAt"] as? NSNumber)?.doubleValue ?? 0
            let b = ($1["addedAt"] as? NSNumber)?.doubleValue ?? 0
            return a > b
        }
        lock.unlock()

        guard
            let data = try? JSONSerialization.data(withJSONObject: list, options: []),
            let str = String(data: data, encoding: .utf8)
        else {
            return "[]"
        }
        return str
    }

    func storageInfoJson() -> String {
        let usedBytes = directorySize(downloadsDir)
        let freeBytes = Self.freeDiskBytes()
        return #"{"usedBytes":\#(usedBytes),"freeBytes":\#(freeBytes)}"#
    }

    // MARK: - Task Scheduling

    private func enqueueTask(id: String, url: URL, referer: String, title: String) {
        let lower = url.absoluteString.lowercased()
        let isHLS = lower.contains(".m3u8") || lower.contains("hls")

        if isHLS {
            var headers: [String: String] = ["User-Agent": KfdxHttpClient.defaultUserAgent]
            if !referer.isEmpty {
                headers["Referer"] = referer
            }
            let asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
            if let task = hlsSession.makeAssetDownloadTask(
                asset: asset,
                assetTitle: title,
                assetArtworkData: nil,
                options: [AVAssetDownloadTaskMinimumRequiredMediaBitrateKey: 265_000]
            ) {
                lock.lock()
                idToTask[id] = task
                taskToId[task.taskIdentifier] = id
                if var rec = records[id] {
                    rec["status"] = "downloading"
                    records[id] = rec
                    saveMetaLocked()
                }
                lock.unlock()
                task.resume()
                emitNow()
            } else {
                updateRecord(id: id) {
                    $0["status"] = "failed"
                    $0["error"] = "Не вдалося запустити завантаження HLS"
                }
                emitNow()
            }
        } else {
            var request = URLRequest(url: url)
            request.setValue(KfdxHttpClient.defaultUserAgent, forHTTPHeaderField: "User-Agent")
            if !referer.isEmpty {
                request.setValue(referer, forHTTPHeaderField: "Referer")
            }
            let task = fileSession.downloadTask(with: request)
            lock.lock()
            idToTask[id] = task
            taskToId[task.taskIdentifier] = id
            if var rec = records[id] {
                rec["status"] = "downloading"
                records[id] = rec
                saveMetaLocked()
            }
            lock.unlock()
            task.resume()
            emitNow()
        }
    }

    private func cancelExistingTaskLocked(for id: String) {
        if let existing = idToTask.removeValue(forKey: id) {
            taskToId.removeValue(forKey: existing.taskIdentifier)
            existing.cancel()
        }
    }

    // MARK: - AVAssetDownloadDelegate

    func urlSession(
        _ session: URLSession,
        assetDownloadTask: AVAssetDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        lock.lock()
        guard let id = taskToId[assetDownloadTask.taskIdentifier] else {
            lock.unlock()
            return
        }
        let storedPath = location.relativePath.isEmpty ? location.path : location.relativePath
        localPaths[id] = storedPath
        saveMetaLocked()
        lock.unlock()
    }

    func urlSession(
        _ session: URLSession,
        assetDownloadTask: AVAssetDownloadTask,
        didLoad timeRange: CMTimeRange,
        totalTimeRangesLoaded loadedTimeRanges: [NSValue],
        timeRangeExpectedToLoad: CMTimeRange
    ) {
        let expected = CMTimeGetSeconds(timeRangeExpectedToLoad.duration)
        guard expected.isFinite, expected > 0 else { return }
        var loaded = 0.0
        for value in loadedTimeRanges {
            loaded += max(0, CMTimeGetSeconds(value.timeRangeValue.duration))
        }
        let pct = min(99.0, max(0.0, (loaded / expected) * 100.0))

        lock.lock()
        guard let id = taskToId[assetDownloadTask.taskIdentifier], var rec = records[id] else {
            lock.unlock()
            return
        }
        rec["status"] = "downloading"
        rec["progress"] = pct
        records[id] = rec
        lock.unlock()

        emitThrottled()
    }

    // MARK: - URLSessionDownloadDelegate

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        lock.lock()
        guard let id = taskToId[downloadTask.taskIdentifier] else {
            lock.unlock()
            return
        }
        lock.unlock()

        let destURL = downloadsDir.appendingPathComponent("\(Self.safeFileName(id)).mp4")
        try? FileManager.default.removeItem(at: destURL)
        do {
            try FileManager.default.moveItem(at: location, to: destURL)
            let size = (try? FileManager.default.attributesOfItem(atPath: destURL.path)[.size] as? Int64) ?? 0
            lock.lock()
            localPaths[id] = destURL.lastPathComponent
            if var rec = records[id] {
                rec["bytesDownloaded"] = size
                rec["totalBytes"] = size
                records[id] = rec
            }
            saveMetaLocked()
            lock.unlock()
        } catch {
            updateRecord(id: id) {
                $0["status"] = "failed"
                $0["error"] = error.localizedDescription
            }
            emitNow()
        }
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        lock.lock()
        guard let id = taskToId[downloadTask.taskIdentifier], var rec = records[id] else {
            lock.unlock()
            return
        }
        rec["status"] = "downloading"
        rec["bytesDownloaded"] = totalBytesWritten
        if totalBytesExpectedToWrite > 0 {
            rec["totalBytes"] = totalBytesExpectedToWrite
            rec["progress"] = min(99.0, max(0.0, (Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)) * 100.0))
        }
        records[id] = rec
        lock.unlock()

        emitThrottled()
    }

    // MARK: - URLSessionTaskDelegate

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        guard let id = taskToId.removeValue(forKey: task.taskIdentifier) else {
            lock.unlock()
            return
        }
        idToTask.removeValue(forKey: id)
        var rec = records[id]
        let hasLocalFile = localPaths[id] != nil
        lock.unlock()

        guard var updated = rec else { return }

        if let error = error as NSError? {
            if error.code == NSURLErrorCancelled {
                return
            }
            updated["status"] = "failed"
            updated["error"] = error.localizedDescription
        } else if hasLocalFile {
            updated["status"] = "completed"
            updated["progress"] = 100.0
            updated["error"] = NSNull()
        } else {
            updated["status"] = "failed"
            updated["error"] = "Файл не збережено"
        }

        lock.lock()
        records[id] = updated
        saveMetaLocked()
        lock.unlock()

        emitNow()
    }

    // MARK: - Persistence & Helpers

    private func loadMeta() {
        guard
            let data = try? Data(contentsOf: metaURL),
            let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            return
        }
        if let savedRecords = root["records"] as? [String: [String: Any]] {
            records = savedRecords
            for (_, rec) in savedRecords {
                if let stream = rec["streamUrl"] as? String, let ref = rec["referer"] as? String, !ref.isEmpty {
                    KfdxHttpClient.shared.registerReferer(url: stream, referer: ref)
                }
            }
        }
        if let savedPaths = root["localPaths"] as? [String: String] {
            localPaths = savedPaths
        }
    }

    private func saveMetaLocked() {
        let root: [String: Any] = [
            "records": records,
            "localPaths": localPaths
        ]
        if let data = try? JSONSerialization.data(withJSONObject: root, options: []) {
            try? data.write(to: metaURL, options: .atomic)
        }
    }

    private func updateRecord(id: String, mutate: (inout [String: Any]) -> Void) {
        lock.lock()
        if var rec = records[id] {
            mutate(&rec)
            records[id] = rec
            saveMetaLocked()
        }
        lock.unlock()
    }

    private func resolveStoredURL(_ stored: String) -> URL {
        if stored.hasPrefix("/") {
            return URL(fileURLWithPath: stored)
        }
        let homeCandidate = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(stored)
        if FileManager.default.fileExists(atPath: homeCandidate.path) {
            return homeCandidate
        }
        return downloadsDir.appendingPathComponent(stored)
    }

    private func emitThrottled() {
        let now = Date().timeIntervalSince1970
        lock.lock()
        let shouldEmit = (now - lastEmitAt) >= Self.progressEmitInterval
        if shouldEmit { lastEmitAt = now }
        lock.unlock()
        if shouldEmit {
            emitNow()
        }
    }

    private func emitNow() {
        let downloadsJson = snapshotJson()
        let storageJson = storageInfoJson()
        DispatchQueue.main.async { [weak self] in
            self?.delegate?.downloadsDidUpdate(downloadsJson: downloadsJson, storageJson: storageJson)
        }
    }

    private func directorySize(_ dir: URL) -> Int64 {
        guard let enumerator = FileManager.default.enumerator(
            at: dir,
            includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey],
            options: [.skipsHiddenFiles]
        ) else {
            return 0
        }
        var total: Int64 = 0
        for case let fileURL as URL in enumerator {
            if fileURL.lastPathComponent == Self.metaFileName { continue }
            if let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
               values.isRegularFile == true,
               let size = values.fileSize {
                total += Int64(size)
            }
        }
        return total
    }

    private static func freeDiskBytes() -> Int64 {
        let home = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)
        if let values = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
           let free = values.volumeAvailableCapacityForImportantUsage {
            return free
        }
        return 0
    }

    private static func safeFileName(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        return raw.unicodeScalars.map { allowed.contains($0) ? String($0) : "_" }.joined()
    }
}

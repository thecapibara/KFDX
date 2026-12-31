import AVFoundation
import AVKit
import Foundation
import MediaPlayer
import UIKit

protocol KfdxPlayerDelegate: AnyObject {
    func playerDidUpdateState(json: String)
    func playerDidUpdateTracks(json: String)
    func playerDidChangeActive(active: Bool)
}

final class KfdxPlayerManager: NSObject, AVPictureInPictureControllerDelegate {
    weak var delegate: KfdxPlayerDelegate?

    private weak var containerView: UIView?
    private let subtitleView = KfdxSubtitleView()
    private var player: AVPlayer?
    private var playerLayer: AVPlayerLayer?
    private var pipController: AVPictureInPictureController?
    private var timeObserver: Any?
    private var statusObservation: NSKeyValueObservation?
    private var timeControlObservation: NSKeyValueObservation?
    private var loadedRangesObservation: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?

    private var isActive = false
    private var selectedMaxHeight = 0
    private var currentSpeed: Float = 1.0
    private var currentReferer: String = ""
    private var audioBoostPercent: Int = 100
    private var remoteCommandsConfigured = false

    func attach(to view: UIView) {
        self.containerView = view
        subtitleView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(subtitleView)
        NSLayoutConstraint.activate([
            subtitleView.topAnchor.constraint(equalTo: view.topAnchor),
            subtitleView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            subtitleView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            subtitleView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        configureRemoteCommandsIfNeeded()
    }

    func updateLayout() {
        guard let container = containerView, let layer = playerLayer else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.frame = container.bounds
        CATransaction.commit()
    }

    func play(url urlString: String, referer: String, startSec: Double, subtitleUrl: String) {
        guard let url = URL(string: urlString) else {
            emitError("Невірна адреса потоку")
            return
        }

        stopObserversAndItem()
        configureAudioSession()

        currentReferer = referer
        if !referer.isEmpty {
            KfdxHttpClient.shared.registerReferer(url: urlString, referer: referer)
        }

        let asset: AVURLAsset
        if let localURL = KfdxDownloadManager.shared.localPlaybackURL(for: urlString) {
            asset = AVURLAsset(url: localURL)
        } else {
            var headers: [String: String] = ["User-Agent": KfdxHttpClient.defaultUserAgent]
            if !referer.isEmpty {
                headers["Referer"] = referer
            }
            asset = AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers])
        }
        let item = AVPlayerItem(asset: asset)
        subtitleView.load(urlString: subtitleUrl, referer: referer)
        if selectedMaxHeight > 0 {
            item.preferredMaximumResolution = Self.resolutionForHeight(selectedMaxHeight)
        }

        let avPlayer: AVPlayer
        if let existing = player {
            avPlayer = existing
            avPlayer.replaceCurrentItem(with: item)
        } else {
            avPlayer = AVPlayer(playerItem: item)
            avPlayer.allowsExternalPlayback = true
            avPlayer.usesExternalPlaybackWhileExternalScreenIsActive = true
            self.player = avPlayer

            let layer = AVPlayerLayer(player: avPlayer)
            layer.videoGravity = .resizeAspect
            layer.backgroundColor = UIColor.black.cgColor
            if let container = containerView {
                layer.frame = container.bounds
                container.layer.insertSublayer(layer, at: 0)
            }
            self.playerLayer = layer

            if AVPictureInPictureController.isPictureInPictureSupported() {
                let pip = AVPictureInPictureController(playerLayer: layer)
                pip?.delegate = self
                if #available(iOS 14.2, *) {
                    pip?.canStartPictureInPictureAutomaticallyFromInline = true
                }
                self.pipController = pip
            }
        }

        isActive = true
        containerView?.isHidden = false
        delegate?.playerDidChangeActive(active: true)
        updateLayout()

        observe(player: avPlayer, item: item)

        if startSec > 0.5 {
            let target = CMTime(seconds: startSec, preferredTimescale: 600)
            avPlayer.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
                self?.player?.playImmediately(atRate: self?.currentSpeed ?? 1.0)
            }
        } else {
            avPlayer.playImmediately(atRate: currentSpeed)
        }

        UIApplication.shared.isIdleTimerDisabled = true
        emitState(ended: false, error: nil)
    }

    func pause() {
        player?.pause()
        UIApplication.shared.isIdleTimerDisabled = false
        emitState(ended: false, error: nil)
    }

    func resume() {
        guard let player = player else { return }
        player.playImmediately(atRate: currentSpeed)
        UIApplication.shared.isIdleTimerDisabled = true
        emitState(ended: false, error: nil)
    }

    func seek(to sec: Double) {
        guard let player = player else { return }
        let clamped = max(0, sec)
        let target = CMTime(seconds: clamped, preferredTimescale: 600)
        player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            self?.emitState(ended: false, error: nil)
        }
    }

    func setSpeed(_ speed: Double) {
        let clamped = Float(min(3.0, max(0.25, speed)))
        currentSpeed = clamped
        if let player = player, player.timeControlStatus == .playing {
            player.rate = clamped
        }
    }

    func setAspect(mode: String) {
        guard let layer = playerLayer else { return }
        switch mode {
        case "fill":
            layer.videoGravity = .resizeAspectFill
        case "zoom":
            layer.videoGravity = .resize
        default:
            layer.videoGravity = .resizeAspect
        }
    }

    func setVideoQuality(maxHeight: Int) {
        selectedMaxHeight = max(0, maxHeight)
        guard let item = player?.currentItem else { return }
        if selectedMaxHeight > 0 {
            item.preferredMaximumResolution = Self.resolutionForHeight(selectedMaxHeight)
        } else {
            item.preferredMaximumResolution = .zero
        }
        emitTracks()
    }

    func setSubtitle(urlString: String) {
        subtitleView.load(urlString: urlString, referer: currentReferer)
    }

    func setAudioBoost(percent: Int) {
        audioBoostPercent = min(200, max(100, percent))
        applyAudioBoost()
    }

    private func applyAudioBoost() {
        guard let item = player?.currentItem else { return }
        if audioBoostPercent <= 100 {
            item.audioMix = nil
            return
        }
        let volume = Float(audioBoostPercent) / 100.0
        let audioTracks = item.asset.tracks(withMediaType: .audio)
        guard !audioTracks.isEmpty else { return }
        let params: [AVAudioMixInputParameters] = audioTracks.map { track in
            let p = AVMutableAudioMixInputParameters(track: track)
            p.setVolume(volume, at: .zero)
            return p
        }
        let mix = AVMutableAudioMix()
        mix.inputParameters = params
        item.audioMix = mix
    }

    func enterPip() {
        guard let pip = pipController, !pip.isPictureInPictureActive else { return }
        pip.startPictureInPicture()
    }

    func stop() {
        stopObserversAndItem()
        subtitleView.clear()
        if let pip = pipController, pip.isPictureInPictureActive {
            pip.stopPictureInPicture()
        }
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        isActive = false
        containerView?.isHidden = true
        UIApplication.shared.isIdleTimerDisabled = false
        delegate?.playerDidChangeActive(active: false)
    }

    private func configureAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .moviePlayback, options: [.allowAirPlay])
            try session.setActive(true)
        } catch {
            // Audio session failure is non-fatal; playback may still work.
        }
    }

    private func observe(player: AVPlayer, item: AVPlayerItem) {
        let interval = CMTime(seconds: 0.5, preferredTimescale: 600)
        timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
            self?.emitState(ended: false, error: nil)
        }

        statusObservation = item.observe(\.status, options: [.new]) { [weak self] currentItem, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                switch currentItem.status {
                case .readyToPlay:
                    self.applyAudioBoost()
                    self.emitTracks()
                    self.emitState(ended: false, error: nil)
                case .failed:
                    self.emitError(currentItem.error?.localizedDescription ?? "Помилка відтворення")
                default:
                    break
                }
            }
        }

        timeControlObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] avPlayer, _ in
            DispatchQueue.main.async {
                UIApplication.shared.isIdleTimerDisabled = (avPlayer.timeControlStatus == .playing)
                self?.emitState(ended: false, error: nil)
            }
        }

        loadedRangesObservation = item.observe(\.loadedTimeRanges, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async {
                self?.emitState(ended: false, error: nil)
            }
        }

        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            UIApplication.shared.isIdleTimerDisabled = false
            self?.emitState(ended: true, error: nil)
        }
    }

    private func stopObserversAndItem() {
        if let observer = timeObserver, let player = player {
            player.removeTimeObserver(observer)
        }
        timeObserver = nil
        statusObservation?.invalidate()
        statusObservation = nil
        timeControlObservation?.invalidate()
        timeControlObservation = nil
        loadedRangesObservation?.invalidate()
        loadedRangesObservation = nil
        if let endObserver = endObserver {
            NotificationCenter.default.removeObserver(endObserver)
        }
        endObserver = nil
    }

    private func emitState(ended: Bool, error: String?) {
        guard isActive || error != nil else { return }
        let positionSec = max(0, player?.currentTime().seconds.isFinite == true ? (player?.currentTime().seconds ?? 0) : 0)
        subtitleView.update(timeSec: positionSec)
        let rawDuration = player?.currentItem?.duration.seconds ?? 0
        let durationSec = rawDuration.isFinite && rawDuration > 0 ? rawDuration : 0

        var bufferedSec = 0.0
        if let range = player?.currentItem?.loadedTimeRanges.first?.timeRangeValue {
            let end = CMTimeGetSeconds(range.start) + CMTimeGetSeconds(range.duration)
            if end.isFinite && end > 0 {
                bufferedSec = end
            }
        }

        let status = player?.timeControlStatus ?? .paused
        var payload: [String: Any] = [
            "playing": status == .playing,
            "buffering": status == .waitingToPlayAtSpecifiedRate,
            "positionSec": positionSec,
            "durationSec": durationSec,
            "bufferedSec": bufferedSec,
            "ended": ended
        ]
        if let error = error {
            payload["error"] = error
        }
        if let json = Self.encodeJSON(payload) {
            delegate?.playerDidUpdateState(json: json)
        }
    }

    private func emitTracks() {
        var activeHeight = 0
        if let size = player?.currentItem?.presentationSize, size.height.isFinite, size.height > 0 {
            activeHeight = Int(size.height.rounded())
        }
        let standardHeights = [2160, 1440, 1080, 720, 480, 360]
        let available: [Int]
        if activeHeight > 0 {
            let filtered = standardHeights.filter { $0 <= max(activeHeight, 1080) }
            available = filtered.isEmpty ? [activeHeight] : filtered
        } else {
            available = []
        }

        let payload: [String: Any] = [
            "heights": available,
            "selectedHeight": selectedMaxHeight,
            "activeHeight": activeHeight
        ]
        if let json = Self.encodeJSON(payload) {
            delegate?.playerDidUpdateTracks(json: json)
        }
    }

    private func emitError(_ message: String) {
        UIApplication.shared.isIdleTimerDisabled = false
        emitState(ended: false, error: message)
    }

    private func configureRemoteCommandsIfNeeded() {
        guard !remoteCommandsConfigured else { return }
        remoteCommandsConfigured = true
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.addTarget { [weak self] _ in
            self?.resume()
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.pause()
            return .success
        }
        center.skipForwardCommand.preferredIntervals = [10]
        center.skipForwardCommand.addTarget { [weak self] _ in
            guard let self = self, let player = self.player else { return .commandFailed }
            self.seek(to: max(0, player.currentTime().seconds) + 10)
            return .success
        }
        center.skipBackwardCommand.preferredIntervals = [10]
        center.skipBackwardCommand.addTarget { [weak self] _ in
            guard let self = self, let player = self.player else { return .commandFailed }
            self.seek(to: max(0, player.currentTime().seconds) - 10)
            return .success
        }
    }

    private static func resolutionForHeight(_ height: Int) -> CGSize {
        let width = Int((Double(height) * 16.0 / 9.0).rounded())
        return CGSize(width: width, height: height)
    }

    private static func encodeJSON(_ dict: [String: Any]) -> String? {
        guard
            let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
            let str = String(data: data, encoding: .utf8)
        else {
            return nil
        }
        return str
    }

    deinit {
        stopObserversAndItem()
    }
}

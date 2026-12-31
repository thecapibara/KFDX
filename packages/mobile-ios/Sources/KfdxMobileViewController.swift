import Foundation
import MediaPlayer
import UIKit
import WebKit

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

final class KfdxMobileViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, KfdxPlayerDelegate, KfdxDownloadDelegate {
    private let playerContainerView = UIView()
    private let playerManager = KfdxPlayerManager()
    private var webView: WKWebView!
    private var volumeView: MPVolumeView?

    private var isPlayerActive = false
    private var orientationMask: UIInterfaceOrientationMask = .portrait

    override var prefersStatusBarHidden: Bool {
        return isPlayerActive
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    override var prefersHomeIndicatorAutoHidden: Bool {
        return isPlayerActive
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        return orientationMask
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        playerContainerView.backgroundColor = .black
        playerContainerView.isHidden = true
        playerContainerView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(playerContainerView)

        let contentController = WKUserContentController()
        contentController.addUserScript(KfdxBridgeScript.makeUserScript())
        contentController.add(WeakScriptMessageHandler(self), name: KfdxBridgeScript.handlerName)

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.setURLSchemeHandler(KfdxAssetSchemeHandler(), forURLScheme: KfdxAssetSchemeHandler.scheme)
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.navigationDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        view.addSubview(webView)

        NSLayoutConstraint.activate([
            playerContainerView.topAnchor.constraint(equalTo: view.topAnchor),
            playerContainerView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            playerContainerView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            playerContainerView.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])

        playerManager.delegate = self
        playerManager.attach(to: playerContainerView)
        KfdxDownloadManager.shared.delegate = self

        let hiddenVolume = MPVolumeView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
        hiddenVolume.alpha = 0.01
        view.addSubview(hiddenVolume)
        self.volumeView = hiddenVolume

        if let startURL = URL(string: "\(KfdxAssetSchemeHandler.scheme)://app/index.html") {
            webView.load(URLRequest(url: startURL))
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        playerManager.updateLayout()
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        injectSafeAreaInsets()
    }

    private func injectSafeAreaInsets() {
        guard webView != nil else { return }
        let insets = view.safeAreaInsets
        let top = Int(insets.top.rounded())
        let bottom = Int(insets.bottom.rounded())
        let left = Int(insets.left.rounded())
        let right = Int(insets.right.rounded())
        let js = """
        (function(){
          var s = document.documentElement.style;
          s.setProperty('--safe-top', '\(top)px');
          s.setProperty('--safe-bottom', '\(bottom)px');
          s.setProperty('--safe-left', '\(left)px');
          s.setProperty('--safe-right', '\(right)px');
        })();
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func pushStorageInfo() {
        let downloadsJson = KfdxDownloadManager.shared.snapshotJson()
        let storageJson = KfdxDownloadManager.shared.storageInfoJson()
        let js = """
        window.__kfdxIosDownloadsJson = \(Self.jsStringLiteral(downloadsJson));
        window.__kfdxIosStorageJson = \(Self.jsStringLiteral(storageJson));
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        injectSafeAreaInsets()
        pushStorageInfo()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == KfdxAssetSchemeHandler.scheme || scheme == "about" || scheme == "blob" || scheme == "data" {
            decisionHandler(.allow)
            return
        }
        if scheme == "http" || scheme == "https" {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.cancel)
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard
            message.name == KfdxBridgeScript.handlerName,
            let body = message.body as? [String: Any],
            let cmd = body["cmd"] as? String
        else {
            return
        }

        switch cmd {
        case "httpRequestAsync":
            let requestId = body["requestId"] as? String ?? ""
            let payloadJson = body["payloadJson"] as? String ?? "{}"
            KfdxHttpClient.shared.executeRequest(payloadJson: payloadJson) { [weak self] responseJson in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    let idLit = Self.jsStringLiteral(requestId)
                    let resLit = Self.jsStringLiteral(responseJson)
                    self.webView.evaluateJavaScript(
                        "window.__kfdxMobileHttpCallback && window.__kfdxMobileHttpCallback(\(idLit), \(resLit));",
                        completionHandler: nil
                    )
                }
            }

        case "play":
            let url = body["url"] as? String ?? ""
            let referer = body["referer"] as? String ?? ""
            let startSec = (body["startSec"] as? NSNumber)?.doubleValue ?? 0
            let subtitleUrl = body["subtitleUrl"] as? String ?? ""
            playerManager.play(url: url, referer: referer, startSec: startSec, subtitleUrl: subtitleUrl)

        case "pause":
            playerManager.pause()

        case "resume":
            playerManager.resume()

        case "seek":
            let sec = (body["sec"] as? NSNumber)?.doubleValue ?? 0
            playerManager.seek(to: sec)

        case "setSpeed":
            let speed = (body["speed"] as? NSNumber)?.doubleValue ?? 1.0
            playerManager.setSpeed(speed)

        case "setAspect":
            let mode = body["mode"] as? String ?? "fit"
            playerManager.setAspect(mode: mode)

        case "setVideoQuality":
            let maxHeight = (body["maxHeight"] as? NSNumber)?.intValue ?? 0
            playerManager.setVideoQuality(maxHeight: maxHeight)

        case "stop":
            playerManager.stop()

        case "enterPip":
            playerManager.enterPip()

        case "setBrightness":
            let value = (body["value"] as? NSNumber)?.doubleValue ?? 0.5
            UIScreen.main.brightness = CGFloat(min(1.0, max(0.05, value)))

        case "setVolume":
            let value = Float(min(1.0, max(0.0, (body["value"] as? NSNumber)?.doubleValue ?? 0.5)))
            if let slider = volumeView?.subviews.compactMap({ $0 as? UISlider }).first {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.01) {
                    slider.value = value
                }
            }

        case "setOrientation":
            let mode = body["mode"] as? String ?? "portrait"
            applyOrientation(mode: mode)

        case "openUrl", "installUpdateApk":
            if let urlStr = body["url"] as? String, let url = URL(string: urlStr) {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }

        case "notifyAppReady":
            pushStorageInfo()

        case "setNetworkConfig":
            let dohEnabled = (body["dohEnabled"] as? Bool) ?? true
            let proxyUrl = (body["proxyUrl"] as? String) ?? ""
            KfdxHttpClient.shared.configure(dohEnabled: dohEnabled, proxyUrl: proxyUrl)

        case "setSubtitle":
            let url = (body["url"] as? String) ?? ""
            playerManager.setSubtitle(urlString: url)

        case "setAudioBoost":
            let percent = (body["percent"] as? NSNumber)?.intValue ?? 100
            playerManager.setAudioBoost(percent: percent)

        case "startDownload":
            let payloadJson = (body["payloadJson"] as? String) ?? "{}"
            KfdxDownloadManager.shared.start(payloadJson: payloadJson)

        case "pauseDownload":
            let id = (body["id"] as? String) ?? ""
            KfdxDownloadManager.shared.pause(id: id)

        case "resumeDownload":
            let id = (body["id"] as? String) ?? ""
            KfdxDownloadManager.shared.resume(id: id)

        case "removeDownload":
            let id = (body["id"] as? String) ?? ""
            KfdxDownloadManager.shared.remove(id: id)

        case "clearDownloadCache":
            KfdxDownloadManager.shared.clearCache()

        case "setWifiOnlyDownloads":
            let enabled = (body["enabled"] as? Bool) ?? true
            KfdxDownloadManager.shared.setWifiOnly(enabled)

        case "setVideoEffects", "exitApp":
            // Video shader effects and programmatic exit are Android-specific on iOS.
            break

        default:
            break
        }
    }

    // MARK: - Orientation

    private func applyOrientation(mode: String) {
        let mask: UIInterfaceOrientationMask
        switch mode {
        case "landscape":
            mask = .landscape
        case "sensor":
            mask = .allButUpsideDown
        default:
            mask = .portrait
        }
        orientationMask = mask

        if #available(iOS 16.0, *) {
            setNeedsUpdateOfSupportedInterfaceOrientations()
            if let scene = view.window?.windowScene {
                let prefs = UIWindowScene.GeometryPreferences.iOS(interfaceOrientations: mask)
                scene.requestGeometryUpdate(prefs) { _ in }
            }
        } else {
            let target: UIInterfaceOrientation
            switch mode {
            case "landscape": target = .landscapeRight
            default: target = .portrait
            }
            UIDevice.current.setValue(target.rawValue, forKey: "orientation")
            UIViewController.attemptRotationToDeviceOrientation()
        }
    }

    // MARK: - KfdxPlayerDelegate

    func playerDidUpdateState(json: String) {
        dispatchEvent(name: "kfdx-mobile-player-state", detailJson: json)
    }

    func playerDidUpdateTracks(json: String) {
        dispatchEvent(name: "kfdx-mobile-player-tracks", detailJson: json)
    }

    func playerDidChangeActive(active: Bool) {
        isPlayerActive = active
        setNeedsStatusBarAppearanceUpdate()
        if #available(iOS 11.0, *) {
            setNeedsUpdateOfHomeIndicatorAutoHidden()
        }
    }

    // MARK: - KfdxDownloadDelegate

    func downloadsDidUpdate(downloadsJson: String, storageJson: String) {
        let js = """
        window.__kfdxIosDownloadsJson = \(Self.jsStringLiteral(downloadsJson));
        window.__kfdxIosStorageJson = \(Self.jsStringLiteral(storageJson));
        window.dispatchEvent(new CustomEvent('kfdx-mobile-downloads-update', { detail: \(downloadsJson) }));
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func dispatchEvent(name: String, detailJson: String) {
        let js = "window.dispatchEvent(new CustomEvent('\(name)', { detail: \(detailJson) }));"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - Helpers

    private static func jsStringLiteral(_ value: String) -> String {
        guard
            let data = try? JSONSerialization.data(withJSONObject: [value], options: []),
            let arr = String(data: data, encoding: .utf8),
            arr.count >= 2
        else {
            return "\"\""
        }
        // Strip outer [ and ]
        return String(arr.dropFirst().dropLast())
    }
}

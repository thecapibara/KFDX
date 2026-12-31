import Foundation
import WebKit

enum KfdxBridgeScript {
    static let handlerName = "kfdx"

    static func makeUserScript() -> WKUserScript {
        let js = #"""
        (function () {
          if (window.KFDXMobile) return;

          window.__kfdxIosDownloadsJson = window.__kfdxIosDownloadsJson || "[]";
          window.__kfdxIosStorageJson = window.__kfdxIosStorageJson || '{"usedBytes":0,"freeBytes":0}';

          function post(cmd, payload) {
            try {
              var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kfdx;
              if (!mh) return;
              mh.postMessage(Object.assign({ cmd: cmd }, payload || {}));
            } catch (_) {}
          }

          window.KFDXMobile = {
            httpRequest: function () {
              return JSON.stringify({ status: 0, ok: false, url: "", body: "", dohBypass: false, error: "Sync HTTP unsupported on iOS" });
            },
            httpRequestAsync: function (requestId, payloadJson) {
              post("httpRequestAsync", { requestId: String(requestId), payloadJson: String(payloadJson || "{}") });
            },
            setNetworkConfig: function (dohEnabled, proxyUrl) {
              post("setNetworkConfig", { dohEnabled: Boolean(dohEnabled), proxyUrl: String(proxyUrl || "") });
            },
            notifyAppReady: function () {
              post("notifyAppReady");
            },
            play: function (url, referer, startSec, subtitleUrl) {
              post("play", {
                url: String(url || ""),
                referer: String(referer || ""),
                startSec: Number(startSec || 0),
                subtitleUrl: String(subtitleUrl || "")
              });
            },
            pause: function () { post("pause"); },
            resume: function () { post("resume"); },
            seek: function (sec) { post("seek", { sec: Number(sec || 0) }); },
            setSpeed: function (speed) { post("setSpeed", { speed: Number(speed || 1) }); },
            setAspect: function (mode) { post("setAspect", { mode: String(mode || "fit") }); },
            setVideoQuality: function (maxHeight) { post("setVideoQuality", { maxHeight: Number(maxHeight || 0) }); },
            setSubtitle: function (url) { post("setSubtitle", { url: String(url || "") }); },
            setAudioBoost: function (percent) { post("setAudioBoost", { percent: Number(percent || 100) }); },
            setVideoEffects: function (configJson) { post("setVideoEffects", { configJson: String(configJson || "") }); },
            stop: function () { post("stop"); },
            enterPip: function () { post("enterPip"); },
            setBrightness: function (value) { post("setBrightness", { value: Number(value || 0.5) }); },
            setVolume: function (value) { post("setVolume", { value: Number(value || 0.5) }); },
            setOrientation: function (mode) { post("setOrientation", { mode: String(mode || "portrait") }); },
            startDownload: function (payloadJson) { post("startDownload", { payloadJson: String(payloadJson || "{}") }); },
            pauseDownload: function (id) { post("pauseDownload", { id: String(id || "") }); },
            resumeDownload: function (id) { post("resumeDownload", { id: String(id || "") }); },
            removeDownload: function (id) { post("removeDownload", { id: String(id || "") }); },
            clearDownloadCache: function () { post("clearDownloadCache"); },
            getDownloads: function () { return window.__kfdxIosDownloadsJson || "[]"; },
            setWifiOnlyDownloads: function (enabled) { post("setWifiOnlyDownloads", { enabled: Boolean(enabled) }); },
            getStorageInfo: function () { return window.__kfdxIosStorageJson || '{"usedBytes":0,"freeBytes":0}'; },
            openUrl: function (url) { post("openUrl", { url: String(url || "") }); },
            exitApp: function () { post("exitApp"); },
            installUpdateApk: function (url) { post("installUpdateApk", { url: String(url || "") }); }
          };
        })();
        """#
        return WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }
}

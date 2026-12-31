# KFDX Mobile iOS (`packages/mobile-ios`)

Shared native Swift wrapper for `RDX` and `UDX` on iPhone & iPad (iOS 15+).
Reuses the exact frontend `dist/` built by `apps/rdx-mobile` and `apps/udx-mobile` without any server relay or proxy.

## Architecture

- **`KfdxBridgeScript.swift`**: Injects `window.KFDXMobile` into `WKWebView` compatible with `@kfdx/mobile-shell/src/platform/bridge.ts`.
- **`KfdxAssetSchemeHandler.swift`**: Serves bundled `www/` assets from `kfdx://app/index.html`.
- **`KfdxHttpClient.swift`**: Native `URLSession` HTTP bridge with cookies, custom `User-Agent`, `Referer` persistence, and HTTP/HTTPS/SOCKS proxy support.
- **`KfdxDownloadManager.swift`**: Offline downloads (`AVAssetDownloadURLSession` for HLS `.m3u8` + `URLSessionDownloadTask` for MP4), Wi-Fi-only toggle, metadata persistence, and real disk usage stats.
- **`KfdxSubtitleView.swift`**: Native `.vtt` / `.srt` subtitle overlay positioned above `AVPlayerLayer` and below the transparent `WKWebView`.
- **`KfdxPlayerManager.swift`**: Native `AVPlayer` + `AVPlayerLayer` behind the transparent `WKWebView`, with local offline playback, `Referer` headers, external subtitles, audio boost, PiP, AirPlay, speed/aspect/quality controls, and lock-screen remote commands.
- **`KfdxMobileViewController.swift`**: Layout, safe-area CSS vars (`--safe-top/bottom/left/right`), orientation locking, brightness/volume controls, and external link handling.

## Building Unsigned `.ipa` (Free, No Apple Developer Account)

GitHub Actions builds unsigned `.ipa` packages on `macos-15` using `.github/workflows/ios-build.yml` (`xcodegen` + `xcodebuild CODE_SIGNING_ALLOWED=NO`).

Users can install the `.ipa` on iPhone/iPad for free using:
- **SideStore** or **AltStore** (with a free Apple ID)
- **LiveContainer**
- **TrollStore** (on supported iOS versions)
- **Feather / ESign** (if using a personal certificate)

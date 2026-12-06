# UDX — Technical Specification & Architecture

## 1. Vision & UX Concept
**UDX** combines the responsiveness and desktop ergonomics of **Spotify Desktop** with the cinematic, immersive visual language of **Android TV / Google TV / Apple TV+**:
- **Dynamic Ambient Hero Banner**: Full-bleed high-resolution backdrop of the currently focused movie/series with radial vignette gradients, smooth cross-fade transitions, IMDb/Kinopoisk ratings, release year, genre pills, and quick actions (`Дивитися`, `Трейлер`, `У закладки`).
- **Navigation**:
  - Top glassmorphic navigation pill bar (`Пошук`, `Головна`, `Фільми`, `Серіали`, `Мультфільми`, `Аніме`, `Моя бібліотека`) + collapsible left quick-rail (Settings, Mirror Status indicator, Mini-Player toggle).
  - Full support for both **Mouse/Trackpad** and **Keyboard/Gamepad/Remote** (`Arrow keys`, `Enter`, `Escape`, `Space`).
- **Horizontal Swimlanes (Carousels)**:
  - **«Продовжити перегляд» (Play Next)** — top priority row showing episodes/movies in progress with a visual progress bar, `S02E05`, and remaining time.
  - Category swimlanes with 16:9 widescreen cards and 2:3 poster cards that scale up (`scale-105`), glow with ambient shadow, and update the Hero backdrop on focus/hover.

---

## 2. Core Functional Requirements

### 2.1. Dual Providers & Sources UI (`UASerials + Eneyida`)
UDX aggregates Ukrainian catalogs, search results, and streams concurrently from **`https://uaserials.com`** and **`https://eneyida.tv`** with cross-provider deduplication (`parser::dedup`):
- **Sources & Network Settings (`Джерела та мережа`)**: Clean two-card status panel displaying live online/offline status, ping latency, DoH indicator, and a priority selector to control which provider's cards appear first during deduplication (`active_mirror` stores the preferred primary source without disabling the other).
- **Parallel Health Probe**: Rust backend (`mirror::check_all_mirrors`) probes both providers concurrently with DoH fallback and reports response latency.
- **Standard TLS + DoH Transport**: Both `eneyida.tv` and `uaserials.com` work directly through `client::HttpClient` (`reqwest` + DoH fallback + persistent cookie jar), eliminating the need for browser TLS emulation or Cloudflare challenges.
- **Optional Proxy Support**: Ability to specify a custom HTTP/SOCKS5 proxy in settings if an ISP blocks access.

### 2.2. Cookie Persistence
1. **Shared Persistent Cookie Jar**: `HttpClient` stores session cookies on disk in the app data directory so sessions survive app restarts.

### 2.3. Video Player & Stream Decryption
- **Stream Extraction**:
  - **Eneyida (`eneyida.rs` + `playerjs.rs`)**: Extracts PlayerJS trees and direct `.m3u8` / `.mp4` streams from embed players (`hdvbua.pro`, `ashdi.vip`, `tortuga.*`).
  - **UASerials (`uaserials.rs`)**: Decrypts `<player-control data-tag1='...'>` via **PBKDF2-HMAC-SHA512 (999 iterations) + AES-256-CBC**, then decodes `TortugaCore` obfuscated `file`/`subtitle` strings (Base64 + linear XOR) into full multi-season/episode/dub trees and `.m3u8`/`.vtt` URLs.
  - **Loopback CORS Stream Proxy (`stream_proxy.rs`)**: Rewrites `.m3u8`/`.mp4`/`.vtt` URLs through `127.0.0.1:<port>` with CORS headers for WebGL2 shaders (`UDX Labs`) and WebAudio EQ.
- **Custom Cinema Player**:
  - Quality selector (`1080p Ultra`, `1080p`, `720p`, etc.) with seamless timestamp retention on switch.
  - Audio / Translator switcher & Subtitle selector.
  - Episode drawer & automatic "Next Episode" countdown overlay at the end of an episode.
  - Keyboard shortcuts (`Space` play/pause, `F` fullscreen, `M` mute, `Left/Right` ±10s, `Up/Down` volume, `P` mini-player).

### 2.4. Always-on-Top Mini-Player (Міні-плеєр поверх усіх вікон)
Two seamless modes for multitasking while watching:
1. **In-App Docked Mini-Player (Spotify style)**: When browsing other movies inside UDX while a video is playing, the video shrinks into a sleek floating bar/corner player inside the app.
2. **System-Wide Always-on-Top Window (Browser PiP style)**:
   - Clicking "Згорнути поверх вікон" transforms or detaches the player into a compact, frameless (`decorations: false`), `always_on_top: true` window that floats above all OS windows (browsers, IDE, messengers).
   - Supports dragging anywhere on screen, resizing, hover controls (Play/Pause, ±10s, Next Episode, Expand back to full UDX window), and native Picture-in-Picture fallback.

### 2.5. Watch Progress & Local Database ("Продовжити перегляд")
Stored locally in SQLite (`rdx_data.db`):
- **`watch_history` table**:
  - Saves playback position every 5 seconds and on pause/close.
  - Remembers the exact **Translator (Озвучка)**, **Season**, **Episode**, **Video Quality**, and **Timestamp (`position_sec` / `duration_sec`)**.
  - Marks episodes as watched (>90% progress) and automatically suggests the next episode in the "Play Next" row on the Home screen.
- **`bookmarks` table**:
  - Local favorites lists (`Дивлюсь`, `В планах`, `Переглянуто`, `Улюблене`).

---

## 3. System Architecture

```mermaid
flowchart LR
    subgraph Frontend ["Frontend (React + Tailwind + Framer Motion)"]
        UI["Android TV UI\n(Hero, Swimlanes, Search)"]
        Player["Video Player\n(HLS.js + Custom OSD)"]
        MiniUI["Mini-Player Mode\n(Always-on-Top / PiP)"]
        MirrorModal["Sources & Network UI\n(UASerials + Eneyida)"]
    end

    subgraph Backend ["Rust Core (Tauri v2)"]
        Cmd["Tauri IPC Commands"]
        MirrorMgr["Source Health Monitor\n(Ping & DoH Check)"]
        Http["HTTP Client\n(Cookie Store + DoH + Proxy)"]
        Parser["Eneyida & UASerials Parsers\n(Deduplicated Catalog & Streams)"]
        DB[("SQLite DB\n(Watch Progress, Bookmarks, Settings)")]
        WinCtrl["Window Controller\n(Always-on-Top PiP)"]
    end

    UI <--> Cmd
    Player <--> Cmd
    MiniUI <--> WinCtrl
    MirrorModal <--> MirrorMgr
    Cmd --> MirrorMgr
    Cmd --> Parser
    Cmd --> DB
    Cmd --> WinCtrl
    Parser --> Http
    MirrorMgr --> Http
    Http <-->|"HTTPS (uaserials.com + eneyida.tv)"| Remote["UASerials, Eneyida & CDN"]
```

---

## 6. Local Security Boundaries
- **Wi-Fi Remote (`remote.rs`)**: binds to LAN only while enabled and requires a per-session 128-bit token carried in the QR URL. Requests without a matching token get `403`; no wildcard CORS headers are emitted.
- **Loopback Stream Proxy (`stream_proxy.rs`)**: every rewritten URL carries a per-session token; responses are readable only by allowlisted Tauri WebView origins. Upstream targets remain restricted to public `http`/`https` hosts.
- **OS Handoff (`commands/mod.rs`)**: `open_url` accepts only absolute `http`/`https` URLs; external players receive a validated URL after `--` (mpv) so it cannot be parsed as a flag.
- **WebView CSP (`tauri.conf.json`)**: explicit `default-src`, `script-src`, `connect-src`, `img-src`, `media-src` and `worker-src` policies; the asset protocol is scoped to `$DOWNLOAD/udx/downloads/**`.
- **Versioning (`src/services/version.ts`)**: runtime version comes from Tauri `getVersion()` with a Vite `__APP_VERSION__` fallback, so update checks never compare against a stale literal.
- **Crash Containment**: release builds unwind instead of aborting; mutex poisoning is recovered in background services; the React tree is wrapped in `ErrorBoundary`.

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

### 2.1. Providers & Mirror Manager (Провайдери Eneyida + UASerials)
UDX aggregates Ukrainian catalogs and streams from **`https://eneyida.tv`** and **`https://uaserials.com`** with cross-provider deduplication (`parser::dedup`):
- **Dynamic Mirror Switcher UI**: Quick modal accessible directly from the top bar (shows connection status badge: Green = Online + ping in ms, Red = Blocked/Offline).
- **Custom Mirrors**: Users can add any new mirror URL (auto-normalized, trailing slash stripped, tested via GET request).
- **Auto-Failover & Ping Check**: Parallel health probe in Rust (`mirror::check_mirrors`) that measures response latency and detects ISP block pages.
- **Standard TLS + DoH Transport**: Both `eneyida.tv` and `uaserials.com` work directly through `client::HttpClient` (`reqwest` + DoH fallback + persistent cookie jar), eliminating the need for browser TLS emulation or Cloudflare challenges.
- **Optional Proxy / DoH Support**: Ability to specify a custom HTTP/SOCKS5 proxy in settings if ISP blocks occur.

### 2.2. Captcha Bridge & Cookie Persistence
1. **Shared Persistent Cookie Jar**: `HttpClient` stores cookies (`PHPSESSID`, `dle_user_id`, `dle_password`, etc.) on disk in the app data directory so sessions survive app restarts.
2. **Interactive Captcha Bridge (WebView Verification Modal)**: Available on demand from settings if a custom mirror returns `403`/`503` or a verification challenge; harvests cookies back into `PersistentCookieStore`.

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
        MirrorModal["Mirror & Captcha UI"]
    end

    subgraph Backend ["Rust Core (Tauri v2)"]
        Cmd["Tauri IPC Commands"]
        MirrorMgr["Mirror Manager\n(Ping, Failover, Config)"]
        Http["Anti-Bot HTTP Client\n(Cookie Store + Captcha Bridge)"]
        Parser["HDRezka Parser & #h Decryptor"]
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
    Http <-->|"HTTPS (rezka-tv.org / Mirror)"| Remote["HDRezka Mirrors & CDN"]
```

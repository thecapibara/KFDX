# UDX. — Ukrainian Desktop Streaming Client

<p align="center">
  <img src="assets/banner.jpg" width="100%" alt="UDX Hero Banner" />
</p>

<p align="center">
  <b>Native cross-platform desktop client for watching movies, series, cartoons, and anime in Ukrainian with an Android TV / Apple TV inspired interface.</b><br/>
  Aggregates <b>4 Ukrainian streaming providers</b> (<b>Eneyida</b>, <b>UASerials</b>, <b>UAFLIX</b>, and <b>AniTube</b>) in parallel with smart cross-provider deduplication.<br/>
  Built with <b>Rust (Tauri v2)</b>, <b>React 19</b>, <b>TypeScript</b>, and <b>Tailwind CSS</b>.
</p>

---

> [!IMPORTANT]
> **🇺🇦 Interface Language:** The application UI is entirely in **Ukrainian (`Українська`)**. Other UI localizations are not planned at this time.

---

## 📸 Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/home.jpg" alt="UDX Home and Continue Watching" /><br/>
      <sub><b>Home, Hero Banner & Continue Watching</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/details.jpg" alt="UDX Release Details and Voiceover Picker" /><br/>
      <sub><b>Release Details, TMDB Backdrop & Voiceovers</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/anime.jpg" alt="UDX Anime Catalog across 4 providers" /><br/>
      <sub><b>Anime Catalog (4-Provider Tandem)</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/player.jpg" alt="UDX Custom HLS Video Player" /><br/>
      <sub><b>Custom HLS Video Player & Controls</b></sub>
    </td>
  </tr>
</table>

---

## ✨ Features

- **4-Provider Tandem & Smart Deduplication**
  - Searches and browses **Eneyida**, **UASerials**, **UAFLIX**, and **AniTube** concurrently (~25,000–30,000 unique titles across movies, series, cartoons, and anime), interleaved round-robin.
  - Cross-provider deduplication merges shared titles by Ukrainian title, original title, and release year while preferring clean vertical `2:3` posters over landscape thumbnails.
  - Combines voiceovers/dubs from all matched providers inside each release page (tagging provider names only when dub titles collide), persists alternate URLs in SQLite for Continue Watching, and automatically falls back across providers if a primary page has zero streams.
- **Typo-Tolerant Fuzzy Search**
  - Automatic typo correction when direct queries return fewer than 3 hits (combining Google Suggest `hl=uk`, Ukrainian Wikipedia suggestions, TMDB search, and Unicode Levenshtein filtering), paired with relevance ranking.
- **Smart TV Inspired Interface**
  - OLED dark theme with customizable accent colors and card styles, `2:3` poster grids, 1080p TMDB hero & release backdrops, TMDB recommendations, and fullscreen release pages.
  - Fast selectors for voiceovers, seasons, and episodes.
- **Custom Video Player (`HLS` + `MP4`)**
  - Adaptive quality (`Auto` plus manual resolution tiers) with instant switching.
  - Right-click context menu: voiceover, episodes, quality, playback speed (`0.25x–2x`), aspect ratio, subtitles, and audio settings.
  - **Audio Presets:** Standard, Clear Dialogue, Cinema, Night Mode, Headphones.
  - **Tools:** A–B repeat (`L`), frame screenshot (`S`), sleep timer, stream diagnostics (`I`), and Turbo buffer.
  - **UDX Labs (Experimental):** shader video enhancement, Smart Upscale, Frame Boost, Ambilight, HDR Tone Map, intro skip, and Eco mode.
- **3 Window Modes** (single persistent `<video>` instance)
  1. Full theater mode.
  2. Docked in-app mini-player.
  3. Always-on-top floating PiP window (including Wayland support).
- **Local SQLite Persistence**
  - Watch progress (voiceover, season, episode, timestamp) powering Continue Watching on Home.
  - Categorized bookmarks and offline download queue.
- **Networking & OTA Updates**
  - Built-in local Rust HLS/MP4/VTT proxy (`CORS` + header handling), `HTTP` / `SOCKS5` proxy support, and automatic Anubis PoW anti-bot solving with a persistent cookie jar.
  - Signed OTA updates delivered via GitHub Releases (`tauri-plugin-updater`).
  - **Discord Rich Presence** — _in development_.

---

## ⌨️ Player Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` / `K` / Click | Play / Pause |
| Double Click / `F` | Toggle fullscreen |
| `←` / `→` | Seek **±5s** |
| `Shift + ←` / `Shift + →` | Seek **±30s** |
| `↑` / `↓` | Volume **±5%** |
| `M` | Mute / Unmute |
| `L` | A–B repeat (`A` → `B` → reset) |
| `S` | Save frame screenshot (`.png`) |
| `I` | Stream statistics & diagnostics |
| Right Click | Player context menu |

---

## 🛠 Development & Build

### Prerequisites
- **Rust** (`1.77+`)
- **Node.js** (`20+`)
- Platform WebView & media dependencies (on Linux: `webkit2gtk-4.1` and `gstreamer1` plugins)

### Run in Development Mode
```bash
npm install
npm run tauri dev
```

### Build Release Packages (`.AppImage`, `.deb`, `.rpm`, `.exe`, `.dmg`)
```bash
npm run tauri build
```

### Verification
```bash
cd src-tauri && cargo check && cargo test --lib
cd .. && npm run build
```

See [docs/SPEC.md](docs/SPEC.md) and [docs/TASKS.md](docs/TASKS.md) for architecture details and implementation history.

---

## ⚠️ Disclaimer

**UDX** is an unofficial, open-source third-party desktop client created strictly for educational and personal use. It is not affiliated with, endorsed by, or connected to **Eneyida**, **UASerials**, **UAFLIX**, or **AniTube**. The application does **not** host, store, or distribute copyrighted content — all metadata and media streams are fetched directly from publicly accessible websites.

---

## 📄 License

Distributed under the **GNU General Public License v3.0** (`GPL-3.0-only`). See [LICENSE](LICENSE) for full details.

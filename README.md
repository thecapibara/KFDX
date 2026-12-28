# KFDX — KinoForge Digital Xperience

<p align="center">
  <a href="https://github.com/thecapibara/KFDX/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/thecapibara/KFDX/ci.yml?style=flat-square&label=CI" alt="CI Status" />
  </a>
  <a href="https://github.com/thecapibara/KFDX/releases?q=RDX&expanded=true">
    <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fthecapibara%2FKFDX%2Fmain%2Fapps%2Frdx-desktop%2Fpackage.json&query=%24.version&label=RDX&style=flat-square&color=e11d48" alt="RDX latest version" />
  </a>
  <a href="https://github.com/thecapibara/KFDX/releases?q=RDX-TV&expanded=true">
    <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fthecapibara%2FKFDX%2Fmain%2Fapps%2Frdx-tv%2Fpackage.json&query=%24.version&label=RDX-TV&style=flat-square&color=e11d48" alt="RDX-TV latest version" />
  </a>
  <a href="https://github.com/thecapibara/KFDX/releases?q=UDX&expanded=true">
    <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fthecapibara%2FKFDX%2Fmain%2Fapps%2Fudx-desktop%2Fpackage.json&query=%24.version&label=UDX&style=flat-square&color=e11d48" alt="UDX latest version" />
  </a>
  <a href="https://github.com/thecapibara/KFDX/releases?q=UDX-TV&expanded=true">
    <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fthecapibara%2FKFDX%2Fmain%2Fapps%2Fudx-tv%2Fpackage.json&query=%24.version&label=UDX-TV&style=flat-square&color=e11d48" alt="UDX-TV latest version" />
  </a>
  <a href="https://github.com/thecapibara/KFDX/releases?q=rdx-mobile&expanded=true">
    <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fthecapibara%2FKFDX%2Fmain%2Fapps%2Frdx-mobile%2Fpackage.json&query=%24.version&label=RDX%20Android&style=flat-square&color=e11d48" alt="RDX Android latest version" />
  </a>
  <a href="https://github.com/thecapibara/KFDX/releases?q=udx-mobile&expanded=true">
    <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fthecapibara%2FKFDX%2Fmain%2Fapps%2Fudx-mobile%2Fpackage.json&query=%24.version&label=UDX%20Android&style=flat-square&color=e11d48" alt="UDX Android latest version" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Desktop%20%7C%20Android%20%7C%20Android%20TV%20%7C%20Tizen%20%7C%20webOS-18181b?style=flat-square" alt="Platforms" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-10b981?style=flat-square" alt="GPL-3.0 License" />
  </a>
</p>

<p align="center">
  <img src="assets/banner.jpg" width="100%" alt="KFDX — KinoForge Digital Xperience" />
</p>

<p align="center">
  <b>Unified monorepo for the KinoForge family of Ukrainian streaming clients — Desktop (Linux, Windows, macOS), Android (Phones &amp; Tablets) &amp; Smart TV (Android TV, Samsung Tizen, LG webOS).</b><br/>
  Built with <b>Rust (Tauri v2)</b>, <b>Kotlin (ExoPlayer / Media3)</b>, <b>React 19</b>, <b>Preact</b>, <b>TypeScript</b>, and <b>Tailwind CSS</b>.
</p>

---

> [!IMPORTANT]
> **🇺🇦 Interface Language Note:**
> The application interfaces (menus, OSD controls, and settings) are **in Ukrainian** (`Українська`), with built-in prioritization and `🇺🇦` badge highlighting for Ukrainian voiceover studios.

The name continues the original **RDX = Rezka Desktop Xperience**; now that the family spans both Desktop and Smart TV, “Desktop” becomes **Digital**.

## Apps

| App | Platform | Providers | Latest Release |
| :--- | :--- | :--- | :--- |
| **RDX** | Linux · Windows · macOS | HDRezka | [![RDX Release](https://img.shields.io/github/v/release/thecapibara/KFDX?filter=rdx-v*&style=flat-square&color=e11d48&label=release)](https://github.com/thecapibara/KFDX/releases?q=RDX&expanded=true) |
| **RDX-TV** | Android TV · Tizen · webOS | HDRezka | [![RDX-TV Release](https://img.shields.io/github/v/release/thecapibara/KFDX?filter=rdx-tv-v*&style=flat-square&color=e11d48&label=release)](https://github.com/thecapibara/KFDX/releases?q=RDX-TV&expanded=true) |
| **UDX** | Linux · Windows · macOS | Eneyida · UASerials · UAFLIX · AniTube | [![UDX Release](https://img.shields.io/github/v/release/thecapibara/KFDX?filter=udx-v*&style=flat-square&color=e11d48&label=release)](https://github.com/thecapibara/KFDX/releases?q=UDX&expanded=true) |
| **UDX-TV** | Android TV · Tizen · webOS | Eneyida · UASerials · UAFLIX · AniTube | [![UDX-TV Release](https://img.shields.io/github/v/release/thecapibara/KFDX?filter=udx-tv-v*&style=flat-square&color=e11d48&label=release)](https://github.com/thecapibara/KFDX/releases?q=UDX-TV&expanded=true) |
| **RDX (Android)** | Android (Phones &amp; Tablets) | HDRezka | [![RDX Android Release](https://img.shields.io/github/v/release/thecapibara/KFDX?filter=rdx-mobile-v*&style=flat-square&color=e11d48&label=release)](https://github.com/thecapibara/KFDX/releases?q=rdx-mobile&expanded=true) |
| **UDX (Android)** | Android (Phones &amp; Tablets) | Eneyida · UASerials · UAFLIX · AniTube | [![UDX Android Release](https://img.shields.io/github/v/release/thecapibara/KFDX?filter=udx-mobile-v*&style=flat-square&color=e11d48&label=release)](https://github.com/thecapibara/KFDX/releases?q=udx-mobile&expanded=true) |

## Screenshots

<table>
  <tr>
    <td align="center" width="43%">
      <a href="assets/screenshot-desktop.jpg"><img src="assets/screenshot-desktop.jpg" alt="KFDX Desktop (RDX)" /></a><br/>
      <sub><b>Desktop</b> · RDX / UDX</sub>
    </td>
    <td align="center" width="43%">
      <a href="assets/screenshot-tv.jpg"><img src="assets/screenshot-tv.jpg" alt="KFDX Smart TV (UDX-TV)" /></a><br/>
      <sub><b>Smart TV</b> · TV2 (RDX-TV / UDX-TV)</sub>
    </td>
    <td align="center" width="14%">
      <a href="assets/screenshot-mobile.jpg"><img src="assets/screenshot-mobile.jpg" alt="KFDX Android (UDX)" /></a><br/>
      <sub><b>Android</b></sub>
    </td>
  </tr>
</table>

## ⬇️ Download & Installation

Prebuilt binaries for all 6 apps are published on **[GitHub Releases](https://github.com/thecapibara/KFDX/releases)**:

- **Desktop (`RDX`, `UDX` — with OTA auto-updates):**
  - **Linux**: `.AppImage` (`chmod +x *.AppImage && ./*.AppImage`), `.deb`, or `.rpm`.
  - **Windows**: `.exe` or `.msi` installer.
  - **macOS**: `.dmg` (if Gatekeeper blocks an unsigned build, run `xattr -cr /Applications/RDX.app` or `UDX.app`).
- **Android (`RDX`, `UDX` — Phones & Tablets):**
  - **APK**: `RDX-*.apk`, `UDX-*.apk` (touch-first UI, ExoPlayer, Media3 Labs Lite, offline downloads, PiP, Material You themed icon).
- **Smart TV (`RDX-TV`, `UDX-TV`):**
  - **Android TV**: `*-armv7.apk` (32-bit) or `*-arm64.apk` (64-bit).
  - **Samsung Tizen**: `*-tizen.wgt`.
  - **LG webOS**: `*.ipk`.

## Layout

```text
KFDX/
  apps/
    rdx-desktop/     # Tauri + React desktop client (HDRezka)
    rdx-mobile/      # Android phone/tablet client (HDRezka, Kotlin + Media3 + Preact)
    rdx-tv/          # Preact Smart TV client (HDRezka)
    udx-desktop/     # Tauri + React desktop client (4 Ukrainian providers)
    udx-mobile/      # Android phone/tablet client (4 providers, Kotlin + Media3 + Preact)
    udx-tv/          # Preact Smart TV client (4 Ukrainian providers)
  packages/
    desktop-core/    # shared desktop WebGL shaders, LUT engine, episode tracker, random picker, formatting, ukrainize
    mobile-android/  # shared Android Kotlin library (KfdxMobileActivity, Media3 ExoPlayer, Effects, OfflineDownloadService)
    mobile-shell/    # shared touch-first Preact UI, offline download service & bridge for Android phones/tablets
    sync-core/       # shared zero-knowledge E2E sync engine (ChaCha20+HMAC-SHA256, LWW merge, QR/PIN pairing)
    sync-worker/     # free Cloudflare Worker + KV backend for KFDX Sync + Vite dev middleware
    tv-shell/        # shared Preact UI, hooks, platform adapters, theme/sound, Vite config helper
    tv-core/         # shared TV types, HTTP, Anubis PoW, playerjs, dedup, fuzzy, tmdb, crypto, ukrainize
    tv-relay/        # shared hardened Cloudflare Worker relay for Smart TV
  crates/            # Cargo workspace: kfdx-security, kfdx-anubis, kfdx-crypto, kfdx-discord-rpc, kfdx-tauri-core
  .github/           # path-filtered CI + reusable TV/Desktop release pipelines
  docs/              # architecture, CI, versioning, migration history
```

Provider parsers remain per app because their HTML/JSON structures differ.

## KFDX Sync (E2E)

All 6 apps (`RDX`, `UDX`, `RDX-TV`, `UDX-TV`, `RDX Android`, `UDX Android`) support **zero-knowledge, end-to-end encrypted two-way sync** for bookmarks, watch progress, and episode progress using QR codes or a 6-character PIN.

- Client encryption: **ChaCha20 + HMAC-SHA256** (pure TypeScript in `packages/sync-core`, works on Tizen/webOS/Android/Desktop). The server never sees titles, URLs, or history.
- Backend deployment (2 commands on Cloudflare Workers free tier): see [packages/sync-worker/README.md](packages/sync-worker/README.md).

## Development

```bash
npm ci
npm run typecheck
npm run test
npm run build
cargo test --workspace --lib
```

## Versioning & OTA

- Versions are **independent per app** using [Changesets](https://github.com/changesets/changesets) (`npm run changeset`) and app-prefixed tags (`rdx-v*`, `rdx-tv-v*`, `rdx-mobile-v*`, `udx-v*`, `udx-tv-v*`, `udx-mobile-v*`).
- Desktop Tauri auto-updates read per-app manifests from the dedicated `updater` branch (`rdx-latest.json`, `udx-latest.json`); in-app update checks filter [KFDX Releases](https://github.com/thecapibara/KFDX/releases) by each app's tag prefix.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — monorepo boundaries and shared packages
- [docs/CI.md](docs/CI.md) — path-filtered CI and reusable release pipelines
- [docs/VERSIONING.md](docs/VERSIONING.md) — independent versioning and tag scheme
- [docs/MIGRATION.md](docs/MIGRATION.md) — completed migration log

## License

**GNU General Public License v3.0 only** (`GPL-3.0-only`). See [LICENSE](LICENSE).

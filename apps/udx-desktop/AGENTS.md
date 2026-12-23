# UDX — Ukrainian Desktop Streaming Client (Rust + Tauri v2)

## Project Overview
**UDX** is a cross-platform desktop streaming application (Windows, Linux, macOS) built with **Rust (Tauri v2)** and a modern **Smart TV / Android TV** inspired interface. It aggregates multiple Ukrainian streaming providers (**Eneyida**, **UASerials**, **UAFLIX**, **AniTube**) with cross-provider deduplication and typo-tolerant fuzzy search.

## Tech Stack
- **Core / Backend**: Rust (Tauri v2), `reqwest` (with cookie store & custom headers/TLS), `scraper` (HTML parsing), `rusqlite` (local SQLite state), shared workspace crates (`kfdx-security`, `kfdx-anubis`, `kfdx-crypto`, `kfdx-discord-rpc`).
- **Frontend / UI**: React 19 + TypeScript + Vite + Tailwind CSS + Framer Motion + Lucide Icons.
- **Video Player**: `hls.js` + custom OSD overlay + WebGL Labs shaders + dual Mini-Player modes (`docked` / `os_pip`).
- **Target Platforms**: Linux, Windows, macOS.

## Core Modules (Rust Backend `src-tauri/src/`)
1. `parser/` — **Multi-Provider Scrapers & Deduplication**:
   - Providers: `eneyida.rs`, `uaserials.rs`, `uafix.rs`, `anitube.rs`.
   - `playerjs.rs` — PlayerJS (`hdvbua.pro`, `ashdi.vip`, `tortuga.wtf`) playlist extraction.
   - `dedup.rs` & `fuzzy.rs` — cross-provider deduplication, Ukrainian/Latin diacritic folding, ranking, and typo-tolerant fallback.
2. `client/` — **HTTP & Session Client**: persistent User-Agent, cookie jar, DoH/proxy support, and Anubis PoW handling.
3. `downloader/` — **Offline Downloader**: direct MP4 Range downloads and HLS `.m3u8` variant/segment downloads with resume support and `ffmpeg` remuxing.
4. `storage/` — **Local SQLite Database**: watch progress, per-episode progress, bookmarks, downloads, TMDB cache, and alternate provider URLs (`media_alt_urls`).
5. `stream_proxy.rs` — **Loopback Media Proxy**: ephemeral `127.0.0.1` token-authenticated proxy for CORS-safe `.m3u8`, `.ts`, and `.vtt` playback and WebGL texture uploads.

## Verification
- Run `npm run typecheck`, `npm run test`, and `npm --workspace udx run build` for frontend changes.
- Run `cargo test --workspace --lib` for Rust changes.

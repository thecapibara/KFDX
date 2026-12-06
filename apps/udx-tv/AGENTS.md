# UDX-TV — Ukrainian Smart TV Streaming Client

## Project Overview
**UDX-TV** is an ultra-lightweight Smart TV client for **1–2 GB RAM TVs**, built on the
TV shell of **RDX-TV v2** but aggregating the **4 Ukrainian streaming providers** of the
UDX desktop app (**Eneyida**, **UASerials**, **UAFLIX**, **AniTube**).

- **Android TV (32-bit `armeabi-v7a` + 64-bit `arm64-v8a`)**: lightweight Kotlin shell (`android-tv/`) hosting a transparent Preact WebView UI over native **Media3 / ExoPlayer** + **OkHttp DoH (`1.1.1.1`)** + **SoundPool**.
- **Samsung Tizen (`.wgt`)**: packaged web app (`tizen/config.xml`) using native hardware **`webapis.avplay`** and direct provider fetches (`<access origin="*">`).
- **LG webOS (`.ipk`)**: packaged web app (`webos/appinfo.json`) using native `<video>` HLS + local Node.js **`webos-service`** (`webos/service/index.js`) with DoH (`1.1.1.1`/`8.8.8.8`) and CookieJar.

> This project started as a copy of RDX-TV v2. The TV shell (Preact UI, D-pad navigation,
> platform adapters, Tizen/webOS/Android packaging) is reused as-is; the data layer is being
> ported from the UDX desktop Rust backend (`../UDX/src-tauri`) into TypeScript under `src/services/`.

## Tech Stack
- **UI Core (`src/`)**: **Preact** (`preact/compat`) + TypeScript + Vite + Tailwind CSS (zero `framer-motion`, zero `tailwind-merge`, zero WebGL shaders, zero Cloudflare relays).
- **Platform Adapters (`src/platform/`)**:
  - `http.ts` — Android `OkHttp` bridge / webOS Luna service / Tizen direct `fetch` / Vite dev-only DoH proxy.
  - `player.ts` — Android `ExoPlayer` / Samsung `AVPlay` / LG webOS native HLS / lazy-loaded `hls.js` fallback.
  - `audio.ts` — Android `SoundPool` / Web Audio MP3 buffers + oscillator fallback.
- **Data layer (`src/services/`)**: TypeScript ports of the UDX Rust parsers (Eneyida, UASerials, UAFLIX, AniTube), cross-provider dedup, fuzzy search, PlayerJS stream parsing and the Anubis PoW solver.

## Build & Verification
- Dev server (with local DoH proxy): `npm run dev` (`http://localhost:1420`)
- Production web bundle check: `npm run build` (`tsc && vite build`)
- Samsung Tizen staging: `npm run build:tizen`
- LG webOS staging: `npm run build:webos`
- Android TV assets sync: `npm run build:android-assets`

## Workflow Rules
- **No Cloudflare / external relays**: all networking runs locally on the TV device.
- **TV Performance Budget**: avoid `backdrop-filter`, heavy JS animation libraries, and unbounded buffers on 1–2 GB RAM TVs.
- **Porting fidelity**: keep provider parsing behaviour identical to the UDX Rust source unless a TV-specific constraint requires a change; note deviations in the commit message.
- **Subagent / Swarm Model Policy**: Do NOT use `Model: "flash"` or `Model: "flash_lite"` for subagents in this project. Always use `Model: "inherit"`.

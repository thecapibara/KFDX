# UDX-TV. — Ukrainian Smart TV Streaming Client

<p align="center">
  <img src="assets/banner.jpg" width="100%" alt="UDX-TV banner" />
</p>

<p align="center">
  <b>Ultra-lightweight 10-foot Smart TV client that aggregates 4 Ukrainian providers — Eneyida, UASerials, UAFLIX and AniTube — into one catalog, built for 1–2 GB RAM TVs: Android TV (32-bit &amp; 64-bit), Samsung Tizen (<code>.wgt</code>) and LG webOS (<code>.ipk</code>).</b><br/>
  Built with <b>Preact</b>, <b>TypeScript</b>, <b>Tailwind CSS</b> and <b>native hardware video engines</b> (<b>Media3 / ExoPlayer</b>, <b>Samsung AVPlay</b>, <b>LG webOS HLS</b>) — zero Rust/Tauri overhead, zero Cloudflare relays.<br/>
  <sub>TV shell based on <a href="https://github.com/thecapibara/RDX-TV">RDX-TV</a>; provider data layer ported from the <a href="https://github.com/thecapibara/UDX">UDX</a> desktop client.</sub>
</p>

---

> [!IMPORTANT]
> **🇺🇦 Interface language:** the entire UI (menus, player OSD, settings, search) is **in Ukrainian**. Ukrainian voiceovers are prioritized and marked with a `🇺🇦` badge.

---

## ⚡ Why UDX-TV?

| Platform | Native shell | Hardware video engine | Networking |
| :--- | :--- | :--- | :--- |
| **Android TV** (32-bit `armeabi-v7a` & 64-bit `arm64-v8a`) | Lightweight Kotlin (`android-tv/`) | **Media3 / ExoPlayer** (16 MB buffer cap, `LoudnessEnhancer`) | **OkHttp** + **DoH (`1.1.1.1`)** + `CookieJar` |
| **Samsung Tizen** (`.wgt`) | Packaged Tizen Web App (`tizen/`) | **Samsung `webapis.avplay`** (with `suspend`/`restore`) | Direct provider fetch (`<access origin="*">`) |
| **LG webOS** (`.ipk`) | webOS App + local Node.js service (`webos/`) | Native `<video>` HLS pipeline | Local **`webos-service`** + **DoH (`1.1.1.1` / `8.8.8.8`)** + `CookieJar` |

- **No mirrors, no relays** — providers are fixed and aggregated automatically.
- **~78 KB gzip main JS**; `hls.js` is lazy-loaded only as a web fallback.
- **100% on-device** — no Cloudflare Workers or external proxies in production.

---

## 📚 Data sources (tandem)

UDX-TV merges four providers into a single catalog. Every request fans out to all of
them and the results are interleaved and de-duplicated across title variants and
original titles, while alternate provider URLs are kept for details/streams.

| Provider | Host | Content |
| :--- | :--- | :--- |
| **Eneyida** | `eneyida.tv` | Films, series, cartoons, anime |
| **UASerials** | `uaserials.com` | Series and films with Ukrainian voiceovers |
| **UAFLIX** | `uafix.net` | Films, series, cartoons |
| **AniTube** | `anitube.in.ua` | Anime series and films |

Provider logic lives in `src/services/providers/` and mirrors the UDX desktop parsers:

- `eneyida.ts`, `uafix.ts`, `uaserials.ts`, `anitube.ts` — catalog/search/details/streams.
- `playerjs.ts` — `Playerjs({ file, subtitle })` parser (single file and season/episode trees).
- `http.ts` — platform HTTP with a pure-JS **Anubis proof-of-work** solver.
- `crypto.ts` — UASerials AES-256-CBC / PBKDF2-SHA512 tags + TortugaCore XOR decoder.
- `dedup.ts` — cross-provider de-duplication, relevance ranking, translator disambiguation.
- `fuzzy.ts` — typo-tolerant search fallback (Levenshtein + suggestions).
- `tmdb.ts` — TMDB `w1280` backdrops and recommendations.

---

## ✨ Key features

- **One catalog from four sources** — home rows, category pages and search merge all
  providers, remove duplicates and merge voiceovers from alternate providers.
- **Lazy episode resolution** — UAFLIX/AniTube series pages are resolved per episode on demand.
- **10-foot TV UI** — True OLED (`#000000`) and Obsidian (`#09090b`) themes, 5 accent palettes,
  **OLED Care** mode, TMDB hero carousel and Apple TV / Disney+ style release details.
- **TV-remote-first navigation** — spatial D-pad navigation (`useTvNavigation` + LIFO `useTvBack`)
  across cards, filters, settings, player OSD and modals (Android TV Back, Tizen `Return`,
  webOS `Back`).
- **Native TV keyboard** — search uses the TV's own system keyboard (no overlapping in-app keyboard).
- **UDX audio feedback** — the original UDX `startup / hovercard / opencard / buttonclick`
  sounds via Android `SoundPool` and Web Audio buffers + oscillator fallback.
- **Unified player OSD** — ExoPlayer, Samsung AVPlay, webOS native HLS and `hls.js` fallback;
  quality `1080p / 720p / 480p / 360p`, Ukrainian voiceover switcher, seasons & episodes,
  15 s auto-next, aspect zoom, subtitles + sizing, playback speed, sleep timer, Android audio
  boost and a stream-stats HUD.
- **Settings** — `Вигляд і звук`, `Відтворення`, `Джерела` (provider status + optional proxy),
  `Про UDX-TV`.

---

## 📸 Screenshots

<p align="center">
  <b>10-foot release details (Apple TV / Disney+ style, D-pad focus, voiceover and episode picker)</b><br/>
  <img src="assets/screenshots/details.jpg" width="100%" alt="UDX-TV release details screen" />
</p>

---

## 🎮 TV remote controls

| Remote button | Action |
| :--- | :--- |
| `D-Pad (↑ ↓ ← →)` | Navigate UI / seek **±10 s** in the player |
| `OK / Enter` | Select / open / play–pause |
| `Return / Back` | Close modal / exit player / double-back to exit the app |
| `Play / Pause / FF / RW` | Native TV media remote playback |

---

## 🛠 Development & build

### Local browser development (built-in dev-only DoH proxy + HLS proxy)
```bash
npm install
npm run dev
# http://localhost:1420
```
> In the browser, HLS requests are routed through the local Vite proxy because some
> provider CDNs restrict CORS to their own origin. TV builds use native players instead.

### Android TV (32-bit `armeabi-v7a` & 64-bit `arm64-v8a` APKs)
```bash
npm run build:android-assets
cd android-tv && gradle assembleRelease
```

### Samsung Tizen (`.wgt`)
```bash
npm run build:tizen
# tizen package -t wgt -s <certificate_profile> -- dist-tizen
```

### LG webOS (`.ipk` with local DoH service)
```bash
npm run build:webos
ares-package --no-minify dist-webos webos/service -o artifacts/
```

---

## 🗂 Project structure

```
src/
  components/        Preact TV UI (cards, hero, details, player OSD, settings, search)
  hooks/             useTvNavigation / useTvBack (spatial D-pad + LIFO back stack)
  platform/          http, player and audio adapters for Android TV / Tizen / webOS / web
  services/
    api.ts           settings, watch progress, bookmarks and the tandem facade
    providers/       Eneyida, UASerials, UAFLIX, AniTube + dedup/fuzzy/TMDB/crypto
android-tv/          Kotlin WebView + ExoPlayer shell
tizen/               Tizen widget manifest
webos/               webOS app + local Node.js service
```

---

## 🚀 Releases & OTA

Pushing a `v*` tag builds Android TV APKs, a Samsung Tizen `.wgt` and an LG webOS `.ipk`
and publishes them to GitHub Releases. The app checks
`api.github.com/repos/thecapibara/UDX-TV/releases/latest` from
**Settings → Про UDX-TV → Оновлення** and links to the latest release.

---

## 📄 License

**GNU General Public License v3.0 only** (`GPL-3.0-only`). See [`LICENSE`](LICENSE).

UDX-TV is a derivative work of the [UDX](https://github.com/thecapibara/UDX) desktop
client (provider data layer) and the [RDX-TV](https://github.com/thecapibara/RDX-TV)
Smart TV shell. Both are distributed under the same license.

---

## ⚠️ Disclaimer

**UDX-TV** is an unofficial, open-source third-party client for Ukrainian streaming
providers, provided strictly for educational and personal use. It is not affiliated with
or endorsed by any provider. The application does **not** host, store, archive or
distribute copyrighted media — all metadata and video streams are fetched directly from
publicly accessible provider sites.

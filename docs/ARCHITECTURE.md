# Architecture

KFDX is a **monorepo of separate apps**, not a single merged app. Apps keep their
own parsers, data models and release cadence; only the shell and low-level
utilities are shared.

## Dependency rules

```
apps/*            →  packages/tv-shell, packages/tv-core
packages/tv-shell →  packages/tv-core
packages/tv-core  →  (no app imports)
crates/*          →  shared crates only
```

- `packages/*` must never import from `apps/*`.
- Provider parsers stay inside each app (`apps/rdx-tv/src/services/providers`,
  `apps/udx-tv/src/services/providers`, and the Rust parser crates for desktop).
- Shared packages expose stable interfaces; app-specific behaviour is injected
  through props/config, not hard-coded branding.

## TV shell (`packages/tv-shell`)

Shared by `rdx-tv` and `udx-tv`:

- Preact components: cards, hero, details modal, player OSD, search, settings
  shell, swimlanes.
- `hooks/` — spatial D-pad navigation (`useTvNavigation`, `useTvBack`).
- `platform/` — HTTP, video player and audio adapters for Android TV, Tizen,
  webOS and web.
- Packaging helpers: Tizen `config.xml`, webOS `appinfo.json` + Luna service,
  Android asset sync.
- Theme/sound primitives with a configurable storage prefix.

App-specific, kept outside the shell:

- provider implementations and `api.ts` wiring;
- branding (name, icons, bundle ids, default settings);
- localStorage prefix (`rdx_` / `udx_`);
- version constant and About/update metadata.

## TV core (`packages/tv-core`)

Provider-agnostic utilities shared by the TV apps:

- `http` — platform HTTP with Anubis proof-of-work solving;
- `playerjs` — `Playerjs({ file, subtitle })` parser;
- `dedup`, `fuzzy`, `tmdb` — cross-provider dedup, typo fallback, TMDB;
- `crypto` — UASerials AES-256-CBC/PBKDF2 and TortugaCore decoding.

Parsers themselves stay in the apps because their HTML/JSON structures differ.

## Desktop apps (`apps/rdx-desktop`, `apps/udx-desktop`)

- Tauri v2 shell + React 19 UI.
- Shared frontend utilities live in `packages/desktop-core` (WebGL shaders, LUT engine, episode tracker, random picker, player formatting, ukrainization).
- Shared Rust services live in `crates/` (`kfdx-security`, `kfdx-anubis`, `kfdx-crypto`, `kfdx-discord-rpc`, `kfdx-tauri-core`); provider parsers remain per app.
- Smart TV Cloudflare Worker relay is shared in `packages/tv-relay/cloudflare-worker.js`.

## Versioning and releases

Independent per app (see [VERSIONING.md](VERSIONING.md)). Tags are prefixed by
app; CI builds only the app affected by a path change once path filters are in
place.

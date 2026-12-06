# KFDX — KinoForge Digital Experience

<p align="center">
  <img src="assets/banner.jpg" width="100%" alt="KFDX — KinoForge Digital Experience" />
</p>

Unified monorepo for the **KinoForge** family of Ukrainian streaming clients:
**RDX**, **RDX-TV**, **UDX** and **UDX-TV**.

The name continues the original **RDX = Rezka Desktop Xperience**; now that the
family spans both Desktop and Smart TV, “Desktop” becomes **Digital**.

## Apps

| App | Platform | Providers | Version | Release |
| :--- | :--- | :--- | :--- | :--- |
| **RDX** | Desktop (Tauri) | HDRezka | `1.5.2` | [rdx-v1.5.2](https://github.com/thecapibara/KFDX/releases/tag/rdx-v1.5.2) |
| **RDX-TV** | Android TV · Tizen · webOS | HDRezka | `2.0.3` | [rdx-tv-v2.0.3](https://github.com/thecapibara/KFDX/releases/tag/rdx-tv-v2.0.3) |
| **UDX** | Desktop (Tauri) | Eneyida · UASerials · UAFLIX · AniTube | `1.3.0` | [udx-v1.3.0](https://github.com/thecapibara/KFDX/releases/tag/udx-v1.3.0) |
| **UDX-TV** | Android TV · Tizen · webOS | Eneyida · UASerials · UAFLIX · AniTube | `0.1.0` | [udx-tv-v0.1.0](https://github.com/thecapibara/KFDX/releases/tag/udx-tv-v0.1.0) |

All downloads are published on [Releases](https://github.com/thecapibara/KFDX/releases).

## Layout

```text
KFDX/
  apps/
    rdx-desktop/     # Tauri + React desktop client (HDRezka)
    rdx-tv/          # Preact Smart TV client (HDRezka)
    udx-desktop/     # Tauri + React desktop client (4 Ukrainian providers)
    udx-tv/          # Preact Smart TV client (4 Ukrainian providers)
  packages/
    tv-shell/        # shared Preact UI, hooks, platform adapters, theme/sound
    tv-core/         # shared TV types, HTTP, Anubis PoW, playerjs, dedup, fuzzy, tmdb, crypto
  crates/            # Cargo workspace: kfdx-security, kfdx-anubis, kfdx-crypto
  .github/           # path-filtered CI + reusable TV/Desktop release pipelines
  docs/              # architecture, CI, versioning, migration history
```

Provider parsers remain per app because their HTML/JSON structures differ.

## Development

```bash
npm ci
npm run typecheck
npm run test
npm run build
cargo test --workspace --lib
```

## Versioning & OTA

- Versions are **independent per app** using [Changesets](https://github.com/changesets/changesets) (`npm run changeset`) and app-prefixed tags (`rdx-v*`, `rdx-tv-v*`, `udx-v*`, `udx-tv-v*`).
- Desktop Tauri auto-updates read per-app manifests from the `updater` branch (`rdx-latest.json`, `udx-latest.json`); in-app update checks filter [KFDX Releases](https://github.com/thecapibara/KFDX/releases) by each app's tag prefix.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — monorepo boundaries and shared packages
- [docs/CI.md](docs/CI.md) — path-filtered CI and reusable release pipelines
- [docs/VERSIONING.md](docs/VERSIONING.md) — independent versioning and tag scheme
- [docs/MIGRATION.md](docs/MIGRATION.md) — completed migration log

## License

**GNU General Public License v3.0 only** (`GPL-3.0-only`). See [LICENSE](LICENSE).

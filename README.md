# KFDX — KinoForge Digital Experience

Unified monorepo for the **KinoForge** family of Ukrainian streaming clients:
RDX, RDX-TV, UDX and UDX-TV.

> **Status: Phase 4 — UDX-TV imported & wired to shared shell.**
> Both TV apps (`RDX-TV` `2.0.3` in `apps/rdx-tv` and `UDX-TV` `0.1.0` in `apps/udx-tv`)
> now live in KFDX and consume `@kfdx/tv-core` and `@kfdx/tv-shell`.
> Next up: Phase 5 (desktop pair `RDX` + `UDX`).
> The desktop apps remain in their original repositories; nothing is archived and
> every app keeps its current version and release tags.

The name continues the original **RDX = Rezka Desktop Xperience**; now that the
family also covers TVs, “Desktop” becomes **Digital**.

## Apps

| App | Platform | Providers | Version | Source | Migration |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **RDX** | Desktop (Tauri) | HDRezka | `1.5.2` | [thecapibara/RDX](https://github.com/thecapibara/RDX) | planned (Phase 5) |
| **RDX-TV** | Android TV · Tizen · webOS | HDRezka | `2.0.3` | [thecapibara/RDX-TV](https://github.com/thecapibara/RDX-TV) | imported (Phase 2) |
| **UDX** | Desktop (Tauri) | Eneyida · UASerials · UAFLIX · AniTube | `1.3.0` | [thecapibara/UDX](https://github.com/thecapibara/UDX) | planned (Phase 5) |
| **UDX-TV** | Android TV · Tizen · webOS | Eneyida · UASerials · UAFLIX · AniTube | `0.1.0` | [thecapibara/UDX-TV](https://github.com/thecapibara/UDX-TV) | imported (Phase 4) |

## Target layout

```
KFDX/
  apps/
    rdx-desktop/     # Tauri + Rust parsers
    rdx-tv/          # Preact TV shell + HDRezka scraper
    udx-desktop/     # Tauri + Rust parsers
    udx-tv/          # Preact TV shell + 4 Ukrainian providers
  packages/
    tv-shell/        # shared Preact UI, hooks, platform adapters, packaging
    tv-core/         # http/anubis, playerjs, dedup, fuzzy, tmdb, crypto
  crates/            # Cargo workspace: shared Rust crates + per-app parsers
  .github/           # reusable CI, templates, dependabot
  docs/              # architecture, migration, versioning, CI
```

The apps stay separate. Only the shell and utilities are shared; provider
parsers remain per app (and per language), because their structures differ.

## Versioning

Versions are **independent per app** — a monorepo does not force one version on
everything. Tags are prefixed:

```
rdx-v1.5.2          rdx-tv-v2.0.3
udx-v1.3.0          udx-tv-v0.1.0
```

See [docs/VERSIONING.md](docs/VERSIONING.md).

## Migration

The move is phased and non-destructive. The old repositories remain live and
become read-only mirrors only after their app is fully imported here.

- [docs/MIGRATION.md](docs/MIGRATION.md) — phases and checklist
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — target structure and boundaries
- [docs/CI.md](docs/CI.md) — reusable build/release pipeline

## License

**GNU General Public License v3.0 only** (`GPL-3.0-only`). See [LICENSE](LICENSE).

KFDX is the umbrella for the RDX/RDX-TV and UDX/UDX-TV projects, all distributed
under the same license.

# Migration plan

Principles:

- **Non-destructive.** The old repositories stay live and are not archived.
- **Versions stay.** Each app keeps its current version and gets prefixed tags.
- **One app at a time.** No big-bang import; the release pipeline must stay green.
- **Cutover only after parity.** The old repo becomes a read-only mirror only when
  the imported app builds and releases from KFDX.

## Phases

### Phase 0 — decisions
- [x] Canonical repo: KFDX.
- [x] Old repos: stay live; become mirrors after cutover (no archiving).
- [x] Independent app versions, prefixed tags.
- [x] License: GPL-3.0-only.

### Phase 1 — monorepo skeleton (current)
- [x] `README.md` with app table and links to the old repos.
- [x] npm workspaces + `apps/` and `packages/` layout.
- [x] `packages/tv-shell`, `packages/tv-core` placeholders.
- [x] `LICENSE`, docs (architecture, migration, versioning, CI).
- [x] Workspace CI (`ci.yml`), reusable TV build workflow, Dependabot, templates.

### Phase 2 — import RDX-TV
- [x] Import `thecapibara/RDX-TV` into `apps/rdx-tv` with history.
- [x] Preserve version `2.0.3`.
- [x] Verify Android TV APK, Tizen WGT and webOS IPK builds from KFDX.
- [ ] Tag `rdx-tv-v2.0.3` and publish release (deferred until migration completes).
- [x] Old `RDX-TV` repo left untouched (no banner, no edits — per request).

### Phase 3 — extract the shared TV shell (done)
- [x] Move shared UI/hooks/platform into `packages/tv-shell`.
- [x] Move shared TV types, Anubis PoW solver and TMDB helpers into `packages/tv-core`.
- [x] `rdx-tv` consumes `@kfdx/tv-core` and `@kfdx/tv-shell` via npm workspaces; builds still green.

### Phase 4 — import UDX-TV (done)
- [x] Import `thecapibara/UDX-TV` into `apps/udx-tv` with history.
- [x] Preserve version `0.1.0`.
- [x] Replace the duplicated shell with `@kfdx/tv-shell` + `@kfdx/tv-core`.
- [x] Wire `.github/workflows/udx-tv.yml` to `tv-build.yml`.
- [ ] Tag `udx-tv-v0.1.0` and publish release (deferred until migration completes).
- [x] Old `UDX-TV` repo left untouched (no banner, no edits).

### Phase 5 — import desktop apps (done)
- [x] Import `thecapibara/RDX` into `apps/rdx-desktop` (version `1.5.2`).
- [x] Import `thecapibara/UDX` into `apps/udx-desktop` (version `1.3.0`).
- [x] Create the Cargo workspace and shared crates (`kfdx-security`, `kfdx-anubis`, `kfdx-crypto`); keep parsers per app.
- [x] Wire reusable `desktop-build.yml` + `rdx-desktop.yml` / `udx-desktop.yml`.
- [ ] Add prefixed tags `rdx-v1.5.2`, `udx-v1.3.0` (deferred until signing secrets are configured).

### Phase 6 — finalize (done)
- [x] Path-filtered CI matrix for Node & Rust workspaces (`ci.yml`).
- [x] Changesets configured for independent versioning (`.changeset/`).
- [ ] Cut initial prefixed release tags (`rdx-tv-v2.0.3`, `udx-tv-v0.1.0`, `rdx-v1.5.2`, `udx-v1.3.0`) after adding `UDX_TV_KEYSTORE_*` and `*_TAURI_SIGNING_PRIVATE_KEY` secrets.
- [ ] Decide later whether old repos become read-only mirrors (currently untouched).
- [x] Update root README and migration/CI/versioning docs.

## Importing with history

```bash
# from the KFDX repo
git subtree add --prefix=apps/rdx-tv https://github.com/thecapibara/RDX-TV.git main
# or, for a filtered import:
git filter-repo --to-subdirectory-filter apps/rdx-tv
```

Tags from the old repo are mirrored with an app prefix, e.g. `v2.0.3` →
`rdx-tv-v2.0.3`.

## Rollback

Until an app is cut over, the old repository remains the source of truth. If the
KFDX import fails, delete `apps/<app>` and keep releasing from the old repo.

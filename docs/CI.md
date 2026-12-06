# CI

KFDX uses three main workflows:

- `ci.yml` — path-filtered Node & Rust workspace checks on push/PR to `main` and manual dispatch.
- `tv-build.yml` — **reusable** TV build/release pipeline (`workflow_call`), used by `rdx-tv.yml` and `udx-tv.yml`.
- `desktop-build.yml` — **reusable** Tauri desktop build/release pipeline (`workflow_call`), used by `rdx-desktop.yml` and `udx-desktop.yml`.

## `ci.yml`

Uses `dorny/paths-filter@v3` on `main` pushes and PRs (or runs everything on `workflow_dispatch`):

- `workspace-node`: `npm ci`, `npm run typecheck --if-present`, `npm run test --if-present`, `npm run build --if-present` (Node 22).
- `workspace-rust`: `cargo test --workspace --lib` on `ubuntu-24.04` with WebKitGTK/GStreamer/ALSA deps.

## `tv-build.yml` (reusable)

Builds one TV app from `apps/<app_dir>` and publishes a release on a matching tag.
Caller example (after RDX-TV is imported):

```yaml
name: RDX-TV release
on:
  push:
    tags: ['rdx-tv-v*']
  workflow_dispatch:

jobs:
  build:
    uses: ./.github/workflows/tv-build.yml
    with:
      app_dir: rdx-tv
      app_name: RDX-TV
      apk_prefix: RDX-TV
      tizen_name: RDX-TV
      tag_prefix: rdx-tv-v
    secrets: inherit
```

Inputs:

| Input | Purpose |
| :--- | :--- |
| `app_dir` | directory under `apps/` |
| `app_name` | display/artifact name |
| `apk_prefix` | APK filename prefix |
| `tizen_name` | Tizen archive prefix |
| `tag_prefix` | e.g. `rdx-tv-v` — release runs only for matching tags |

Secrets (optional, stable Android signing):

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

If the keystore secret is absent, the workflow generates a throwaway key and OTA
across builds will not work. Production releases must set the secrets.

## Path filters (Phase 6)

Once all apps are imported, the CI matrix will build only what changed:

```yaml
on:
  push:
    paths: ['apps/rdx-tv/**', 'packages/tv-shell/**']
```

`packages/*` changes rebuild every app that depends on them.

## Release flow

1. Bump the app version (see [VERSIONING.md](VERSIONING.md)).
2. Push to `main`.
3. Tag `<app>-v<version>`.
4. CI builds Android TV APK, Tizen WGT and webOS IPK, then publishes the release.

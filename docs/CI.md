# CI

KFDX uses two workflows:

- `ci.yml` — workspace checks on every push/PR to `main`.
- `tv-build.yml` — **reusable** TV build/release pipeline (`workflow_call`).

## `ci.yml`

Runs on `main` pushes, PRs and manual dispatch:

1. `npm ci`
2. `npm run typecheck --if-present`
3. `npm run build --if-present`

Until apps are imported, these steps are no-ops and the workflow stays green.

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

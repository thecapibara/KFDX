# Versioning

KFDX uses **independent versioning per app**. There is no single version for the
whole monorepo, and importing an app never changes its version.

## Current versions

| App | Version | Tag |
| :--- | :--- | :--- |
| RDX | `1.5.6` | `rdx-v1.5.6` |
| RDX-TV | `2.0.7` | `rdx-tv-v2.0.7` |
| RDX (Android) | `0.1.0` | `rdx-mobile-v0.1.0` |
| UDX | `1.3.4` | `udx-v1.3.4` |
| UDX-TV | `0.1.4` | `udx-tv-v0.1.4` |
| UDX (Android) | `0.1.4` | `udx-mobile-v0.1.4` |

## Tag scheme

```
<app>-v<semver>
```

Examples: `rdx-tv-v2.0.3`, `udx-tv-v0.1.0`.

- Old tags in the original repos are not rewritten.
- When an app is imported, its historical tags are mirrored with the app prefix.
- A release tag only builds/releases the matching app.

## Bumping a version

A version bump must update all app-specific places:

- `package.json`
- `android-tv/app/build.gradle.kts` (`versionCode`, `versionName`)
- `tizen/config.xml`
- `webos/appinfo.json`
- the in-app version constant (`SettingsModal` / `MirrorModal`)

A helper script will live in `scripts/bump-version.mjs` (Phase 2). Until then,
bump manually and keep the values in sync.

## Changesets

KFDX uses [Changesets](https://github.com/changesets/changesets) (`.changeset/config.json`)
with independent packages:

- each app is a private package with its own version (`npm run changeset`);
- shared packages (`@kfdx/tv-shell`, `@kfdx/tv-core`) are versioned independently;
- `npx changeset version` bumps only the affected packages;
- release tags are created per app (`rdx-v*`, `rdx-tv-v*`, `udx-v*`, `udx-tv-v*`).

## Release flow

1. Bump the app version.
2. Commit and push to `main`.
3. Tag `<app>-v<version>`.
4. CI builds and publishes the release for that app only.

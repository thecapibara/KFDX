# Contributing

KFDX is a monorepo of four apps plus shared packages. Please keep changes scoped.

## Before you start

- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the dependency rules.
- Read [docs/VERSIONING.md](docs/VERSIONING.md) before touching versions.
- Read [docs/MIGRATION.md](docs/MIGRATION.md) to see which app is being imported.

## Rules

- Provider parsers stay inside their app; do not move them into shared packages.
- `packages/*` must not import from `apps/*`.
- Do not change an app version unless the PR is a release bump.
- Never commit signing keys (`*.jks`, `*.keystore`, `credentials.txt`), tokens or
  local `rdx_settings` dumps.
- Keep the existing commit style: `fix(scope): ...`, `feat(scope): ...`,
  `docs: ...`, `ci: ...`.

## Checks

```bash
npm ci
npm run typecheck --if-present
npm run build --if-present
```

Per-app builds are documented in each app's README once imported.

## Security

Report vulnerabilities privately via GitHub Security Advisories — see
[SECURITY.md](SECURITY.md).

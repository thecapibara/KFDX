# Changesets

KFDX uses [Changesets](https://github.com/changesets/changesets) for **independent versioning** per app and shared package.

- Create a changeset: `npm run changeset`
- Apply pending version bumps: `npx changeset version`
- Cut the app-prefixed release tag (e.g. `rdx-tv-v2.0.4`, `rdx-v1.5.3`) and push it to trigger the corresponding release workflow.

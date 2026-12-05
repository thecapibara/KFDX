# @kfdx/tv-shell

Shared Smart TV shell for `rdx-tv` and `udx-tv`.

**Status: placeholder (Phase 1).** The code is extracted in Phase 3, after RDX-TV
is imported.

Will contain:

- Preact components (cards, hero, details, player OSD, search, settings shell);
- `useTvNavigation` / `useTvBack` spatial navigation hooks;
- platform adapters (HTTP, player, audio) for Android TV, Tizen, webOS and web;
- packaging helpers (Tizen config, webOS appinfo + Luna service, Android assets);
- theme/sound primitives with a configurable storage prefix.

App-specific provider parsers and branding stay in the apps.

# Apps

Each application is imported here in its own phase (see
[../docs/MIGRATION.md](../docs/MIGRATION.md)). Apps keep their own provider
parsers, data models and versions.

Planned directories:

```
apps/rdx-desktop/   # RDX — Tauri desktop client (HDRezka), v1.5.6
apps/rdx-mobile/    # RDX — Android phones & tablets (HDRezka + mirrors), v0.1.0
apps/rdx-tv/        # RDX-TV — Android TV / Tizen / webOS (HDRezka), v2.0.7
apps/udx-desktop/   # UDX — Tauri desktop client (4 Ukrainian providers), v1.3.4
apps/udx-tv/        # UDX-TV — Android TV / Tizen / webOS (4 providers), v0.1.4
apps/udx-mobile/    # UDX — Android phones & tablets (touch-first + offline), v0.1.4
```

Until an app is imported, its original repository remains the source of truth.

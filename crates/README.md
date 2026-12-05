# Rust crates

**Status: placeholder (Phase 1).** The Cargo workspace is created in Phase 5,
together with the desktop apps.

Planned layout:

```
crates/
  http/        # shared HTTP client
  playerjs/    # PlayerJS parser
  dedup/       # cross-provider deduplication
  tmdb/        # TMDB client
  crypto/      # provider crypto helpers
  rdx-parser/  # HDRezka parser (RDX)
  udx-parser/  # 4-provider parser (UDX)
```

The parsers stay separate; only the utilities are shared.

# @kfdx/tv-core

Provider-agnostic utilities shared by the TV apps.

**Status: placeholder (Phase 1).** The code is extracted in Phase 3.

Will contain:

- `http` — platform HTTP with a pure-JS Anubis proof-of-work solver;
- `playerjs` — `Playerjs({ file, subtitle })` parser;
- `dedup` — cross-provider de-duplication, relevance ranking, translator naming;
- `fuzzy` — typo-tolerant search fallback;
- `tmdb` — backdrops and recommendations;
- `crypto` — UASerials AES-256-CBC/PBKDF2 and TortugaCore decoding.

Provider parsers themselves stay in the apps, because their structures differ.

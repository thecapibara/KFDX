# Rust crates

The root Cargo workspace ([Cargo.toml](../Cargo.toml)) manages shared crates under
`crates/` alongside the two Tauri desktop apps (`apps/rdx-desktop/src-tauri` and
`apps/udx-desktop/src-tauri`).

## Active crates

| Crate | Purpose | Consumers |
| :--- | :--- | :--- |
| [`kfdx-security`](kfdx-security) | Local HTTP/remote auth token generation & constant-time check | `rdx`, `udx`, `kfdx-tauri-core` |
| [`kfdx-anubis`](kfdx-anubis) | Pure-Rust Anubis SHA-256 proof-of-work challenge solver | `rdx`, `udx` |
| [`kfdx-crypto`](kfdx-crypto) | UASerials AES-256-CBC/PBKDF2 tag decryption & TortugaCore XOR decoder | `udx` |
| [`kfdx-discord-rpc`](kfdx-discord-rpc) | Non-blocking background worker for Discord Rich Presence IPC | `rdx`, `udx` |
| [`kfdx-tauri-core`](kfdx-tauri-core) | Shared Linux WebKit env init, bounded LRU map, SSRF/redirect guards, MPRIS, audio, Wi-Fi remote, subtitle WebVTT upgrade, battery status | `rdx`, `udx` |

Provider parsers stay inside each app because their HTML/JSON structures differ.

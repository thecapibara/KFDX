# Rust crates

The root Cargo workspace ([Cargo.toml](../Cargo.toml)) manages shared crates under
`crates/` alongside the two Tauri desktop apps (`apps/rdx-desktop/src-tauri` and
`apps/udx-desktop/src-tauri`).

## Active crates

| Crate | Purpose | Consumers |
| :--- | :--- | :--- |
| [`kfdx-security`](kfdx-security) | Local HTTP/remote auth token generation & constant-time check | `rdx`, `udx` |
| [`kfdx-anubis`](kfdx-anubis) | Pure-Rust Anubis SHA-256 proof-of-work challenge solver | `rdx`, `udx` |
| [`kfdx-crypto`](kfdx-crypto) | UASerials AES-256-CBC/PBKDF2 tag decryption & TortugaCore XOR decoder | `udx` |

Provider parsers stay inside each app because their HTML/JSON structures differ.

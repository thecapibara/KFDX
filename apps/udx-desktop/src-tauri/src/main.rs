// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    kfdx_tauri_core::linux_env::apply_webkit_workarounds();
    udx_lib::run();
}

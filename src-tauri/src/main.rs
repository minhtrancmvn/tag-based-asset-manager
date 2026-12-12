// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // A STEP preview runs in a copy of this executable that does only that, then exits; it starts no window.
    if let Some(code) = tag_based_asset_manager_lib::run_helper_if_requested() {
        std::process::exit(code);
    }
    tag_based_asset_manager_lib::run()
}

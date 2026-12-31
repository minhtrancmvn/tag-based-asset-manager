//! Takes the files and folders on the system's clipboard (docs/design/paste-files.md). They then wait under a random ID
//! like dropped or chosen ones, and the page never sees a path. Only file addresses are read, never text or pictures,
//! and only when the user asks to paste. Always a copy, also when the files were cut: nothing is reported back to the
//! program they came from.

use super::copy_files::on_main_thread;
use super::drop_add::choose_files_domain;
use super::*;
use crate::drop_in::DropState;
use tauri::Manager;

#[cfg(target_os = "macos")]
#[path = "paste_files_macos.rs"]
pub(super) mod system;
#[cfg(windows)]
#[path = "paste_files_windows.rs"]
pub(super) mod system;
#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    use super::*;

    pub(super) fn read() -> Result<Vec<PathBuf>, String> {
        Err("Not available on this system".into())
    }
}

/// The ID of the pasted items, or none when there are no files on the clipboard.
fn paste_files_domain(
    state: &BackendState,
    drops: &DropState,
    library_id: &str,
    read: impl FnOnce() -> Result<Vec<PathBuf>, String>,
) -> CommandResult<Option<String>> {
    choose_files_domain(state, drops, library_id, || {
        read().map(Some).map_err(|error| AppError {
            message: "The clipboard could not be read".into(),
            path: None,
            details: Some(error),
        })
    })
}

#[tauri::command]
pub async fn paste_files(
    library_id: String,
    app: tauri::AppHandle,
) -> CommandResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        paste_files_domain(
            &app.state::<BackendState>(),
            &app.state::<DropState>(),
            &library_id,
            || on_main_thread(&app, system::read),
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Paste task failed: {error}")))?
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
#[path = "paste_files_tests.rs"]
mod paste_files_tests;

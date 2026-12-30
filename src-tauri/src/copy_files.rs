//! Puts files and folders of a library on the system's clipboard (docs/design/copy-files.md), to paste them in Finder,
//! File Explorer or another program. The page sends row IDs only. Always a copy, never a cut: a move would leave the
//! tags behind.

use super::drag_out::outgoing_paths;
use super::*;
use std::sync::mpsc;

#[cfg(target_os = "macos")]
#[path = "copy_files_macos.rs"]
mod system;
#[cfg(windows)]
#[path = "copy_files_windows.rs"]
mod system;
#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    use super::*;

    pub(super) fn put(_: &[PathBuf]) -> Result<(), String> {
        Err("Not available on this system".into())
    }
}

/// `put` is called only once every item passed, so a refused copy leaves the clipboard as it was.
fn copy_files_domain(
    state: &BackendState,
    library_id: &str,
    asset_ids: &[String],
    put: impl FnOnce(Vec<PathBuf>) -> Result<(), String>,
) -> CommandResult<()> {
    let paths = outgoing_paths(state, library_id, asset_ids)?;
    put(paths).map_err(|error| AppError {
        message: "The items could not be copied".into(),
        path: None,
        details: Some(error),
    })
}

#[tauri::command]
pub async fn copy_files(
    app: tauri::AppHandle,
    library_id: String,
    asset_ids: Vec<String>,
    state: State<'_, BackendState>,
) -> CommandResult<()> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        copy_files_domain(&state, &library_id, &asset_ids, |paths| {
            let (done, wait) = mpsc::channel();
            // Windows wants a thread that stays and handles messages for its clipboard.
            app.run_on_main_thread(move || {
                let _ = done.send(system::put(&paths));
            })
            .map_err(|error| error.to_string())?;
            wait.recv().map_err(|error| error.to_string())?
        })
    })
    .await
    .map_err(|error| AppError::from(format!("Copy task failed: {error}")))?
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
#[path = "copy_files_tests.rs"]
mod copy_files_tests;

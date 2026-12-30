//! Drags files and folders of a library out of the window into other programs (docs/design/drag-out.md).
//! The page sends row IDs only. The system copies or opens the files; nothing here moves or writes one.

use super::milestone5::{existing_asset_path, scanned_row};
use super::*;
use crate::drop_in::DropState;

#[cfg(target_os = "macos")]
#[path = "drag_out_macos.rs"]
mod system;
#[cfg(windows)]
#[path = "drag_out_windows.rs"]
mod system;
#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    use super::*;

    pub(super) fn drag(_: &tauri::WebviewWindow, _: Vec<PathBuf>) -> Result<bool, String> {
        Err("Not available on this system".into())
    }
}

/// Whether files can be dragged between the app and other programs. Off on Windows until a real drag worked there.
/// The page doesn't offer it then either: `systemDrags` in `src/systemDrag.ts`. Turn on both together.
pub(crate) const SYSTEM_DRAGS: bool = !cfg!(windows);

#[cfg(windows)]
pub(super) use system::Ole;

/// Every chosen item as it is on disk now, or the first problem: a drag or a copy never leaves one out silently.
pub(super) fn outgoing_paths(
    state: &BackendState,
    library_id: &str,
    asset_ids: &[String],
) -> CommandResult<Vec<PathBuf>> {
    if asset_ids.is_empty() {
        return Err("No items chosen".into());
    }
    let (root, rows) = {
        let inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        let root = approved_edit_root(&inner, library_id)?;
        let mut seen = HashSet::new();
        let rows = asset_ids
            .iter()
            .filter(|id| seen.insert(id.as_str()))
            .map(|id| scanned_row(&inner, &root, library_id, id).cloned())
            .collect::<CommandResult<Vec<_>>>()?;
        (root, rows)
    };
    rows.iter()
        .map(|row| {
            let path = existing_asset_path(&root, row).map_err(|error| AppError {
                path: error.path.or_else(|| Some(row.relative_path.clone())),
                ..error
            })?;
            if path.to_str().is_none() {
                return Err(AppError::at_path("Asset path is not Unicode", &path));
            }
            Ok(path)
        })
        .collect()
}

/// The backend lock is free again before the drag, which lasts as long as the user holds the button.
fn drag_out_domain(
    state: &BackendState,
    library_id: &str,
    asset_ids: &[String],
    drag: impl FnOnce(Vec<PathBuf>) -> Result<bool, String>,
) -> CommandResult<bool> {
    let paths = outgoing_paths(state, library_id, asset_ids)?;
    drag(paths).map_err(|error| AppError {
        message: "The items could not be dragged out of the window".into(),
        path: None,
        details: Some(error),
    })
}

/// Hands the drag under way to the system and returns when it has ended: whether another program took the items.
#[tauri::command]
pub async fn drag_out(
    window: tauri::WebviewWindow,
    library_id: String,
    asset_ids: Vec<String>,
    state: State<'_, BackendState>,
    drops: State<'_, DropState>,
) -> CommandResult<bool> {
    if !SYSTEM_DRAGS {
        return Err("Files can't be dragged out of the app on Windows yet".into());
    }
    let _own_drag = drops.ignore_own_drag();
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        drag_out_domain(&state, &library_id, &asset_ids, |paths| {
            system::drag(&window, paths)
        })
    })
    .await
    .map_err(|error| AppError::from(format!("Drag task failed: {error}")))?
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
#[path = "drag_out_tests.rs"]
pub(super) mod drag_out_tests;

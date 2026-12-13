use super::{
    approved_edit_root, reject_reparse_or_symlink, validate_inside_root, AppError, BackendState,
    BulkTagTarget, CommandResult,
};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

const TEXT_PREVIEW_LIMIT: usize = 64 * 1024;
const IMAGE_PREVIEW_LIMIT: u64 = 8 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrashResult {
    pub completed_ids: Vec<String>,
    pub error: Option<AppError>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResult {
    pub kind: String,
    pub content: Option<String>,
    pub mime_type: Option<String>,
    pub truncated: bool,
    pub message: Option<String>,
}

struct PlannedTarget {
    asset_id: String,
    relative: String,
    path: PathBuf,
    kind: String,
    size_bytes: Option<u64>,
    modified_at: Option<String>,
}

/// Moves snapshot-authorized rows to system Trash. `expected_revision` is accepted because the
/// frontend reuses `BulkTagTarget`, but is deliberately ignored: Trash does not edit metadata.
/// Freshness binds each selected row to its scanned path, kind, size and modification time.
pub(super) fn delete_assets_domain(
    state: &BackendState,
    library_id: &str,
    targets: &[BulkTagTarget],
) -> CommandResult<TrashResult> {
    delete_assets_with_dispatcher(state, library_id, targets, move_to_trash)
}

/// macOS: the system call first, Finder only when it fails. Finder (the trash crate's default)
/// can't trash an online-only iCloud item without downloading it: it shows a "needs to be
/// downloaded" alert and blocks until dismissed. `trashItemAtURL` moves such an item into
/// iCloud's own trash without downloading. OneDrive online-only items are the reverse: the
/// direct call fails ("the volume doesn't have a trash") while Finder hands them to OneDrive's
/// online recycle bin. Measured on macOS 27 (2026-12-10).
///
/// An online-only item that is not under `~/Library/CloudStorage` (iCloud Drive, or Desktop and
/// Documents with iCloud on) never goes to Finder: if the direct call fails there, Finder would
/// show the same blocking download alert, so the direct error is reported instead.
#[cfg(target_os = "macos")]
fn move_to_trash(path: &Path) -> Result<(), String> {
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    trash_with_fallback(
        path,
        |item| finder_fallback_allowed(item, is_online_only(item)),
        |item| {
            let mut direct = trash::TrashContext::default();
            direct.set_delete_method(DeleteMethod::NsFileManager);
            direct.delete(item).map_err(|error| error.to_string())
        },
        |item| trash::delete(item).map_err(|error| error.to_string()),
    )
}

#[cfg(not(target_os = "macos"))]
fn move_to_trash(path: &Path) -> Result<(), String> {
    trash::delete(path).map_err(|error| error.to_string())
}

/// `SF_DATALESS`: macOS sets it on an item whose data is only in the cloud.
#[cfg(any(target_os = "macos", test))]
const SF_DATALESS: u32 = 0x4000_0000;

#[cfg(any(target_os = "macos", test))]
fn flags_mark_online_only(flags: u32) -> bool {
    flags & SF_DATALESS != 0
}

#[cfg(target_os = "macos")]
fn is_online_only(path: &Path) -> bool {
    use std::os::macos::fs::MetadataExt;
    fs::symlink_metadata(path).is_ok_and(|metadata| flags_mark_online_only(metadata.st_flags()))
}

/// Whether Finder may be asked after the direct call fails. Online-only OneDrive, Dropbox and
/// Google Drive items live under `~/Library/CloudStorage`, where Finder reaches the provider's
/// own recycle bin and the direct call fails. Anywhere else an online-only item is iCloud's:
/// Finder can only fail on it, with a modal alert that blocks the Delete dialog.
#[cfg(any(target_os = "macos", test))]
fn finder_fallback_allowed(path: &Path, online_only: bool) -> bool {
    !online_only || path.to_string_lossy().contains("/Library/CloudStorage/")
}

/// Tries `direct`, then `fallback` only while the item is still in place and `ask_finder` (read
/// before the direct call, so a failed attempt can't change the answer) allows it. A direct call
/// that moved the item but reported an error never sends a second request for a path that is gone.
#[cfg(any(target_os = "macos", test))]
fn trash_with_fallback(
    path: &Path,
    ask_finder: impl FnOnce(&Path) -> bool,
    direct: impl FnOnce(&Path) -> Result<(), String>,
    fallback: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let ask_finder = ask_finder(path);
    let direct_error = match direct(path) {
        Ok(()) => return Ok(()),
        Err(error) => error,
    };
    if fs::symlink_metadata(path).is_err() {
        return Err(direct_error);
    }
    if !ask_finder {
        return Err(format!(
            "{direct_error}; Finder was not asked because it can't move an online-only iCloud item without a download dialog"
        ));
    }
    fallback(path).map_err(|fallback_error| {
        format!("{direct_error}; Finder could not move it either: {fallback_error}")
    })
}

fn delete_assets_with_dispatcher(
    state: &BackendState,
    library_id: &str,
    targets: &[BulkTagTarget],
    mut dispatch: impl FnMut(&Path) -> Result<(), String>,
) -> CommandResult<TrashResult> {
    if targets.is_empty() {
        return Err(AppError::from("Select at least one asset to move to Trash"));
    }
    let mut seen = HashSet::new();
    if targets
        .iter()
        .any(|target| !seen.insert(target.asset_id.as_str()))
    {
        return Err(AppError::from("Duplicate trash target asset ID"));
    }

    let mut inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    let root = approved_edit_root(&inner, library_id)?;
    let snapshot = inner
        .scan_snapshots
        .get(library_id)
        .filter(|snapshot| snapshot.root == root)
        .ok_or_else(|| AppError::from("Scan library before moving assets to Trash"))?;
    let mut planned = Vec::with_capacity(targets.len());
    for target in targets {
        let asset = snapshot.assets.get(&target.asset_id).ok_or_else(|| {
            AppError::from("Asset was absent during scan; rescan before deleting")
        })?;
        if asset.status == "missing" {
            return Err(AppError::from(
                "Missing metadata references cannot be moved to Trash",
            ));
        }
        // Trash changes filesystem location only; metadata revision is not a deletion precondition.
        // The snapshot ID authorizes path identity, while fresh path checks below authorize location.
        let relative = asset.relative_path.as_str();
        if relative == "." {
            return Err(AppError::at_path(
                "The library root cannot be moved to Trash",
                &root,
            ));
        }
        let relative_path = Path::new(relative);
        if relative_path.is_absolute()
            || relative_path
                .components()
                .any(|component| !matches!(component, Component::Normal(_)))
        {
            return Err(AppError::from("Invalid asset ID path"));
        }
        let path = root.join(relative_path);
        validate_fresh_target(&root, &path)?;
        let current = fs::symlink_metadata(&path)
            .map_err(|error| AppError::at_path(format!("Asset is unavailable: {error}"), &path))?;
        let current_modified = current.modified().ok().and_then(super::system_time_string);
        let expected_kind = if current.is_dir() { "folder" } else { "file" };
        if asset.kind != expected_kind
            || asset.size_bytes != current.is_file().then_some(current.len())
            || asset.modified_at != current_modified
        {
            return Err(AppError::at_path(
                "Asset changed since scan; rescan before deleting",
                &path,
            ));
        }
        planned.push(PlannedTarget {
            asset_id: target.asset_id.clone(),
            relative: relative.to_string(),
            path,
            kind: asset.kind.clone(),
            size_bytes: asset.size_bytes,
            modified_at: asset.modified_at.clone(),
        });
    }
    for target in &planned {
        let prefix = format!("{}/", target.relative);
        if planned
            .iter()
            .any(|other| target.relative != other.relative && other.relative.starts_with(&prefix))
        {
            return Err(AppError::from(
                "Select either a folder or its contents, not both",
            ));
        }
    }

    let completed_relatives: std::collections::HashMap<_, _> = planned
        .iter()
        .map(|target| (target.asset_id.clone(), target.relative.clone()))
        .collect();
    let mut completed_ids = Vec::new();
    for target in planned {
        if let Err(error) = validate_planned_target_freshness(&root, &target) {
            invalidate_completed_snapshot_targets(
                &mut inner,
                library_id,
                &completed_ids,
                &completed_relatives,
            );
            return Ok(TrashResult {
                completed_ids,
                error: Some(error),
            });
        }
        if let Err(details) = dispatch(&target.path) {
            invalidate_completed_snapshot_targets(
                &mut inner,
                library_id,
                &completed_ids,
                &completed_relatives,
            );
            return Ok(TrashResult {
                completed_ids,
                error: Some(AppError {
                    message: "Could not move asset to Trash; later targets were not processed"
                        .into(),
                    path: target.path.to_str().map(str::to_string),
                    details: Some(details),
                }),
            });
        }
        completed_ids.push(target.asset_id);
    }
    invalidate_completed_snapshot_targets(
        &mut inner,
        library_id,
        &completed_ids,
        &completed_relatives,
    );
    Ok(TrashResult {
        completed_ids,
        error: None,
    })
}

fn validate_planned_target_freshness(root: &Path, target: &PlannedTarget) -> CommandResult<()> {
    validate_fresh_target(root, &target.path)?;
    let metadata = fs::symlink_metadata(&target.path).map_err(|error| {
        AppError::at_path(format!("Asset is unavailable: {error}"), &target.path)
    })?;
    let current_modified = metadata.modified().ok().and_then(super::system_time_string);
    let current_kind = if metadata.is_dir() { "folder" } else { "file" };
    if target.kind != current_kind
        || target.size_bytes != metadata.is_file().then_some(metadata.len())
        || target.modified_at != current_modified
    {
        return Err(AppError::at_path(
            "Asset changed since scan; rescan before deleting",
            &target.path,
        ));
    }
    Ok(())
}

fn invalidate_completed_snapshot_targets(
    inner: &mut super::Inner,
    library_id: &str,
    completed_ids: &[String],
    completed_relatives: &std::collections::HashMap<String, String>,
) {
    // Every caller reaches here after Trash dispatch began, so pending tag-rename previews are
    // invalidated conservatively, even when a failed run completed nothing.
    inner.rename.note_mutation();
    let Some(snapshot) = inner.scan_snapshots.get_mut(library_id) else {
        return;
    };
    for id in completed_ids {
        let Some(relative) = completed_relatives.get(id) else {
            continue;
        };
        let prefix = format!("{relative}/");
        let removed: Vec<_> = snapshot
            .assets
            .iter()
            .filter(|(_, asset)| {
                asset.relative_path == *relative || asset.relative_path.starts_with(&prefix)
            })
            .map(|(asset_id, _)| asset_id.clone())
            .collect();
        for asset_id in removed {
            snapshot.assets.remove(&asset_id);
            snapshot.editable_ids.remove(&asset_id);
        }
    }
}

fn validate_fresh_target(root: &Path, path: &Path) -> CommandResult<()> {
    validate_inside_root(root, path).map_err(|error| AppError::at_path(error, path))?;
    let metadata = fs::symlink_metadata(path)
        .map_err(|error| AppError::at_path(format!("Asset is unavailable: {error}"), path))?;
    if reject_reparse_or_symlink(&metadata).is_err() || (!metadata.is_file() && !metadata.is_dir())
    {
        return Err(AppError::at_path(
            "Only regular files and folders can be moved to Trash",
            path,
        ));
    }
    Ok(())
}

pub(super) fn preview_asset_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
) -> CommandResult<PreviewResult> {
    let inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    let root = approved_edit_root(&inner, library_id)?;
    let snapshot = inner
        .scan_snapshots
        .get(library_id)
        .filter(|snapshot| snapshot.root == root)
        .ok_or_else(|| AppError::from("Scan library before previewing assets"))?;
    let asset = snapshot
        .assets
        .get(asset_id)
        .ok_or_else(|| AppError::from("Asset was absent during scan; rescan before previewing"))?;
    if asset.metadata_state == "blocked" {
        return Err(AppError::from(
            "Asset metadata is blocked; rescan before previewing",
        ));
    }
    if asset.kind != "file" || asset.status == "missing" {
        return Ok(unsupported(
            "Folders and missing assets cannot be previewed",
        ));
    }
    let relative = Path::new(&asset.relative_path);
    if relative.is_absolute()
        || relative
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(AppError::from("Invalid asset ID path"));
    }
    let path = root.join(relative);
    validate_fresh_target(&root, &path)?;
    let metadata = fs::symlink_metadata(&path)
        .map_err(|error| AppError::at_path(format!("Asset is unavailable: {error}"), &path))?;
    if !metadata.is_file() {
        return Ok(unsupported("Only regular files can be previewed"));
    }
    let mime = image_mime(&path);
    if let Some(mime_type) = mime {
        if metadata.len() > IMAGE_PREVIEW_LIMIT {
            return Ok(unsupported("Image exceeds 8 MiB preview limit"));
        }
        let file = open_checked_file(&root, &path, metadata.len())?;
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        file.take(IMAGE_PREVIEW_LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| AppError::at_path(format!("Could not read image: {error}"), &path))?;
        if bytes.len() as u64 > IMAGE_PREVIEW_LIMIT {
            return Ok(unsupported("Image exceeds 8 MiB preview limit"));
        }
        return Ok(PreviewResult {
            kind: "image".into(),
            content: Some(format!(
                "data:{mime_type};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            )),
            mime_type: Some(mime_type.into()),
            truncated: false,
            message: None,
        });
    }
    if !is_text_candidate(&path) {
        return Ok(unsupported("Preview unavailable for this file type"));
    }
    let file = open_checked_file(&root, &path, metadata.len())?;
    let mut bytes = Vec::with_capacity(TEXT_PREVIEW_LIMIT + 1);
    file.take((TEXT_PREVIEW_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| {
            AppError::at_path(format!("Could not read text preview: {error}"), &path)
        })?;
    let truncated = bytes.len() > TEXT_PREVIEW_LIMIT;
    if truncated {
        bytes.truncate(TEXT_PREVIEW_LIMIT);
    }
    let text = match std::str::from_utf8(&bytes) {
        Ok(text) => text.to_string(),
        Err(error) if truncated && error.error_len().is_none() => {
            bytes.truncate(error.valid_up_to());
            std::str::from_utf8(&bytes)
                .expect("valid prefix reported by UTF-8 decoder")
                .to_string()
        }
        Err(_) => return Ok(unsupported("Text preview requires valid UTF-8")),
    };
    Ok(PreviewResult {
        kind: "text".into(),
        content: Some(text),
        mime_type: Some("text/plain".into()),
        truncated,
        message: truncated.then(|| "Preview truncated to 64 KiB".into()),
    })
}

/// Shown when a model file no longer matches the scan. Background refresh updates the row, and the preview reloads.
const MODEL_CHANGED: &str = "This file changed after the library was last read. The list updates on its own; the preview reloads then.";

/// Meshes STEP bytes somewhere the app can stop: the helper process in the app, in-process in tests. Returns the
/// encoded mesh.
pub(super) type StepMesher<'a> =
    &'a dyn Fn(&[u8], &dyn Fn() -> bool) -> Result<Vec<u8>, crate::model_mesh::ModelError>;

/// Reads one scanned 3MF, STL, OBJ or STEP asset and returns its mesh (`model_mesh::encode`). The row is resolved
/// under the backend lock; the lock is released before any file is touched, so a large model never stalls other
/// work. The file must still be the regular file the scan saw (same size and modification time), opened once. STEP
/// bytes are meshed by `step`, never in this process.
pub(super) fn preview_model_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    cancelled: &dyn Fn() -> bool,
    step: StepMesher<'_>,
) -> CommandResult<Vec<u8>> {
    use crate::model_mesh::{self, ModelError, ModelFormat};
    let (root, path, format, expected_size, expected_modified) = {
        let inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        let root = approved_edit_root(&inner, library_id)?;
        let snapshot = inner
            .scan_snapshots
            .get(library_id)
            .filter(|snapshot| snapshot.root == root)
            .ok_or_else(|| AppError::from("Scan library before previewing assets"))?;
        let asset = snapshot.assets.get(asset_id).ok_or_else(|| {
            AppError::from("Asset was absent during scan; rescan before previewing")
        })?;
        if asset.metadata_state == "blocked" {
            return Err(AppError::from(
                "Asset metadata is blocked; rescan before previewing",
            ));
        }
        if asset.kind != "file" || asset.status == "missing" {
            return Err(AppError::from(
                "Folders and missing assets cannot be previewed",
            ));
        }
        let relative = Path::new(&asset.relative_path);
        if relative.is_absolute()
            || relative
                .components()
                .any(|component| !matches!(component, Component::Normal(_)))
        {
            return Err(AppError::from("Invalid asset ID path"));
        }
        let format = relative
            .extension()
            .and_then(|extension| extension.to_str())
            .and_then(ModelFormat::from_extension)
            .ok_or_else(|| AppError::from("Preview unavailable for this file type"))?;
        (
            root.clone(),
            root.join(relative),
            format,
            asset.size_bytes,
            asset.modified_at.clone(),
        )
    };
    let unsafe_target = |_| {
        AppError::from("This file can't be previewed: it was moved or replaced, or it is a link.")
    };
    validate_fresh_target(&root, &path).map_err(unsafe_target)?;
    let metadata = fs::symlink_metadata(&path).map_err(|_| AppError::from(MODEL_CHANGED))?;
    if !metadata.is_file() {
        return Err(AppError::from(MODEL_CHANGED));
    }
    let modified = metadata.modified().ok().and_then(super::system_time_string);
    if expected_size != Some(metadata.len()) || expected_modified != modified {
        return Err(AppError::from(MODEL_CHANGED));
    }
    if metadata.len() > model_mesh::MAX_FILE_BYTES {
        return Err(AppError::from(ModelError::FileTooLarge.message()));
    }
    let file = open_checked_file(&root, &path, metadata.len()).map_err(unsafe_target)?;
    if format == ModelFormat::Step {
        let mut source = Vec::with_capacity(metadata.len() as usize);
        file.take(model_mesh::MAX_FILE_BYTES + 1)
            .read_to_end(&mut source)
            .map_err(|_| AppError::from(MODEL_CHANGED))?;
        if source.len() as u64 != metadata.len() {
            return Err(AppError::from(MODEL_CHANGED));
        }
        return step(&source, cancelled).map_err(|error| AppError::from(error.message()));
    }
    let mesh = model_mesh::parse(format, file, &model_mesh::Limits::default(), cancelled)
        .map_err(|error| AppError::from(error.message()))?;
    Ok(model_mesh::encode(&mesh))
}

fn open_checked_file(root: &Path, path: &Path, expected_size: u64) -> CommandResult<fs::File> {
    validate_fresh_target(root, path)?;
    let file = fs::File::open(path).map_err(|error| {
        AppError::at_path(format!("Could not open preview file: {error}"), path)
    })?;
    let handle_metadata = file.metadata().map_err(|error| {
        AppError::at_path(format!("Could not inspect preview file: {error}"), path)
    })?;
    if !handle_metadata.is_file() || handle_metadata.len() != expected_size {
        return Err(AppError::at_path("Asset changed during preview", path));
    }
    validate_fresh_target(root, path)?;
    Ok(file)
}

fn image_mime(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn is_text_candidate(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some(
            "txt"
                | "md"
                | "json"
                | "csv"
                | "log"
                | "xml"
                | "yaml"
                | "yml"
                | "toml"
                | "ini"
                | "cfg"
                | "mtl"
                | "gcode"
        )
    )
}

fn unsupported(message: &str) -> PreviewResult {
    PreviewResult {
        kind: "unsupported".into(),
        content: None,
        mime_type: None,
        truncated: false,
        message: Some(message.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::{record_edit_snapshot, scan_tree, LibrarySummary};
    use std::cell::RefCell;
    use tempfile::tempdir;

    fn tag_test_library() -> (tempfile::TempDir, PathBuf, BackendState) {
        let dir = tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let state = BackendState::load(dir.path().join("settings.json")).unwrap();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "library".into(),
                    name: "library".into(),
                    root_path: root.to_str().unwrap().into(),
                    asset_count: 0,
                    last_scan_at: None,
                });
                Ok(())
            })
            .unwrap();
        (dir, root, state)
    }

    fn targets_for(state: &BackendState, root: &Path, relatives: &[&str]) -> Vec<BulkTagTarget> {
        let scan = scan_tree(root, "library", "ops-scan", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), root, &scan);
        relatives
            .iter()
            .map(|relative| {
                let asset = scan
                    .assets
                    .iter()
                    .find(|asset| asset.relative_path == *relative)
                    .unwrap();
                BulkTagTarget {
                    asset_id: asset.id.clone(),
                    expected_revision: asset.metadata_revision.clone(),
                }
            })
            .collect()
    }

    #[test]
    fn trash_fallback_skips_finder_when_the_direct_call_works() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("item.txt");
        fs::write(&path, "x").unwrap();
        let finder_calls = RefCell::new(0);
        let result = trash_with_fallback(
            &path,
            |_| true,
            |_| Ok(()),
            |_| {
                *finder_calls.borrow_mut() += 1;
                Ok(())
            },
        );
        assert_eq!(result, Ok(()));
        assert_eq!(*finder_calls.borrow(), 0);
    }

    #[test]
    fn trash_fallback_uses_finder_when_the_direct_call_fails_and_the_item_is_still_there() {
        // iCloud online-only items trash directly; OneDrive online-only items fail directly
        // ("the volume doesn't have a trash") and need Finder, which hands them to OneDrive.
        let dir = tempdir().unwrap();
        let path = dir.path().join("item.txt");
        fs::write(&path, "x").unwrap();
        let finder_calls = RefCell::new(Vec::new());
        let result = trash_with_fallback(
            &path,
            |_| true,
            |_| Err("no trash on this volume".into()),
            |item| {
                finder_calls.borrow_mut().push(item.to_path_buf());
                Ok(())
            },
        );
        assert_eq!(result, Ok(()));
        assert_eq!(*finder_calls.borrow(), vec![path.clone()]);
    }

    #[test]
    fn trash_fallback_reports_both_errors_when_both_fail() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("item.txt");
        fs::write(&path, "x").unwrap();
        let error = trash_with_fallback(
            &path,
            |_| true,
            |_| Err("no trash on this volume".into()),
            |_| Err("Finder refused".into()),
        )
        .unwrap_err();
        assert!(error.contains("no trash on this volume"), "{error}");
        assert!(error.contains("Finder refused"), "{error}");
    }

    #[test]
    fn trash_fallback_never_asks_finder_about_an_item_that_is_gone() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("item.txt");
        fs::write(&path, "x").unwrap();
        let finder_calls = RefCell::new(0);
        let error = trash_with_fallback(
            &path,
            |_| true,
            |item| {
                fs::remove_file(item).unwrap();
                Err("moved but reported an error".into())
            },
            |_| {
                *finder_calls.borrow_mut() += 1;
                Ok(())
            },
        )
        .unwrap_err();
        assert!(error.contains("moved but reported an error"), "{error}");
        assert_eq!(*finder_calls.borrow(), 0);
    }

    #[test]
    fn trash_fallback_keeps_finder_out_of_it_when_not_allowed_and_says_why() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("item.txt");
        fs::write(&path, "x").unwrap();
        let finder_calls = RefCell::new(0);
        let error = trash_with_fallback(
            &path,
            |_| false,
            |_| Err("trashItemAtURL failed".into()),
            |_| {
                *finder_calls.borrow_mut() += 1;
                Ok(())
            },
        )
        .unwrap_err();
        assert_eq!(*finder_calls.borrow(), 0);
        assert!(
            error.starts_with("trashItemAtURL failed; Finder was not asked"),
            "{error}"
        );
        assert!(error.contains("online-only iCloud item"), "{error}");
        // A direct success never needs the decision at all.
        assert_eq!(
            trash_with_fallback(&path, |_| false, |_| Ok(()), |_| Err("unused".into())),
            Ok(())
        );
    }

    #[test]
    fn the_finder_decision_is_made_before_the_direct_call_touches_the_item() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("item.txt");
        fs::write(&path, "x").unwrap();
        let order = RefCell::new(Vec::new());
        let result = trash_with_fallback(
            &path,
            |_| {
                order.borrow_mut().push("decide");
                true
            },
            |_| {
                order.borrow_mut().push("direct");
                Err("failed".into())
            },
            |_| {
                order.borrow_mut().push("finder");
                Ok(())
            },
        );
        assert_eq!(result, Ok(()));
        assert_eq!(*order.borrow(), vec!["decide", "direct", "finder"]);
    }

    #[test]
    fn only_the_dataless_flag_marks_an_item_online_only() {
        assert!(flags_mark_online_only(0x4000_0000));
        assert!(flags_mark_online_only(0x4000_0000 | 0x20));
        assert!(!flags_mark_online_only(0));
        // Other flags, such as compressed (0x20) and hidden (0x8000), are not "online-only".
        assert!(!flags_mark_online_only(0x20 | 0x8000));
    }

    #[test]
    fn finder_is_only_for_online_only_items_that_a_cloud_provider_owns() {
        let home = "/Users/someone";
        let icloud_drive = format!("{home}/Library/Mobile Documents/com~apple~CloudDocs/a.mtl");
        let documents = format!("{home}/Documents/Downloads/a.mtl");
        let onedrive = format!("{home}/Library/CloudStorage/OneDrive-Personal/a.mtl");
        let dropbox = format!("{home}/Library/CloudStorage/Dropbox/a.mtl");
        // Downloaded items never need Finder's cloud route, wherever they are.
        for path in [&icloud_drive, &documents, &onedrive] {
            assert!(finder_fallback_allowed(Path::new(path), false), "{path}");
        }
        // Online-only iCloud items must not reach Finder.
        assert!(!finder_fallback_allowed(Path::new(&icloud_drive), true));
        assert!(!finder_fallback_allowed(Path::new(&documents), true));
        assert!(!finder_fallback_allowed(
            Path::new("/Volumes/Disk/a.mtl"),
            true
        ));
        // Online-only items under CloudStorage keep the old route to the provider's recycle bin.
        assert!(finder_fallback_allowed(Path::new(&onedrive), true));
        assert!(finder_fallback_allowed(Path::new(&dropbox), true));
        // The folder name alone is not enough.
        assert!(!finder_fallback_allowed(
            Path::new(&format!("{home}/CloudStorage/a.mtl")),
            true
        ));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_downloaded_file_is_not_online_only() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("item.txt");
        fs::write(&path, "x").unwrap();
        assert!(!is_online_only(&path));
        assert!(!is_online_only(&dir.path().join("missing.txt")));
    }

    #[test]
    fn trash_preflight_guards_root_unknown_overlap_and_missing_targets() {
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("Folder")).unwrap();
        fs::write(root.join("Folder/item.txt"), b"item").unwrap();
        let targets = targets_for(&state, &root, &[".", "Folder", "Folder/item.txt"]);
        let dispatches = RefCell::new(0);
        assert!(
            delete_assets_with_dispatcher(&state, "library", &targets[..1], |_| {
                *dispatches.borrow_mut() += 1;
                Ok(())
            })
            .is_err()
        );
        let mut unknown = targets[1].clone();
        unknown.asset_id = "path:unknown".into();
        assert!(delete_assets_with_dispatcher(&state, "library", &[unknown], |_| Ok(())).is_err());
        assert!(delete_assets_with_dispatcher(
            &state,
            "library",
            &[targets[1].clone(), targets[2].clone()],
            |_| {
                *dispatches.borrow_mut() += 1;
                Ok(())
            }
        )
        .is_err());
        assert!(delete_assets_with_dispatcher(
            &state,
            "unknown",
            &[targets[1].clone()],
            |_| Ok(())
        )
        .is_err());
        let mut absent = targets[1].clone();
        absent.asset_id = "path:../outside".into();
        assert!(delete_assets_with_dispatcher(&state, "library", &[absent], |_| Ok(())).is_err());
        assert_eq!(*dispatches.borrow(), 0);
        assert!(root.join("Folder/item.txt").exists());
    }

    #[test]
    fn trash_dispatches_targets_and_preserves_sidecar_bytes_and_unselected_files() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("remove.txt"), b"remove bytes").unwrap();
        fs::write(root.join("keep.txt"), b"keep bytes").unwrap();
        let manifest_bytes = br#"{"schemaVersion":1,"updatedAt":"2026-10-05T00:00:00Z","items":{"remove.txt":{"id":"76bfd01c-2055-43b1-996a-c3f9f4ab8f7e","tags":["x"]},"remove-stale.txt":{"id":"bb4e208d-7415-43b1-996a-c3f9f4ab8f7e","tags":["stale"]}}}"#;
        fs::write(
            root.join(crate::backend::manifest::MANIFEST_NAME),
            manifest_bytes,
        )
        .unwrap();
        let targets = targets_for(&state, &root, &["remove.txt"]);
        let called = RefCell::new(Vec::new());
        let result = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            called.borrow_mut().push(path.to_path_buf());
            fs::remove_file(path).map_err(|error| error.to_string())
        })
        .unwrap();
        assert_eq!(result.completed_ids, vec!["path:remove.txt"]);
        assert!(result.error.is_none());
        assert_eq!(*called.borrow(), vec![root.join("remove.txt")]);
        assert!(!root.join("remove.txt").exists());
        assert_eq!(fs::read(root.join("keep.txt")).unwrap(), b"keep bytes");
        assert_eq!(
            fs::read(root.join(crate::backend::manifest::MANIFEST_NAME)).unwrap(),
            manifest_bytes
        );
    }

    #[test]
    fn trash_reports_partial_dispatch_failure_and_preserves_unrelated_snapshot_rows() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.txt"), b"one").unwrap();
        fs::write(root.join("two.txt"), b"two").unwrap();
        let targets = targets_for(&state, &root, &["one.txt", "two.txt"]);
        let attempts = RefCell::new(0);
        let result = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            let mut attempts = attempts.borrow_mut();
            *attempts += 1;
            if *attempts == 2 {
                Err("injected trash failure".into())
            } else {
                fs::remove_file(path).map_err(|error| error.to_string())
            }
        })
        .unwrap();
        assert_eq!(result.completed_ids, vec!["path:one.txt"]);
        assert_eq!(
            result.error.as_ref().unwrap().details.as_deref(),
            Some("injected trash failure")
        );
        assert_eq!(*attempts.borrow(), 2);
        assert!(!root.join("one.txt").exists());
        assert!(root.join("two.txt").exists());
        assert!(preview_asset_domain(&state, "library", "path:two.txt").is_ok());
        assert!(preview_asset_domain(&state, "library", "path:one.txt").is_err());
    }

    #[test]
    fn trash_accepts_fresh_metadata_revision_and_preserves_unselected_preview_and_edit() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("tagged.txt"), b"tagged").unwrap();
        fs::write(root.join("keep.txt"), b"keep").unwrap();
        let targets = targets_for(&state, &root, &["tagged.txt", "keep.txt"]);
        let tagged = super::super::edit_tags_domain(
            &state,
            "library",
            &targets[0].asset_id,
            &targets[0].expected_revision,
            &["favorite".into()],
            &[],
        )
        .unwrap();
        let selected = BulkTagTarget {
            asset_id: tagged.id.clone(),
            expected_revision: tagged.metadata_revision.clone(),
        };
        let result = delete_assets_with_dispatcher(&state, "library", &[selected], |path| {
            fs::remove_file(path).map_err(|error| error.to_string())
        })
        .unwrap();
        assert_eq!(result.completed_ids, vec!["path:tagged.txt"]);
        assert_eq!(
            preview_asset_domain(&state, "library", "path:keep.txt")
                .unwrap()
                .content
                .as_deref(),
            Some("keep")
        );
        assert!(preview_asset_domain(&state, "library", "path:tagged.txt").is_err());
        let keep_target = targets
            .iter()
            .find(|target| target.asset_id == "path:keep.txt")
            .unwrap();
        assert!(super::super::edit_tags_domain(
            &state,
            "library",
            &keep_target.asset_id,
            &keep_target.expected_revision,
            &["retained".into()],
            &[],
        )
        .is_ok());
        assert_eq!(fs::read(root.join("keep.txt")).unwrap(), b"keep");
    }

    #[test]
    fn missing_snapshot_row_cannot_trash_if_same_path_reappears() {
        let (_dir, root, state) = tag_test_library();
        let entry = crate::backend::manifest::Entry {
            id: "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e".into(),
            tags: vec!["stale".into()],
            notes: None,
            extra: Default::default(),
        };
        let mut manifest = crate::backend::manifest::Manifest::empty();
        manifest.items.insert("gone.txt".into(), entry);
        fs::write(
            root.join(crate::backend::manifest::MANIFEST_NAME),
            manifest.serialize().unwrap(),
        )
        .unwrap();
        let targets = targets_for(&state, &root, &["gone.txt"]);
        fs::write(root.join("gone.txt"), b"new different asset").unwrap();
        assert!(
            delete_assets_with_dispatcher(&state, "library", &targets, |_| {
                panic!("missing row must not reach trash dispatcher")
            })
            .is_err()
        );
        assert_eq!(
            fs::read(root.join("gone.txt")).unwrap(),
            b"new different asset"
        );
    }

    fn bind_tag_rename_preview(state: &BackendState, root: &Path) -> String {
        use crate::backend::tag_rename::{normalize_mapping, PendingPreview, RenameMode};
        let mut inner = state.inner.lock().unwrap();
        let generation = inner.rename.current_generation();
        let mapping = normalize_mapping(RenameMode::Prefix, "status", "state").unwrap();
        inner.rename.bind_preview(PendingPreview::new(
            "library",
            root.to_path_buf(),
            mapping,
            generation,
        ))
    }

    fn tag_rename_preview_rejected(state: &BackendState, preview_id: &str) -> bool {
        state
            .inner
            .lock()
            .unwrap()
            .rename
            .take_preview("library", preview_id)
            .is_err()
    }

    #[test]
    fn tag_rename_stale_preview_rejected_after_committed_trash() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.txt"), b"one").unwrap();
        let targets = targets_for(&state, &root, &["one.txt"]);
        let preview_id = bind_tag_rename_preview(&state, &root);
        let result = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            fs::remove_file(path).map_err(|error| error.to_string())
        })
        .unwrap();
        assert_eq!(result.completed_ids, vec!["path:one.txt"]);
        assert!(tag_rename_preview_rejected(&state, &preview_id));
    }

    #[test]
    fn tag_rename_stale_preview_rejected_after_partial_trash_dispatch_failure() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.txt"), b"one").unwrap();
        fs::write(root.join("two.txt"), b"two").unwrap();
        let targets = targets_for(&state, &root, &["one.txt", "two.txt"]);
        let preview_id = bind_tag_rename_preview(&state, &root);
        let attempts = RefCell::new(0);
        let result = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            *attempts.borrow_mut() += 1;
            if *attempts.borrow() == 1 {
                fs::remove_file(path).map_err(|error| error.to_string())
            } else {
                Err("trash unavailable".into())
            }
        })
        .unwrap();
        assert_eq!(result.completed_ids.len(), 1);
        assert!(result.error.is_some());
        assert!(tag_rename_preview_rejected(&state, &preview_id));
    }

    #[cfg(unix)]
    #[test]
    fn trash_rechecks_each_path_after_preflight_and_rejects_symlink_substitution() {
        use std::os::unix::fs::symlink;
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.txt"), b"one").unwrap();
        fs::write(root.join("two.txt"), b"two").unwrap();
        let targets = targets_for(&state, &root, &["one.txt", "two.txt"]);
        let mut calls = Vec::new();
        let result = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            calls.push(path.to_path_buf());
            if path.ends_with("one.txt") {
                fs::remove_file(root.join("one.txt")).unwrap();
                fs::remove_file(root.join("two.txt")).unwrap();
                symlink("/etc/passwd", root.join("two.txt")).unwrap();
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(calls, vec![root.join("one.txt")]);
        assert_eq!(result.completed_ids, vec!["path:one.txt"]);
        assert!(result.error.as_ref().unwrap().message.contains("symlink"));
        assert!(fs::symlink_metadata(root.join("two.txt"))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn trash_rechecks_freshness_after_preflight_and_rejects_replaced_file() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.txt"), b"one").unwrap();
        fs::write(root.join("two.txt"), b"two").unwrap();
        let targets = targets_for(&state, &root, &["one.txt", "two.txt"]);
        let calls = RefCell::new(Vec::new());
        let result = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            calls.borrow_mut().push(path.to_path_buf());
            if path.ends_with("one.txt") {
                fs::remove_file(path).unwrap();
                fs::write(root.join("two.txt"), b"replacement has different bytes").unwrap();
            }
            Ok(())
        })
        .unwrap();

        assert_eq!(*calls.borrow(), vec![root.join("one.txt")]);
        assert_eq!(result.completed_ids, vec!["path:one.txt"]);
        assert!(result
            .error
            .as_ref()
            .unwrap()
            .message
            .contains("changed since scan"));
        assert_eq!(
            fs::read(root.join("two.txt")).unwrap(),
            b"replacement has different bytes"
        );
    }

    #[cfg(unix)]
    #[test]
    fn trash_accepts_folder_containing_symlink_without_traversing_children() {
        use std::os::unix::fs::symlink;
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("Folder")).unwrap();
        symlink("/etc/passwd", root.join("Folder/link.txt")).unwrap();
        let targets = targets_for(&state, &root, &["Folder"]);
        let mut called = Vec::new();
        let result = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            called.push(path.to_path_buf());
            assert_eq!(path, root.join("Folder"));
            Ok(())
        })
        .unwrap();
        assert_eq!(called, vec![root.join("Folder")]);
        assert_eq!(result.completed_ids, vec!["path:Folder"]);
    }

    #[cfg(unix)]
    #[test]
    fn trash_rejects_symlink_present_before_preflight() {
        use std::os::unix::fs::symlink;
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("regular.txt"), b"bytes").unwrap();
        let targets = targets_for(&state, &root, &["regular.txt"]);
        fs::remove_file(root.join("regular.txt")).unwrap();
        symlink("/etc/passwd", root.join("regular.txt")).unwrap();
        assert!(
            delete_assets_with_dispatcher(&state, "library", &targets, |_| {
                panic!("symlink must not reach trash dispatcher")
            })
            .is_err()
        );
        assert!(fs::symlink_metadata(root.join("regular.txt"))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn preview_reads_bounded_utf8_and_supported_images_only() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("notes.txt"), "hello 世界".as_bytes()).unwrap();
        fs::write(root.join("large.txt"), vec![b'a'; TEXT_PREVIEW_LIMIT + 10]).unwrap();
        fs::write(root.join("model.stl"), b"solid model").unwrap();
        fs::write(root.join("photo.png"), [137, 80, 78, 71]).unwrap();
        let _targets = targets_for(
            &state,
            &root,
            &["notes.txt", "large.txt", "model.stl", "photo.png"],
        );
        let notes = preview_asset_domain(&state, "library", "path:notes.txt").unwrap();
        assert_eq!(notes.kind, "text");
        assert_eq!(notes.content.as_deref(), Some("hello 世界"));
        let large = preview_asset_domain(&state, "library", "path:large.txt").unwrap();
        assert_eq!(large.content.as_ref().unwrap().len(), TEXT_PREVIEW_LIMIT);
        assert!(large.truncated);
        let model = preview_asset_domain(&state, "library", "path:model.stl").unwrap();
        assert_eq!(model.kind, "unsupported");
        let image = preview_asset_domain(&state, "library", "path:photo.png").unwrap();
        assert_eq!(image.kind, "image");
        assert_eq!(image.mime_type.as_deref(), Some("image/png"));
        assert!(image.content.unwrap().starts_with("data:image/png;base64,"));
    }

    #[test]
    fn preview_rejects_unsafe_ids_missing_assets_invalid_utf8_and_oversize_images() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("invalid.txt"), [0xff, 0xfe]).unwrap();
        fs::write(
            root.join("huge.gif"),
            vec![0; IMAGE_PREVIEW_LIMIT as usize + 1],
        )
        .unwrap();
        let _ = targets_for(&state, &root, &["invalid.txt", "huge.gif"]);
        assert!(preview_asset_domain(&state, "library", "path:../outside").is_err());
        assert!(preview_asset_domain(&state, "library", "path:absent.txt").is_err());
        assert_eq!(
            preview_asset_domain(&state, "library", "path:invalid.txt")
                .unwrap()
                .kind,
            "unsupported"
        );
        assert_eq!(
            preview_asset_domain(&state, "library", "path:huge.gif")
                .unwrap()
                .kind,
            "unsupported"
        );
    }

    #[test]
    fn preview_reports_folder_as_unsupported_and_does_not_change_bytes() {
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("Folder")).unwrap();
        fs::write(root.join("Folder/readme.md"), b"# read me").unwrap();
        let bytes = fs::read(root.join("Folder/readme.md")).unwrap();
        let _ = targets_for(&state, &root, &["Folder", "Folder/readme.md"]);
        assert_eq!(
            preview_asset_domain(&state, "library", "path:Folder")
                .unwrap()
                .kind,
            "unsupported"
        );
        assert_eq!(
            preview_asset_domain(&state, "library", "path:Folder/readme.md")
                .unwrap()
                .kind,
            "text"
        );
        assert_eq!(fs::read(root.join("Folder/readme.md")).unwrap(), bytes);
    }

    /// The webview picks a preview by extension from fixtures/preview-kinds.json; each list must be exactly what
    /// the matching native reader accepts, and no reader may accept another kind's extensions.
    #[test]
    fn preview_kinds_fixture_matches_the_native_readers() {
        use crate::model_mesh::ModelFormat;
        let kinds: std::collections::BTreeMap<String, Vec<String>> =
            serde_json::from_str(include_str!("../../fixtures/preview-kinds.json")).unwrap();
        let accepts = |kind: &str, extension: &str| {
            let path = PathBuf::from(format!("file.{extension}"));
            match kind {
                "image" => image_mime(&path).is_some(),
                "text" => is_text_candidate(&path),
                "model" => ModelFormat::from_extension(extension).is_some(),
                other => panic!("unknown preview kind {other}"),
            }
        };
        assert_eq!(
            kinds.keys().map(String::as_str).collect::<Vec<_>>(),
            ["image", "model", "text"]
        );
        let mut every: Vec<&str> = kinds.values().flatten().map(String::as_str).collect();
        every.extend(["svg", "pdf", "iges", "igs", "zip", "html", "doc", "xls"]);
        for kind in kinds.keys() {
            for extension in &every {
                let listed = kinds[kind].iter().any(|listed| listed == extension);
                assert_eq!(
                    accepts(kind, extension),
                    listed,
                    "{kind} reader and fixture disagree on .{extension}"
                );
                assert_eq!(
                    accepts(kind, &extension.to_ascii_uppercase()),
                    listed,
                    "{kind} is case-sensitive for .{extension}"
                );
            }
        }
    }

    fn binary_stl(triangles: usize) -> Vec<u8> {
        let mut bytes = vec![0u8; 80];
        bytes.extend_from_slice(&(triangles as u32).to_le_bytes());
        for index in 0..triangles {
            let x = index as f32;
            bytes.extend_from_slice(&[0u8; 12]);
            for corner in [[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x, 1.0, 0.0]] {
                for value in corner {
                    bytes.extend_from_slice(&value.to_le_bytes());
                }
            }
            bytes.extend_from_slice(&[0u8; 2]);
        }
        bytes
    }

    fn never() -> bool {
        false
    }

    /// Tests mesh STEP in this process; the app uses the helper process (`step_helper::mesh_in_helper`).
    fn in_process_step(
        source: &[u8],
        _cancelled: &dyn Fn() -> bool,
    ) -> Result<Vec<u8>, crate::model_mesh::ModelError> {
        let (code, reply) = crate::step_helper::helper_reply(source);
        if code == 0 {
            Ok(reply)
        } else {
            Err(crate::model_mesh::ModelError::Damaged)
        }
    }

    #[test]
    fn model_preview_returns_the_encoded_mesh_of_a_scanned_model() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("part.stl"), binary_stl(2)).unwrap();
        fs::write(
            root.join("cube.OBJ"),
            "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
        )
        .unwrap();
        let _ = targets_for(&state, &root, &["part.stl", "cube.OBJ"]);
        let bytes =
            preview_model_domain(&state, "library", "path:part.stl", &never, &in_process_step)
                .unwrap();
        assert_eq!(&bytes[..4], b"TAMM");
        assert_eq!(u32::from_le_bytes(bytes[12..16].try_into().unwrap()), 2);
        let obj =
            preview_model_domain(&state, "library", "path:cube.OBJ", &never, &in_process_step)
                .unwrap();
        assert_eq!(u32::from_le_bytes(obj[12..16].try_into().unwrap()), 1);
        assert_eq!(fs::read(root.join("part.stl")).unwrap(), binary_stl(2));
    }

    #[test]
    fn model_preview_refuses_other_types_folders_and_files_changed_since_scan() {
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("Folder")).unwrap();
        fs::write(root.join("notes.txt"), "text").unwrap();
        fs::write(root.join("part.stl"), binary_stl(1)).unwrap();
        fs::write(root.join("broken.stl"), b"garbage").unwrap();
        let _ = targets_for(
            &state,
            &root,
            &["Folder", "notes.txt", "part.stl", "broken.stl"],
        );
        let message = |id: &str| {
            preview_model_domain(&state, "library", id, &never, &in_process_step)
                .unwrap_err()
                .message
        };
        assert_eq!(
            message("path:Folder"),
            "Folders and missing assets cannot be previewed"
        );
        assert_eq!(
            message("path:notes.txt"),
            "Preview unavailable for this file type"
        );
        assert_eq!(
            message("path:absent.stl"),
            "Asset was absent during scan; rescan before previewing"
        );
        assert_eq!(
            message("path:broken.stl"),
            crate::model_mesh::ModelError::Damaged.message()
        );
        fs::write(root.join("part.stl"), binary_stl(3)).unwrap();
        assert_eq!(message("path:part.stl"), MODEL_CHANGED);
    }

    #[test]
    fn model_preview_sends_step_files_to_the_helper_and_nothing_else() {
        let (_dir, root, state) = tag_test_library();
        fs::write(
            root.join("bracket.STEP"),
            crate::step_mesh::tests::box_step([30.0, 20.0, 5.0]),
        )
        .unwrap();
        fs::write(root.join("part.stl"), binary_stl(1)).unwrap();
        let _ = targets_for(&state, &root, &["bracket.STEP", "part.stl"]);
        let calls = std::cell::Cell::new(0);
        let counting = |source: &[u8], cancelled: &dyn Fn() -> bool| {
            calls.set(calls.get() + 1);
            assert!(source.starts_with(b"ISO-10303-21;"));
            in_process_step(source, cancelled)
        };
        let bytes = preview_model_domain(&state, "library", "path:bracket.STEP", &never, &counting)
            .unwrap();
        assert_eq!(&bytes[..4], b"TAMM");
        assert_eq!(u32::from_le_bytes(bytes[12..16].try_into().unwrap()), 12);
        assert_eq!(calls.get(), 1);
        preview_model_domain(&state, "library", "path:part.stl", &never, &counting).unwrap();
        assert_eq!(calls.get(), 1);
        let refused = |_: &[u8], _: &dyn Fn() -> bool| Err(crate::model_mesh::ModelError::TimedOut);
        assert_eq!(
            preview_model_domain(&state, "library", "path:bracket.STEP", &never, &refused)
                .unwrap_err()
                .message,
            crate::model_mesh::ModelError::TimedOut.message()
        );
    }

    #[test]
    fn model_preview_releases_the_backend_lock_while_parsing() {
        let (_dir, root, state) = tag_test_library();
        // Enough triangles that the parser polls for cancellation at least once.
        fs::write(root.join("big.stl"), binary_stl(70_000)).unwrap();
        let _ = targets_for(&state, &root, &["big.stl"]);
        let polled = std::cell::Cell::new(0);
        let lock_free = || {
            polled.set(polled.get() + 1);
            assert!(
                state.inner.try_lock().is_ok(),
                "backend lock held during model parse"
            );
            false
        };
        preview_model_domain(
            &state,
            "library",
            "path:big.stl",
            &lock_free,
            &in_process_step,
        )
        .unwrap();
        assert!(polled.get() > 0);
        let superseded = || true;
        assert_eq!(
            preview_model_domain(
                &state,
                "library",
                "path:big.stl",
                &superseded,
                &in_process_step
            )
            .unwrap_err()
            .message,
            crate::model_mesh::ModelError::Cancelled.message()
        );
    }

    #[test]
    fn model_preview_symlink_replacement_never_reads_target() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let (_dir, root, state) = tag_test_library();
            fs::write(root.join("part.stl"), binary_stl(1)).unwrap();
            let outside = tempdir().unwrap();
            fs::write(outside.path().join("other.stl"), binary_stl(1)).unwrap();
            let _ = targets_for(&state, &root, &["part.stl"]);
            fs::remove_file(root.join("part.stl")).unwrap();
            symlink(outside.path().join("other.stl"), root.join("part.stl")).unwrap();
            let error =
                preview_model_domain(&state, "library", "path:part.stl", &never, &in_process_step)
                    .unwrap_err();
            assert!(
                error.message.contains("can't be previewed"),
                "{}",
                error.message
            );
        }
    }

    #[test]
    fn preview_symlink_replacement_never_reads_target() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let (_dir, root, state) = tag_test_library();
            fs::write(root.join("preview.txt"), b"safe").unwrap();
            let _ = targets_for(&state, &root, &["preview.txt"]);
            fs::remove_file(root.join("preview.txt")).unwrap();
            symlink("/etc/passwd", root.join("preview.txt")).unwrap();
            assert!(preview_asset_domain(&state, "library", "path:preview.txt").is_err());
        }
    }
}

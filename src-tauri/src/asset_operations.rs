use super::checked_folder;
use super::undo_delete::{LastDelete, TrashedItem};
use super::{
    approved_edit_root, reject_reparse_or_symlink, validate_inside_root, AppError, BackendState,
    BulkTagTarget, CommandResult,
};
use crate::file_id::{device_and_id, FileId, RootVolume};
use crate::manifest::{self, ReadManifest};
use crate::reconcile_apply::{SaveCopies, Write};
use crate::sightings::{uuid_key, Record, SavedCopy, WriteGuard};
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

const TEXT_PREVIEW_LIMIT: usize = 64 * 1024;
const IMAGE_PREVIEW_LIMIT: u64 = 32 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrashResult {
    pub completed_ids: Vec<String>,
    pub error: Option<AppError>,
    /// Items that are in the Trash but whose tags entry could not be removed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub metadata_left: Vec<String>,
    /// An item that is not in `completed_ids` may be in the Trash too. Without it, and for an `Err`, nothing else moved.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub maybe_moved: bool,
    /// For `undo_delete`. Absent when the app can't bring back every item in `completed_ids`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undo_id: Option<String>,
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
    /// The UUID of its entry, if that is in the parent folder's sidecar.
    metadata_id: Option<String>,
    /// Only where IDs last.
    file_id: Option<FileId>,
}

/// Moves snapshot-authorized rows to system Trash. `expected_revision` is accepted because the
/// frontend reuses `BulkTagTarget`, but is deliberately ignored: the entry is read again before it is
/// dropped, whatever its tags are by then.
/// Freshness binds each selected row to its scanned path, kind, size and modification time.
pub(super) fn delete_assets_domain(
    state: &BackendState,
    library_id: &str,
    targets: &[BulkTagTarget],
    keep: &[String],
) -> CommandResult<TrashResult> {
    delete_assets_with(
        state,
        library_id,
        targets,
        keep,
        move_to_trash,
        &manifest::write_atomic,
        &|guard, copies| guard.save_copies(copies),
    )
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
///
/// Returns where the item is in the Trash. Finder doesn't say it.
#[cfg(target_os = "macos")]
fn move_to_trash(path: &Path) -> Result<Option<PathBuf>, String> {
    trash_with_fallback(
        path,
        |item| finder_fallback_allowed(item, is_online_only(item)),
        crate::trash_place::move_to_trash,
        |item| {
            trash::delete(item)
                .map(|()| None)
                .map_err(|error| error.to_string())
        },
    )
}

#[cfg(not(target_os = "macos"))]
use crate::trash_place::move_to_trash;

/// `SF_DATALESS`: macOS sets it on an item whose data is only in the cloud.
#[cfg(any(target_os = "macos", test))]
const SF_DATALESS: u32 = 0x4000_0000;

#[cfg(any(target_os = "macos", test))]
fn flags_mark_online_only(flags: u32) -> bool {
    flags & SF_DATALESS != 0
}

/// `FILE_ATTRIBUTE_OFFLINE`, `_RECALL_ON_OPEN` and `_RECALL_ON_DATA_ACCESS`: opening or reading the file fetches it.
#[cfg(any(windows, test))]
fn attributes_mark_online_only(attributes: u32) -> bool {
    attributes & (0x1000 | 0x4_0000 | 0x40_0000) != 0
}

/// Whether reading the file would download it. The attributes don't open it.
pub(super) fn reading_downloads(metadata: &fs::Metadata) -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        flags_mark_online_only(metadata.st_flags())
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        attributes_mark_online_only(metadata.file_attributes())
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = metadata;
        false
    }
}

#[cfg(target_os = "macos")]
fn is_online_only(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| reading_downloads(&metadata))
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
fn trash_with_fallback<T>(
    path: &Path,
    ask_finder: impl FnOnce(&Path) -> bool,
    direct: impl FnOnce(&Path) -> Result<T, String>,
    fallback: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    let ask_finder = ask_finder(path);
    let direct_error = match direct(path) {
        Ok(place) => return Ok(place),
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

#[cfg(test)]
pub(super) fn delete_assets_with_dispatcher(
    state: &BackendState,
    library_id: &str,
    targets: &[BulkTagTarget],
    mut dispatch: impl FnMut(&Path) -> Result<(), String>,
) -> CommandResult<TrashResult> {
    delete_assets_with(
        state,
        library_id,
        targets,
        &[],
        |path| dispatch(path).map(|()| None),
        &manifest::write_atomic,
        &|guard, copies| guard.save_copies(copies),
    )
}

/// Moves the items to Trash, then drops their entries from the sidecars that stay behind. The files in `keep` are the
/// copies of the targets that stay: nothing moves unless each of them is still the file the scan saw.
pub(super) fn delete_assets_with(
    state: &BackendState,
    library_id: &str,
    targets: &[BulkTagTarget],
    keep: &[String],
    mut dispatch: impl FnMut(&Path) -> Result<Option<PathBuf>, String>,
    writer: &Write,
    save: &SaveCopies,
) -> CommandResult<TrashResult> {
    let _sidecar_writes = state.sidecar_write_guard();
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
    if keep.iter().any(|id| seen.contains(id.as_str())) {
        return Err(AppError::from("A copy that stays can't be deleted too"));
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
    for id in keep {
        fresh_row(snapshot, &root, id)?;
    }
    let volume = RootVolume::read(&root);
    let mut planned = Vec::with_capacity(targets.len());
    for target in targets {
        let (asset, path, current) = fresh_row(snapshot, &root, &target.asset_id)?;
        planned.push(PlannedTarget {
            asset_id: target.asset_id.clone(),
            relative: asset.relative_path.clone(),
            kind: asset.kind.clone(),
            size_bytes: asset.size_bytes,
            modified_at: asset.modified_at.clone(),
            metadata_id: asset
                .metadata_id
                .clone()
                .filter(|_| !holds_its_own_entry(&path)),
            file_id: match (device_and_id(&current), path.parent()) {
                ((device, id), Some(folder)) if volume.ids_are_lasting(folder, device) => id,
                _ => None,
            },
            path,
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
    let mut trashed = Vec::new();
    let mut places = Vec::new();
    let mut error = None;
    let mut maybe_moved = false;
    for target in planned {
        if let Err(changed) = validate_planned_target_freshness(&root, &target) {
            error = Some(changed);
            break;
        }
        let place = match dispatch(&target.path) {
            Ok(place) => place,
            Err(details) => {
                // The system can report an error for an item it did move.
                maybe_moved = fs::symlink_metadata(&target.path).is_err();
                error = Some(AppError {
                    message: "Could not move asset to Trash; later targets were not processed"
                        .into(),
                    path: target.path.to_str().map(str::to_string),
                    details: Some(details),
                });
                break;
            }
        };
        completed_ids.push(target.asset_id.clone());
        places.push(place);
        trashed.push(target);
    }
    invalidate_completed_snapshot_targets(
        &mut inner,
        library_id,
        &completed_ids,
        &completed_relatives,
    );
    drop(inner);
    let (metadata_left, dropped) = drop_entries(state, library_id, &root, &trashed, writer, save);
    if maybe_moved {
        // One more item may be in the Trash, at a place nobody knows.
        places.fill(None);
    }
    let undo_id = remember(state, library_id, &root, trashed, places, dropped);
    Ok(TrashResult {
        completed_ids,
        error,
        metadata_left,
        maybe_moved,
        undo_id,
    })
}

/// The scanned row of an item that is still on disk as the scan saw it, with its path and current attributes.
fn fresh_row<'a>(
    snapshot: &'a super::EditSnapshot,
    root: &Path,
    asset_id: &str,
) -> CommandResult<(&'a super::Asset, PathBuf, fs::Metadata)> {
    let asset = snapshot
        .assets
        .get(asset_id)
        .ok_or_else(|| AppError::from("Asset was absent during scan; rescan before deleting"))?;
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
            root,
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
    validate_delete_target(root, &path)?;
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
    Ok((asset, path, current))
}

/// Keeps what `undo_delete` needs, or nothing if one of the items can't be found again. A Delete that moved nothing
/// leaves the one before it.
fn remember(
    state: &BackendState,
    library_id: &str,
    root: &Path,
    trashed: Vec<PlannedTarget>,
    places: Vec<Option<PathBuf>>,
    mut dropped: HashMap<String, manifest::Entry>,
) -> Option<String> {
    if trashed.is_empty() {
        return None;
    }
    let items: Option<Vec<TrashedItem>> = trashed
        .into_iter()
        .zip(places)
        .map(|(target, place)| {
            let item = TrashedItem {
                entry: dropped.remove(&target.asset_id),
                asset_id: target.asset_id,
                relative: target.relative,
                place: place?,
                kind: target.kind,
                size_bytes: target.size_bytes,
                modified_at: target.modified_at,
                file_id: target.file_id,
                metadata_id: target.metadata_id,
            };
            let is_there = fs::symlink_metadata(&item.place).is_ok_and(|found| item.is(&found));
            is_there.then_some(item)
        })
        .collect();
    let last = items.map(|items| LastDelete {
        id: uuid::Uuid::new_v4().to_string(),
        library_id: library_id.to_string(),
        root: root.to_path_buf(),
        items,
    });
    let undo_id = last.as_ref().map(|last| last.id.clone());
    *state.last_delete() = last;
    undo_id
}

/// A folder's own sidecar goes to the Trash with it.
fn holds_its_own_entry(path: &Path) -> bool {
    path.is_dir()
        && matches!(manifest::read(path), ReadManifest::Valid { manifest, .. }
            if manifest.items.contains_key("."))
}

/// Drops the entries of trashed items, one write per sidecar, keeping a copy of each. Returns the row IDs of items
/// whose entry is still there, and the dropped entries by row ID. The caller holds the sidecar write lock, but not the backend lock.
fn drop_entries(
    state: &BackendState,
    library_id: &str,
    root: &Path,
    trashed: &[PlannedTarget],
    writer: &Write,
    save: &SaveCopies,
) -> (Vec<String>, HashMap<String, manifest::Entry>) {
    let mut folders: BTreeMap<&str, Vec<(&str, &str, &PlannedTarget)>> = BTreeMap::new();
    for target in trashed {
        if let Some(id) = &target.metadata_id {
            let (folder, name) = target
                .relative
                .rsplit_once('/')
                .unwrap_or((".", &target.relative));
            folders.entry(folder).or_default().push((name, id, target));
        }
    }
    let mut entries = HashMap::new();
    if folders.is_empty() {
        return (Vec::new(), entries);
    }
    let guard = state
        .sightings()
        .begin_write(library_id, &root.to_string_lossy());
    let mut left = Vec::new();
    for (folder, targets) in folders {
        let dropped = if state.has_library(library_id, root) {
            drop_from_sidecar(root, folder, &targets, &guard, writer, save)
        } else {
            Err("Library is no longer in the app".into())
        };
        match dropped {
            Ok(dropped) => entries.extend(dropped),
            Err(_) => left.extend(targets.iter().map(|(.., target)| target.asset_id.clone())),
        }
    }
    // Before the write guard goes, so a refresh that overlapped the writes can't be applied.
    state.note_sidecar_written();
    (left, entries)
}

fn drop_from_sidecar(
    root: &Path,
    folder: &str,
    targets: &[(&str, &str, &PlannedTarget)],
    guard: &WriteGuard,
    writer: &Write,
    save: &SaveCopies,
) -> Result<Vec<(String, manifest::Entry)>, String> {
    let path = checked_folder(root, folder)?;
    let (mut metadata, bytes) = match manifest::read(&path) {
        ReadManifest::Valid { manifest, bytes } => (manifest, bytes),
        ReadManifest::Missing => return Ok(Vec::new()),
        ReadManifest::Blocked { .. } => return Err("Metadata can't be read".into()),
    };
    let mut dropped = Vec::new();
    let mut copies = Vec::new();
    for (name, id, target) in targets {
        let is_same = |entry: &manifest::Entry| uuid_key(&entry.id) == uuid_key(id);
        if !metadata.items.get(*name).is_some_and(is_same) {
            continue;
        }
        if let Some(entry) = metadata.items.remove(*name) {
            dropped.push((target.asset_id.clone(), entry.clone()));
            copies.push(SavedCopy {
                record: Record {
                    folder: folder.to_string(),
                    key: name.to_string(),
                    kind: target.kind.clone(),
                    size_bytes: target.size_bytes,
                    modified_at: target.modified_at.clone().filter(|_| target.kind == "file"),
                    file_id: target.file_id,
                    entry,
                    sidecar_updated_at: metadata.updated_at.clone(),
                    missing_since: None,
                    displaced_since: None,
                    moving_to: None,
                    seen_here: true,
                    no_sidecar_since: None,
                },
                removed_at: Utc::now().timestamp_millis(),
                back_since: None,
            });
        }
    }
    if copies.is_empty() {
        return Ok(dropped);
    }
    let gone = copies
        .iter()
        .map(|copy| (uuid_key(&copy.record.entry.id), None))
        .collect();
    save(guard, copies)?;
    // The user asked for this, so unlike an automatic write it gets a new time.
    metadata.updated_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let after = metadata.serialize()?;
    writer(&path.join(manifest::MANIFEST_NAME), Some(&bytes), &after)?;
    // If this can't be saved, the next scan marks the record as gone by itself.
    let _ = guard.finish_unit(gone);
    Ok(dropped)
}

fn validate_planned_target_freshness(root: &Path, target: &PlannedTarget) -> CommandResult<()> {
    validate_delete_target(root, &target.path)?;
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

pub(super) fn invalidate_completed_snapshot_targets(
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

/// `validate_fresh_target` for Delete. An item that is already gone gets the message that makes the page read the list
/// again.
fn validate_delete_target(root: &Path, path: &Path) -> CommandResult<()> {
    if fs::symlink_metadata(path).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound) {
        return Err(AppError::at_path(
            "Asset changed since scan; rescan before deleting",
            path,
        ));
    }
    validate_fresh_target(root, path)
}

pub(super) fn validate_fresh_target(root: &Path, path: &Path) -> CommandResult<()> {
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
            return Ok(unsupported("Image exceeds 32 MiB preview limit"));
        }
        let file = open_checked_file(&root, &path, metadata.len())?;
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        file.take(IMAGE_PREVIEW_LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| AppError::at_path(format!("Could not read image: {error}"), &path))?;
        if bytes.len() as u64 > IMAGE_PREVIEW_LIMIT {
            return Ok(unsupported("Image exceeds 32 MiB preview limit"));
        }
        // Nothing below needs the library; decoding must not hold up other work.
        drop(inner);
        return Ok(picture_result(mime_type, bytes));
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
    Ok(text_result(bytes))
}

/// The beginning of a text file. One byte more than the limit says that there is more.
fn text_result(mut bytes: Vec<u8>) -> PreviewResult {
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
        Err(_) => return unsupported("Text preview requires valid UTF-8"),
    };
    PreviewResult {
        kind: "text".into(),
        content: Some(text),
        mime_type: Some("text/plain".into()),
        truncated,
        message: truncated.then(|| "Preview truncated to 64 KiB".into()),
    }
}

/// A picture the webview can show: a TIFF as PNG, anything else as it is.
fn picture_result(mime_type: &str, bytes: Vec<u8>) -> PreviewResult {
    if mime_type == HEIC_MIME && !HEIC_SHOWN {
        return unsupported("HEIC pictures can only be previewed on a Mac.");
    }
    let (mime_type, bytes, truncated) = if mime_type == TIFF_MIME {
        match crate::tiff_picture::first_page(&bytes) {
            Ok(picture) => ("image/png", picture.png, picture.more_pages),
            // Palettes and a few other layouts: WebKit reads TIFF through macOS, so let it try the file itself.
            Err(crate::tiff_picture::TiffError::Unreadable) if cfg!(target_os = "macos") => {
                (mime_type, bytes, false)
            }
            Err(error) => return unsupported(error.message()),
        }
    } else {
        (mime_type, bytes, false)
    };
    PreviewResult {
        kind: "image".into(),
        content: Some(format!(
            "data:{mime_type};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )),
        mime_type: Some(mime_type.into()),
        truncated,
        message: truncated.then(|| "Only the first page is shown.".into()),
    }
}

/// Shown when a previewed file no longer matches the scan. Background refresh updates the row, and the preview reloads.
const MODEL_CHANGED: &str = "This file changed after the library was last read. The list updates on its own; the preview reloads then.";

/// A scanned file opened for a preview.
struct ScannedFile {
    file: fs::File,
    length: u64,
    /// Lowercase, as `extension_ok` accepted it.
    extension: String,
    root: PathBuf,
    path: PathBuf,
    /// Modification time as the scan recorded it, which the file still has.
    modified: Option<String>,
}

/// Resolves one scanned file for a model, PDF, document or video preview and opens it once. The row is resolved under
/// the backend lock; the lock is released before any file is touched, so a large file never stalls other work. The
/// file must still be the regular file the scan saw (same size and modification time) and at most `max_bytes`.
fn open_scanned_preview_file(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    extension_ok: impl Fn(&str) -> bool,
    max_bytes: u64,
    too_large: &str,
) -> CommandResult<ScannedFile> {
    let allowed = |metadata: &fs::Metadata| {
        if metadata.len() > max_bytes {
            Err(AppError::from(too_large))
        } else {
            Ok(())
        }
    };
    open_scanned_file(state, library_id, asset_id, extension_ok, &allowed)
}

/// As `open_scanned_preview_file`. `allowed` sees the file's attributes before it is opened.
fn open_scanned_file(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    extension_ok: impl Fn(&str) -> bool,
    allowed: &dyn Fn(&fs::Metadata) -> CommandResult<()>,
) -> CommandResult<ScannedFile> {
    let (root, path, extension, expected_size, expected_modified) = {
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
        let extension = relative
            .extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase)
            .filter(|extension| extension_ok(extension))
            .ok_or_else(|| AppError::from("Preview unavailable for this file type"))?;
        (
            root.clone(),
            root.join(relative),
            extension,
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
    allowed(&metadata)?;
    let file = open_checked_file(&root, &path, metadata.len()).map_err(unsafe_target)?;
    Ok(ScannedFile {
        file,
        length: metadata.len(),
        extension,
        root,
        path,
        modified,
    })
}

/// The library folder of a scanned file that is still on disk as `drawing` names it. A picture may have been drawn
/// from a newer file than the scan saw, because the image reader doesn't compare size and time.
pub(super) fn root_of_unchanged_file(
    state: &BackendState,
    library_id: &str,
    drawing: &crate::thumbnail_cache::Drawing,
) -> CommandResult<String> {
    let id = &drawing.asset_id;
    let file = open_scanned_preview_file(state, library_id, id, |_| true, u64::MAX, "")?;
    if file.length != drawing.size_bytes || file.modified.as_ref() != Some(&drawing.modified_at) {
        return Err(AppError::from(MODEL_CHANGED));
    }
    let root = file.root.to_str().map(str::to_owned);
    root.ok_or_else(|| AppError::from("Library path is not Unicode"))
}

/// Meshes STEP bytes somewhere the app can stop: the helper process in the app, in-process in tests. Returns the
/// encoded mesh.
pub(super) type StepMesher<'a> =
    &'a dyn Fn(&[u8], &dyn Fn() -> bool) -> Result<Vec<u8>, crate::model_mesh::ModelError>;

/// Reads one scanned 3MF, STL, OBJ or STEP asset and returns its mesh (`model_mesh::encode`). STEP bytes are meshed
/// by `step`, never in this process.
pub(super) fn preview_model_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    cancelled: &dyn Fn() -> bool,
    step: StepMesher<'_>,
) -> CommandResult<Vec<u8>> {
    let any_size = crate::model_mesh::MAX_FILE_BYTES;
    model_domain(state, library_id, asset_id, cancelled, step, any_size)
}

/// Largest STEP file read for a card picture. The helper needs about 16 times the file's size in memory, and cards
/// read files nobody asked for one by one.
const MAX_STEP_THUMBNAIL_BYTES: u64 = 64 * 1024 * 1024;

/// Like `preview_model_domain`, for a card picture: a larger STEP file is refused before it is read.
pub(super) fn model_thumbnail_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    cancelled: &dyn Fn() -> bool,
    step: StepMesher<'_>,
) -> CommandResult<Vec<u8>> {
    let max_step = MAX_STEP_THUMBNAIL_BYTES;
    model_domain(state, library_id, asset_id, cancelled, step, max_step)
}

fn model_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    cancelled: &dyn Fn() -> bool,
    step: StepMesher<'_>,
    max_step_bytes: u64,
) -> CommandResult<Vec<u8>> {
    use crate::model_mesh::{self, ModelError, ModelFormat};
    let ScannedFile {
        file,
        length,
        extension,
        ..
    } = open_scanned_preview_file(
        state,
        library_id,
        asset_id,
        |extension| ModelFormat::from_extension(extension).is_some(),
        model_mesh::MAX_FILE_BYTES,
        &ModelError::FileTooLarge.message(),
    )?;
    let format = ModelFormat::from_extension(&extension)
        .expect("the extension was accepted by `ModelFormat::from_extension`");
    if format == ModelFormat::Step {
        if length > max_step_bytes {
            return Err(AppError::from(
                "This STEP file is too large for a card picture.",
            ));
        }
        let mut source = Vec::with_capacity(length as usize);
        file.take(model_mesh::MAX_FILE_BYTES + 1)
            .read_to_end(&mut source)
            .map_err(|_| AppError::from(MODEL_CHANGED))?;
        if source.len() as u64 != length {
            return Err(AppError::from(MODEL_CHANGED));
        }
        return step(&source, cancelled).map_err(|error| AppError::from(error.message()));
    }
    let mesh = model_mesh::parse(format, file, &model_mesh::Limits::default(), cancelled)
        .map_err(|error| AppError::from(error.message()))?;
    Ok(model_mesh::encode(&mesh))
}

/// Prepares one scanned video for playback: checks the file like any other preview and remembers it under a token the
/// webview plays from `media_stream::SCHEME`. Formats the webviews can't play return a message. Where the webview can't
/// open MKV, the file is read once for its MP4 index; above `MAX_UNASKED_READ` only with `read_all`.
pub(super) fn prepare_video_domain(
    state: &BackendState,
    registry: &crate::media_stream::MediaRegistry,
    library_id: &str,
    asset_id: &str,
    read_all: bool,
    cancelled: &dyn Fn() -> bool,
) -> CommandResult<crate::media_stream::VideoSource> {
    use crate::media_stream::{
        is_mkv, is_mp4, is_webm, Delivery, VideoSource, MAX_UNASKED_READ, MAX_WHOLE_WEBM,
        MKV_NEEDS_INDEX, PLAYER_LISTS_SUBTITLES, WEBM_NEEDS_WHOLE,
    };
    let scanned = open_scanned_video(state, library_id, asset_id)?;
    let delivery = match (
        WEBM_NEEDS_WHOLE && is_webm(&scanned.extension),
        scanned.length,
    ) {
        (false, _) => Delivery::InParts,
        (true, length) if length <= MAX_WHOLE_WEBM => Delivery::Whole,
        (true, _) => Delivery::OnlyStart,
    };
    let mut prefix = Vec::new();
    let sounds;
    if MKV_NEEDS_INDEX && is_mkv(&scanned.extension) && scanned.length > 0 {
        if scanned.length > MAX_UNASKED_READ && !read_all {
            return Ok(VideoSource::NeedsFullRead {
                bytes: scanned.length,
            });
        }
        match crate::mkv_index::mp4_prefix(&scanned.file, scanned.length, cancelled) {
            Ok(index) => (prefix, sounds) = (index.bytes, index.sounds),
            Err(error) => {
                return Ok(VideoSource::Unsupported {
                    message: error.message(),
                })
            }
        }
    } else {
        sounds = crate::sound_tracks::list(&scanned.file, scanned.length, &scanned.extension);
    }
    let hidden = if PLAYER_LISTS_SUBTITLES && is_mp4(&scanned.extension) {
        crate::mp4_subtitles::hiding(&scanned.file, scanned.length)
    } else {
        Vec::new()
    };
    Ok(playable_source(
        library_id,
        scanned,
        prefix,
        sounds,
        hidden,
        delivery,
        |entry| registry.register(entry),
    ))
}

/// Like `prepare_video_domain`, for a card thumbnail: the token goes in the registry's thumbnail list, so it can't push
/// out the video being played. Where an MKV needs an index, only the beginning of the file is read for it.
pub(super) fn prepare_video_thumbnail_domain(
    state: &BackendState,
    registry: &crate::media_stream::MediaRegistry,
    library_id: &str,
    asset_id: &str,
) -> CommandResult<crate::media_stream::VideoSource> {
    use crate::media_stream::{is_mkv, Delivery, VideoSource, MKV_NEEDS_INDEX};
    let scanned = open_scanned_video(state, library_id, asset_id)?;
    let mut prefix = Vec::new();
    if MKV_NEEDS_INDEX && is_mkv(&scanned.extension) && scanned.length > 0 {
        match crate::mkv_index::thumbnail_prefix(&scanned.file, scanned.length) {
            Ok(index) => prefix = index,
            Err(error) => {
                return Ok(VideoSource::Unsupported {
                    message: error.message(),
                })
            }
        }
    }
    Ok(playable_source(
        library_id,
        scanned,
        prefix,
        Default::default(),
        Vec::new(),
        // The first part of a WebM is enough for a picture.
        Delivery::InParts,
        |entry| registry.register_thumbnail(entry),
    ))
}

fn open_scanned_video(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
) -> CommandResult<ScannedFile> {
    use crate::media_stream::is_video_extension;
    open_scanned_preview_file(
        state,
        library_id,
        asset_id,
        is_video_extension,
        u64::MAX,
        "",
    )
}

fn playable_source(
    library_id: &str,
    scanned: ScannedFile,
    prefix: Vec<u8>,
    sounds: crate::sound_tracks::Sounds,
    hidden: Vec<(u64, Vec<u8>)>,
    delivery: crate::media_stream::Delivery,
    register: impl FnOnce(crate::media_stream::MediaEntry) -> String,
) -> crate::media_stream::VideoSource {
    use crate::media_stream::{playable_mime, Delivery, MediaEntry, VideoSource};
    let Some(mime) = playable_mime(&scanned.extension) else {
        return VideoSource::Unsupported {
            message: format!(
                "This video format (.{}) can't be played here. MP4, M4V, MOV, MKV and WebM files play; convert other videos to one of those to preview them.",
                scanned.extension
            ),
        };
    };
    if scanned.length == 0 {
        return VideoSource::Unsupported {
            message: "This video file is empty.".into(),
        };
    }
    VideoSource::Playable {
        sounds: sounds.tracks.clone(),
        token: register(MediaEntry {
            library_id: library_id.to_string(),
            root: scanned.root,
            path: scanned.path,
            length: scanned.length,
            modified: scanned.modified,
            mime,
            prefix: std::sync::Arc::new(prefix),
            sounds: std::sync::Arc::new(sounds),
            hidden: std::sync::Arc::new(hidden),
            whole: delivery == Delivery::Whole,
        }),
        only_start: delivery == Delivery::OnlyStart,
        mime_type: mime.to_string(),
    }
}

/// Reads the subtitle files the scan saw beside one video, under its name. Only scanned rows are considered,
/// and each file is opened with the same checks as any preview. A file that can't be read is named, not fatal.
pub(super) fn load_subtitles_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
) -> CommandResult<crate::subtitles::Subtitles> {
    use crate::subtitles::{
        format_place, is_subtitle_extension, label_for, max_file_bytes, track, Subtitles,
        MAX_TRACKS,
    };
    let extension = |name: &str| -> String {
        let (_, extension) = name.rsplit_once('.').unwrap_or_default();
        extension.to_string()
    };
    // Sorted by label, then by format, then by name.
    let mut found: Vec<(String, Option<usize>, String, String)> = {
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
        let video = snapshot.assets.get(asset_id).ok_or_else(|| {
            AppError::from("Asset was absent during scan; rescan before previewing")
        })?;
        let folder = Path::new(&video.relative_path).parent();
        let siblings = || {
            snapshot.assets.values().filter(|asset| {
                asset.kind == "file"
                    && asset.status != "missing"
                    && Path::new(&asset.relative_path).parent() == folder
            })
        };
        let other_videos: Vec<&str> = siblings()
            .filter(|asset| {
                asset.id != video.id
                    && Path::new(&asset.name)
                        .extension()
                        .and_then(|extension| extension.to_str())
                        .is_some_and(crate::media_stream::is_video_extension)
            })
            .map(|asset| asset.name.as_str())
            .collect();
        siblings()
            .filter_map(|asset| {
                let label = label_for(&video.name, &asset.name)?;
                // `film.part2.srt` belongs to `film.part2.mp4` when that is there, not to `film.mp4`.
                let closer = other_videos.iter().any(|other| {
                    label_for(other, &asset.name).is_some_and(|theirs| theirs.len() < label.len())
                });
                (!closer).then(|| {
                    let place = format_place(&extension(&asset.name));
                    (label, place, asset.name.clone(), asset.id.clone())
                })
            })
            .collect()
    };
    found.sort();
    found.truncate(MAX_TRACKS);
    let mut subtitles = Subtitles::default();
    for (label, _, name, id) in found {
        let most = max_file_bytes(&extension(&name));
        let read =
            open_scanned_preview_file(state, library_id, &id, is_subtitle_extension, most, "")
                .ok()
                .and_then(|scanned| {
                    let mut bytes = Vec::with_capacity(scanned.length as usize);
                    scanned.file.take(most).read_to_end(&mut bytes).ok()?;
                    track(label, &bytes, &scanned.extension)
                });
        match read {
            Some(track) => subtitles.tracks.push(track),
            None => subtitles.failed.push(name),
        }
    }
    let video = open_scanned_video(state, library_id, asset_id).ok();
    if let Some(video) = video {
        use crate::media_stream::{is_mkv, is_mp4, PLAYER_LISTS_SUBTITLES};
        if is_mkv(&video.extension) {
            subtitles.inside = crate::mkv_subtitles::list(&video.file, video.length);
        } else if is_mp4(&video.extension) {
            subtitles.inside = crate::mp4_subtitles::list(&video.file, video.length);
            if PLAYER_LISTS_SUBTITLES {
                // Its own menu may still offer these.
                subtitles.inside.unsupported = 0;
            }
        }
    }
    Ok(subtitles)
}

/// Reads one subtitle track stored inside an MKV, MP4, M4V or MOV file. `read_all` allows passing over a very large MKV
/// when its table doesn't list the track; the others never need that.
pub(super) fn load_inside_subtitles_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    track: u64,
    read_all: bool,
    cancelled: &dyn Fn() -> bool,
) -> CommandResult<crate::mkv_subtitles::Loaded> {
    use crate::media_stream::{is_mkv, is_mp4, MAX_UNASKED_READ, MKV_NEEDS_INDEX};
    let may_hold = |extension: &str| is_mkv(extension) || is_mp4(extension);
    let video = open_scanned_preview_file(state, library_id, asset_id, may_hold, u64::MAX, "")?;
    let found = if is_mp4(&video.extension) {
        crate::mp4_subtitles::load(&video.file, video.length, track, cancelled)
    } else {
        crate::mkv_subtitles::load(
            &video.file,
            video.length,
            track,
            MKV_NEEDS_INDEX,
            read_all,
            MAX_UNASKED_READ,
            cancelled,
        )
    };
    found.ok_or_else(|| AppError::from("These subtitles couldn't be read."))
}

/// Answers one request from the webview's video player. `token` names a video `prepare_video_domain` registered; the
/// library must still be approved and the file must still be the regular file it was prepared for, or the answer is
/// "gone". The backend lock is held only to read the approved root, never during file access.
pub(super) fn serve_media_domain(
    state: &BackendState,
    registry: &crate::media_stream::MediaRegistry,
    address: &str,
    range_header: Option<&str>,
    head: bool,
) -> crate::media_stream::MediaResponse {
    use crate::media_stream::{parse_address, respond, MediaResponse};
    use std::io::{Read, Seek, SeekFrom};
    let gone = || MediaResponse::plain(410, "The file changed or is no longer available");
    let Some((token, sound)) = parse_address(address) else {
        return MediaResponse::plain(404, "Not found");
    };
    let Some(entry) = registry.lookup(token) else {
        return MediaResponse::plain(404, "Not found");
    };
    let Some(mut changes) = sound.map_or(Some(Vec::new()), |nth| entry.sounds.changes(nth)) else {
        return MediaResponse::plain(404, "Not found");
    };
    changes.extend(entry.hidden.iter().cloned());
    let approved = state
        .inner
        .lock()
        .ok()
        .and_then(|inner| approved_edit_root(&inner, &entry.library_id).ok());
    if approved.as_deref() != Some(entry.root.as_path()) {
        return gone();
    }
    if validate_fresh_target(&entry.root, &entry.path).is_err() {
        return gone();
    }
    let Ok(metadata) = fs::symlink_metadata(&entry.path) else {
        return gone();
    };
    let modified = metadata.modified().ok().and_then(super::system_time_string);
    if !metadata.is_file() || metadata.len() != entry.length || modified != entry.modified {
        return gone();
    }
    let Ok(mut file) = open_checked_file(&entry.root, &entry.path, entry.length) else {
        return gone();
    };
    respond(&entry, &changes, range_header, head, |start, end| {
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::with_capacity((end - start + 1) as usize);
        (&mut file).take(end - start + 1).read_to_end(&mut bytes)?;
        Ok(bytes)
    })
}

/// The one extension the PDF viewer reads.
fn is_pdf_extension(extension: &str) -> bool {
    extension.eq_ignore_ascii_case("pdf")
}

/// Reads one scanned PDF and returns its bytes for the webview's PDF viewer. The file must be the one the scan saw
/// and at most 32 MiB; the viewer, not this process, parses it.
pub(super) fn preview_pdf_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
) -> CommandResult<Vec<u8>> {
    use crate::document_preview::{DocumentError, MAX_FILE_BYTES};
    let ScannedFile { file, length, .. } = open_scanned_preview_file(
        state,
        library_id,
        asset_id,
        is_pdf_extension,
        MAX_FILE_BYTES,
        &DocumentError::FileTooLarge.message(),
    )?;
    let mut bytes = Vec::with_capacity(length as usize);
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| AppError::from(MODEL_CHANGED))?;
    if bytes.len() as u64 != length {
        return Err(AppError::from(MODEL_CHANGED));
    }
    Ok(bytes)
}

/// Reads one scanned Word, Excel or PowerPoint file into its text preview (`document_preview`), in this process under
/// that module's limits. Older `.doc` and `.ppt` files return a message value, not an error.
pub(super) fn preview_document_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    cancelled: &dyn Fn() -> bool,
) -> CommandResult<crate::document_preview::DocumentPreview> {
    use crate::document_preview::{
        read_document, DocumentError, DocumentFormat, Limits, MAX_FILE_BYTES,
    };
    let ScannedFile {
        file, extension, ..
    } = open_scanned_preview_file(
        state,
        library_id,
        asset_id,
        |extension| DocumentFormat::from_extension(extension).is_some(),
        MAX_FILE_BYTES,
        &DocumentError::FileTooLarge.message(),
    )?;
    let format = DocumentFormat::from_extension(&extension)
        .expect("the extension was accepted by `DocumentFormat::from_extension`");
    read_document(
        format,
        std::io::BufReader::new(file),
        &Limits::default(),
        cancelled,
    )
    .map_err(|error| AppError::from(error.message()))
}

/// What a scanned model file says about itself. One that is only in the cloud is not read for it.
pub(super) fn preview_model_facts_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    downloads: &dyn Fn(&fs::Metadata) -> bool,
) -> CommandResult<crate::model_facts::ModelFacts> {
    use crate::model_facts::{has_facts, read};
    let allowed = |metadata: &fs::Metadata| {
        if downloads(metadata) {
            Err(AppError::from(
                "This file is only in the cloud. Download it first to see it here.",
            ))
        } else {
            Ok(())
        }
    };
    let model = open_scanned_file(state, library_id, asset_id, has_facts, &allowed)?;
    read(&model.extension, model.file).map_err(AppError::from)
}

/// What a slicer wrote into a scanned print file. A file that is only in the cloud is not read: it can be large, and a
/// whole folder of cards asks for it.
pub(super) fn preview_print_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    downloads: &dyn Fn(&fs::Metadata) -> bool,
) -> CommandResult<crate::print_facts::PrintFacts> {
    use crate::print_facts::{is_print_extension, read};
    let allowed = |metadata: &fs::Metadata| {
        if downloads(metadata) {
            Err(AppError::from(
                "This print file is only in the cloud. Download it first to see it here.",
            ))
        } else {
            Ok(())
        }
    };
    let print = open_scanned_file(state, library_id, asset_id, is_print_extension, &allowed)?;
    read(print.file).map_err(AppError::from)
}

/// The one extension the ZIP viewer reads.
fn is_zip_extension(extension: &str) -> bool {
    extension.eq_ignore_ascii_case("zip")
}

/// Lists what is in one scanned ZIP file (`zip_contents`). `downloads` tells whether reading would fetch the file from
/// the cloud. A ZIP can be many gigabytes, so selecting one must not start that.
pub(super) fn preview_zip_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    downloads: &dyn Fn(&fs::Metadata) -> bool,
    cancelled: &dyn Fn() -> bool,
) -> CommandResult<super::zip_contents::ZipContents> {
    let zip = open_scanned_zip(state, library_id, asset_id, downloads)?;
    super::zip_contents::read(zip, cancelled).map_err(AppError::from)
}

fn open_scanned_zip(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    downloads: &dyn Fn(&fs::Metadata) -> bool,
) -> CommandResult<fs::File> {
    let allowed = |metadata: &fs::Metadata| {
        if downloads(metadata) {
            Err(AppError::from(super::zip_contents::IN_CLOUD))
        } else {
            Ok(())
        }
    };
    open_scanned_file(state, library_id, asset_id, is_zip_extension, &allowed).map(|zip| zip.file)
}

/// A picture or the beginning of a text file in a scanned ZIP (docs/design/preview-in-zip.md). `inside` is a path as
/// `preview_zip` lists it: only compared and asked for its extension, never used as a path. Nothing is written.
pub(super) fn preview_zip_item_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    inside: &str,
    downloads: &dyn Fn(&fs::Metadata) -> bool,
    cancelled: &dyn Fn() -> bool,
) -> CommandResult<PreviewResult> {
    use super::zip_contents::{read_item, Amount};
    let name = Path::new(inside);
    let mime = image_mime(name);
    if mime.is_none() && !is_text_candidate(name) {
        return Ok(unsupported("Preview unavailable for this file type"));
    }
    let amount = match mime {
        Some(_) => Amount::Whole(IMAGE_PREVIEW_LIMIT, "Image exceeds 32 MiB preview limit"),
        None => Amount::Beginning(TEXT_PREVIEW_LIMIT as u64 + 1),
    };
    let zip = open_scanned_zip(state, library_id, asset_id, downloads)?;
    let bytes = read_item(zip, inside, amount, cancelled).map_err(AppError::from)?;
    Ok(match mime {
        Some(mime) => picture_result(mime, bytes),
        None => text_result(bytes),
    })
}

/// A 3D model in a scanned ZIP, in the `model_mesh::encode` layout. Rules as in `preview_zip_item_domain`.
pub(super) fn preview_zip_model_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    inside: &str,
    downloads: &dyn Fn(&fs::Metadata) -> bool,
    cancelled: &dyn Fn() -> bool,
    step: StepMesher<'_>,
) -> CommandResult<Vec<u8>> {
    use super::zip_contents::{read_item, Amount};
    use crate::model_mesh::{self, ModelError, ModelFormat};
    let format = Path::new(inside)
        .extension()
        .and_then(|extension| ModelFormat::from_extension(extension.to_str()?))
        .ok_or_else(|| AppError::from("Preview unavailable for this file type"))?;
    let too_large = ModelError::FileTooLarge.message();
    let amount = Amount::Whole(model_mesh::MAX_FILE_BYTES, &too_large);
    let zip = open_scanned_zip(state, library_id, asset_id, downloads)?;
    let bytes = read_item(zip, inside, amount, cancelled).map_err(AppError::from)?;
    let message = |error: ModelError| AppError::from(error.message());
    if format == ModelFormat::Step {
        return step(&bytes, cancelled).map_err(message);
    }
    let limits = model_mesh::Limits::default();
    let mesh = model_mesh::parse(format, std::io::Cursor::new(bytes), &limits, cancelled)
        .map_err(message)?;
    Ok(model_mesh::encode(&mesh))
}

/// Paths of one ZIP that are kept; more would only come from a file made to fill the memory.
const MAX_NAMES_BYTES: usize = 4 * 1024 * 1024;
/// ZIP files one `zip_names` call reads. The page stops between two calls.
const MAX_ZIPS_AT_ONCE: usize = 20;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipNames {
    asset_id: String,
    /// The files in it with `/` between folders, or none when it was not read.
    paths: Option<Vec<String>>,
    /// Not read, because that would download it.
    only_in_cloud: bool,
}

/// What is in each of these ZIP files, for the search (docs/design/search-in-zips.md). One that can't be read doesn't
/// stop the others.
pub(super) fn zip_names_domain(
    state: &BackendState,
    library_id: &str,
    asset_ids: Vec<String>,
    downloads: &dyn Fn(&fs::Metadata) -> bool,
) -> CommandResult<Vec<ZipNames>> {
    if asset_ids.len() > MAX_ZIPS_AT_ONCE {
        return Err("Too many ZIP files at once".into());
    }
    Ok(asset_ids
        .into_iter()
        .map(|asset_id| {
            let read = preview_zip_domain(state, library_id, &asset_id, downloads, &|| false);
            let only_in_cloud =
                matches!(&read, Err(error) if error.message == super::zip_contents::IN_CLOUD);
            let paths = read.ok().and_then(|contents| {
                let files = contents
                    .entries
                    .into_iter()
                    .filter(|entry| !entry.is_folder);
                let paths: Vec<_> = files.map(|entry| entry.path).collect();
                (paths.iter().map(String::len).sum::<usize>() <= MAX_NAMES_BYTES).then_some(paths)
            });
            ZipNames {
                asset_id,
                paths,
                only_in_cloud,
            }
        })
        .collect())
}

pub(super) fn open_checked_file(
    root: &Path,
    path: &Path,
    expected_size: u64,
) -> CommandResult<fs::File> {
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

const TIFF_MIME: &str = "image/tiff";
const HEIC_MIME: &str = "image/heic";
/// WebKit decodes HEIC through macOS; WebView2 has no decoder for it.
const HEIC_SHOWN: bool = cfg!(target_os = "macos");

fn image_mime(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "avif" => Some("image/avif"),
        "heic" | "heif" => Some(HEIC_MIME),
        "tif" | "tiff" => Some(TIFF_MIME),
        // Shown only as a picture (an `<img>` runs no script in an SVG), never as a document.
        "svg" => Some("image/svg+xml"),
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
                | "gco"
                | "g"
                | "scad"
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
        let error = trash_with_fallback::<()>(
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
    fn windows_marks_online_files_with_any_of_three_attributes() {
        for attributes in [0x1000, 0x4_0000, 0x40_0000, 0x40_0020] {
            assert!(attributes_mark_online_only(attributes));
        }
        // Archive, read-only, sparse, reparse point, and pinned: kept on this device.
        assert!(!attributes_mark_online_only(
            0x20 | 0x1 | 0x200 | 0x400 | 0x8_0000
        ));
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
    fn trash_dispatches_targets_and_drops_only_their_entries() {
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
        assert!(result.metadata_left.is_empty());
        let ReadManifest::Valid { manifest, .. } = manifest::read(&root) else {
            panic!("the sidecar stays readable");
        };
        let mut expected = crate::manifest::Manifest::parse(manifest_bytes).unwrap();
        expected.items.remove("remove.txt");
        assert_eq!(manifest.items, expected.items);
    }

    #[test]
    fn trash_tells_a_refused_item_from_one_that_is_gone_after_an_error() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.txt"), b"one").unwrap();
        let targets = targets_for(&state, &root, &["one.txt"]);
        let refused =
            delete_assets_with_dispatcher(&state, "library", &targets, |_| Err("denied".into()))
                .unwrap();
        assert!(refused.error.is_some() && !refused.maybe_moved);
        assert!(serde_json::to_value(&refused)
            .unwrap()
            .get("maybeMoved")
            .is_none());
        let gone = delete_assets_with_dispatcher(&state, "library", &targets, |path| {
            fs::remove_file(path).unwrap();
            Err("reported late".into())
        })
        .unwrap();
        assert!(gone.completed_ids.is_empty() && gone.maybe_moved);
        assert_eq!(serde_json::to_value(&gone).unwrap()["maybeMoved"], true);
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

    #[test]
    fn trash_asks_for_a_rescan_when_an_item_is_already_gone() {
        let gone = "Asset changed since scan; rescan before deleting";
        let (_dir, root, state) = tag_test_library();
        for name in ["one.txt", "two.txt", "three.txt"] {
            fs::write(root.join(name), b"bytes").unwrap();
        }
        let targets = targets_for(&state, &root, &["one.txt", "two.txt", "three.txt"]);

        // Gone before the run starts: nothing is moved.
        fs::remove_file(root.join("three.txt")).unwrap();
        let error = delete_assets_with_dispatcher(&state, "library", &targets, |_| {
            panic!("nothing may be moved")
        })
        .unwrap_err();
        assert_eq!(error.message, gone);
        assert_eq!(
            error.path,
            Some(root.join("three.txt").display().to_string())
        );

        // Gone while the run is under way: what was moved counts, the rest stays.
        let result = delete_assets_with_dispatcher(&state, "library", &targets[..2], |path| {
            fs::remove_file(path).unwrap();
            fs::remove_file(root.join("two.txt")).unwrap();
            Ok(())
        })
        .unwrap();
        assert_eq!(result.completed_ids, vec!["path:one.txt"]);
        assert_eq!(result.error.unwrap().message, gone);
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
                "pdf" => is_pdf_extension(extension),
                "archive" => is_zip_extension(extension),
                "print" => crate::print_facts::is_print_extension(extension),
                "design" => crate::model_facts::is_design_extension(extension),
                "video" => crate::media_stream::is_video_extension(extension),
                "document" => {
                    crate::document_preview::DocumentFormat::from_extension(extension).is_some()
                }
                other => panic!("unknown preview kind {other}"),
            }
        };
        assert_eq!(
            kinds.keys().map(String::as_str).collect::<Vec<_>>(),
            ["archive", "design", "document", "image", "model", "pdf", "print", "text", "video"]
        );
        let mut every: Vec<&str> = kinds.values().flatten().map(String::as_str).collect();
        every.extend([
            "iges", "igs", "rar", "7z", "html", "odt", "rtf", "xlsm", "docm", "jxl", "psd", "mp3",
            "ogv", "svgz",
        ]);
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
    fn a_card_refuses_a_large_step_file_that_the_details_panel_still_reads() {
        let (_dir, root, state) = tag_test_library();
        for (name, length) in [
            ("fits.step", MAX_STEP_THUMBNAIL_BYTES),
            ("large.stp", MAX_STEP_THUMBNAIL_BYTES + 1),
        ] {
            let file = fs::File::create(root.join(name)).unwrap();
            file.set_len(length).unwrap();
        }
        let _ = targets_for(&state, &root, &["fits.step", "large.stp"]);
        let read = std::cell::Cell::new(0);
        let mesher = |source: &[u8], _: &dyn Fn() -> bool| {
            read.set(source.len() as u64);
            Ok(b"mesh".to_vec())
        };
        let card = |id| model_thumbnail_domain(&state, "library", id, &never, &mesher);
        assert_eq!(card("path:fits.step").unwrap(), b"mesh");
        assert_eq!(read.replace(0), MAX_STEP_THUMBNAIL_BYTES);
        assert!(card("path:large.stp").is_err());
        assert_eq!(read.get(), 0);
        preview_model_domain(&state, "library", "path:large.stp", &never, &mesher).unwrap();
        assert_eq!(read.get(), MAX_STEP_THUMBNAIL_BYTES + 1);
    }

    #[test]
    fn a_card_reads_other_models_whatever_the_step_limit() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("part.stl"), binary_stl(2)).unwrap();
        let _ = targets_for(&state, &root, &["part.stl"]);
        let id = "path:part.stl";
        let bytes = model_domain(&state, "library", id, &never, &in_process_step, 1).unwrap();
        assert_eq!(&bytes[..4], b"TAMM");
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

    fn small_docx(text: &str) -> Vec<u8> {
        use std::io::Write;
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        writer
            .start_file(
                "word/document.xml",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        write!(
            writer,
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body></w:document>"
        )
        .unwrap();
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn pdf_preview_returns_the_scanned_files_bytes_and_nothing_else() {
        let (_dir, root, state) = tag_test_library();
        let pdf = b"%PDF-1.4\n% not a real document, the viewer parses it\n";
        fs::write(root.join("Spec.PDF"), pdf).unwrap();
        fs::write(root.join("notes.txt"), "text").unwrap();
        fs::write(root.join("part.docx"), small_docx("x")).unwrap();
        fs::create_dir(root.join("Folder")).unwrap();
        let _ = targets_for(
            &state,
            &root,
            &["Spec.PDF", "notes.txt", "part.docx", "Folder"],
        );
        assert_eq!(
            preview_pdf_domain(&state, "library", "path:Spec.PDF").unwrap(),
            pdf
        );
        let message = |id: &str| {
            preview_pdf_domain(&state, "library", id)
                .unwrap_err()
                .message
        };
        assert_eq!(
            message("path:notes.txt"),
            "Preview unavailable for this file type"
        );
        assert_eq!(
            message("path:part.docx"),
            "Preview unavailable for this file type"
        );
        assert_eq!(
            message("path:Folder"),
            "Folders and missing assets cannot be previewed"
        );
        assert_eq!(
            message("path:absent.pdf"),
            "Asset was absent during scan; rescan before previewing"
        );
        // The file changed after the scan: the list refreshes on its own, so the preview asks to reload.
        fs::write(root.join("Spec.PDF"), b"%PDF-1.4 changed and longer").unwrap();
        assert_eq!(message("path:Spec.PDF"), MODEL_CHANGED);
    }

    #[test]
    fn pdf_and_document_previews_refuse_files_over_32_mib_without_reading_them() {
        let (_dir, root, state) = tag_test_library();
        for name in ["big.pdf", "big.docx"] {
            let file = fs::File::create(root.join(name)).unwrap();
            file.set_len(33 * 1024 * 1024).unwrap();
        }
        let _ = targets_for(&state, &root, &["big.pdf", "big.docx"]);
        let too_large = "File is larger than the 32 MiB preview limit.";
        assert_eq!(
            preview_pdf_domain(&state, "library", "path:big.pdf")
                .unwrap_err()
                .message,
            too_large
        );
        assert_eq!(
            preview_document_domain(&state, "library", "path:big.docx", &never)
                .unwrap_err()
                .message,
            too_large
        );
    }

    #[test]
    fn document_preview_reads_office_files_and_names_what_it_cannot() {
        use crate::document_preview::DocumentPreview;
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("Brief.DOCX"), small_docx("Hello &amp; goodbye")).unwrap();
        fs::write(root.join("old.doc"), b"\xD0\xCF\x11\xE0 binary word").unwrap();
        fs::write(root.join("broken.docx"), b"not a zip").unwrap();
        fs::write(root.join("notes.txt"), "text").unwrap();
        fs::write(root.join("Spec.pdf"), b"%PDF-1.4").unwrap();
        let _ = targets_for(
            &state,
            &root,
            &[
                "Brief.DOCX",
                "old.doc",
                "broken.docx",
                "notes.txt",
                "Spec.pdf",
            ],
        );
        let DocumentPreview::Text {
            blocks, truncated, ..
        } = preview_document_domain(&state, "library", "path:Brief.DOCX", &never).unwrap()
        else {
            panic!("expected a text preview");
        };
        assert_eq!(
            blocks
                .iter()
                .map(|block| block.text.as_str())
                .collect::<Vec<_>>(),
            vec!["Hello & goodbye"]
        );
        assert!(!truncated);
        let error = |id: &str| {
            preview_document_domain(&state, "library", id, &never)
                .unwrap_err()
                .message
        };
        for damaged in ["path:broken.docx", "path:old.doc"] {
            assert_eq!(
                error(damaged),
                crate::document_preview::DocumentError::Damaged.message()
            );
        }
        for other in ["path:notes.txt", "path:Spec.pdf"] {
            assert_eq!(error(other), "Preview unavailable for this file type");
        }
        // A newer request replaces a running read.
        let replaced = || true;
        let large: String = (0..2_000)
            .map(|n| format!("<w:p><w:r><w:t>{n}</w:t></w:r></w:p>"))
            .collect();
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        writer
            .start_file(
                "word/document.xml",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        std::io::Write::write_all(
            &mut writer,
            format!("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>{large}</w:body></w:document>").as_bytes(),
        )
        .unwrap();
        fs::write(
            root.join("long.docx"),
            writer.finish().unwrap().into_inner(),
        )
        .unwrap();
        let _ = targets_for(&state, &root, &["long.docx"]);
        assert_eq!(
            preview_document_domain(&state, "library", "path:long.docx", &replaced)
                .unwrap_err()
                .message,
            crate::document_preview::DocumentError::Cancelled.message()
        );
    }

    #[test]
    fn zip_preview_lists_the_scanned_file_and_never_downloads_one() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("Pack.ZIP"), small_docx("Hello")).unwrap();
        fs::write(root.join("broken.zip"), b"not a zip").unwrap();
        fs::write(root.join("notes.txt"), "text").unwrap();
        let _ = targets_for(&state, &root, &["Pack.ZIP", "broken.zip", "notes.txt"]);
        let read =
            |id: &str, online: bool| preview_zip_domain(&state, "library", id, &|_| online, &never);
        let found = read("path:Pack.ZIP", false).unwrap();
        assert!(found
            .entries
            .iter()
            .any(|entry| entry.path == "word/document.xml"));
        assert_eq!(
            read("path:Pack.ZIP", true).unwrap_err().message,
            super::super::zip_contents::IN_CLOUD
        );
        assert!(read("path:broken.zip", false)
            .unwrap_err()
            .message
            .contains("damaged"));
        assert_eq!(
            read("path:notes.txt", false).unwrap_err().message,
            "Preview unavailable for this file type"
        );
        // A file that changed since the scan isn't the one the page asks for.
        fs::write(root.join("Pack.ZIP"), small_docx("Hello again")).unwrap();
        assert_eq!(
            read("path:Pack.ZIP", false).unwrap_err().message,
            MODEL_CHANGED
        );
    }

    #[test]
    fn zip_names_reads_what_it_can_and_names_the_rest() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("a.zip"), small_docx("Hello")).unwrap();
        fs::write(root.join("broken.zip"), b"not a zip").unwrap();
        fs::write(root.join("notes.txt"), "text").unwrap();
        let _ = targets_for(&state, &root, &["a.zip", "broken.zip", "notes.txt"]);
        let ids =
            ["broken.zip", "notes.txt", "../a.zip", "a.zip"].map(|name| format!("path:{name}"));
        let read =
            |online: bool| zip_names_domain(&state, "library", ids.to_vec(), &|_| online).unwrap();
        let found = read(false);
        assert_eq!(
            found.iter().map(|one| &one.asset_id).collect::<Vec<_>>(),
            ids.iter().collect::<Vec<_>>()
        );
        assert!(found[..3]
            .iter()
            .all(|one| one.paths.is_none() && !one.only_in_cloud));
        assert!(found[3]
            .paths
            .as_ref()
            .unwrap()
            .contains(&"word/document.xml".to_string()));
        // Never opened when that would download it.
        let online = read(true);
        assert!(online[3].only_in_cloud && online[3].paths.is_none());
        assert_eq!(
            serde_json::to_value(&online[3]).unwrap(),
            serde_json::json!({ "assetId": "path:a.zip", "paths": null, "onlyInCloud": true })
        );
        let many = vec!["path:a.zip".to_string(); MAX_ZIPS_AT_ONCE + 1];
        assert!(zip_names_domain(&state, "library", many, &|_| false).is_err());
    }

    #[test]
    fn pdf_and_document_previews_never_read_through_a_replaced_link() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let (_dir, root, state) = tag_test_library();
            fs::write(root.join("a.pdf"), b"%PDF-1.4").unwrap();
            fs::write(root.join("b.docx"), small_docx("x")).unwrap();
            let outside = tempdir().unwrap();
            fs::write(outside.path().join("other.pdf"), b"%PDF-1.4").unwrap();
            fs::write(outside.path().join("other.docx"), small_docx("secret")).unwrap();
            let _ = targets_for(&state, &root, &["a.pdf", "b.docx"]);
            for (name, target) in [("a.pdf", "other.pdf"), ("b.docx", "other.docx")] {
                fs::remove_file(root.join(name)).unwrap();
                symlink(outside.path().join(target), root.join(name)).unwrap();
            }
            for message in [
                preview_pdf_domain(&state, "library", "path:a.pdf")
                    .unwrap_err()
                    .message,
                preview_document_domain(&state, "library", "path:b.docx", &never)
                    .unwrap_err()
                    .message,
            ] {
                assert!(message.contains("can't be previewed"), "{message}");
            }
        }
    }

    #[test]
    fn image_preview_reads_the_new_formats_and_the_raised_limit() {
        let (_dir, root, state) = tag_test_library();
        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";
        for (name, bytes) in [
            ("a.BMP", &b"BM"[..]),
            ("b.ico", b"\0\0\x01\0"),
            ("c.avif", b"ftypavif"),
            ("d.svg", svg),
            ("photo.heic", b"ftypheic"),
            ("odd.tiff", b"II*\0"),
        ] {
            fs::write(root.join(name), bytes).unwrap();
        }
        fs::write(root.join("scan.TIF"), crate::tiff_picture::tests::sample()).unwrap();
        let big = fs::File::create(root.join("big.png")).unwrap();
        big.set_len(IMAGE_PREVIEW_LIMIT + 1).unwrap();
        let fits = fs::File::create(root.join("fits.png")).unwrap();
        fits.set_len(20 * 1024 * 1024).unwrap();
        let _ = targets_for(
            &state,
            &root,
            &[
                "a.BMP",
                "b.ico",
                "c.avif",
                "d.svg",
                "photo.heic",
                "odd.tiff",
                "scan.TIF",
                "big.png",
                "fits.png",
            ],
        );
        for (id, mime) in [
            ("path:a.BMP", "image/bmp"),
            ("path:b.ico", "image/x-icon"),
            ("path:c.avif", "image/avif"),
            ("path:d.svg", "image/svg+xml"),
            ("path:fits.png", "image/png"),
        ] {
            let result = preview_asset_domain(&state, "library", id).unwrap();
            assert_eq!(result.kind, "image", "{id}");
            assert_eq!(result.mime_type.as_deref(), Some(mime), "{id}");
            assert!(
                result
                    .content
                    .as_deref()
                    .unwrap()
                    .starts_with(&format!("data:{mime};base64,")),
                "{id}"
            );
        }
        // A TIFF arrives as PNG; HEIC is passed on where the webview can show it.
        let scan = preview_asset_domain(&state, "library", "path:scan.TIF").unwrap();
        assert_eq!(scan.mime_type.as_deref(), Some("image/png"));
        assert!(scan
            .content
            .unwrap()
            .starts_with("data:image/png;base64,iVBORw0KGgo"));
        let photo = preview_asset_domain(&state, "library", "path:photo.heic").unwrap();
        let odd = preview_asset_domain(&state, "library", "path:odd.tiff").unwrap();
        if cfg!(target_os = "macos") {
            assert_eq!(photo.mime_type.as_deref(), Some("image/heic"));
            assert_eq!(odd.mime_type.as_deref(), Some("image/tiff"));
        } else {
            assert_eq!(
                photo.message.as_deref(),
                Some("HEIC pictures can only be previewed on a Mac.")
            );
            assert!(odd
                .message
                .unwrap()
                .starts_with("This TIFF can't be shown."));
        }
        let too_large = preview_asset_domain(&state, "library", "path:big.png").unwrap();
        assert_eq!(too_large.kind, "unsupported");
        assert_eq!(
            too_large.message.as_deref(),
            Some("Image exceeds 32 MiB preview limit")
        );
    }

    fn token_of(source: crate::media_stream::VideoSource) -> String {
        match source {
            crate::media_stream::VideoSource::Playable { token, .. } => token,
            other => panic!("not playable: {other:?}"),
        }
    }

    #[test]
    fn a_video_thumbnail_is_served_but_does_not_replace_the_video_being_played() {
        use crate::media_stream::MediaRegistry;
        let (_dir, root, state) = tag_test_library();
        let registry = MediaRegistry::default();
        fs::write(root.join("playing.mp4"), vec![5u8; 64]).unwrap();
        let names: Vec<String> = (0..10).map(|n| format!("thumb{n}.mp4")).collect();
        for name in &names {
            fs::write(root.join(name), vec![5u8; 64]).unwrap();
        }
        let mut all: Vec<&str> = names.iter().map(String::as_str).collect();
        all.push("playing.mp4");
        let _ = targets_for(&state, &root, &all);
        let played = token_of(
            prepare_video_domain(
                &state,
                &registry,
                "library",
                "path:playing.mp4",
                false,
                &|| false,
            )
            .unwrap(),
        );
        let thumbs: Vec<String> = names
            .iter()
            .map(|name| {
                token_of(
                    prepare_video_thumbnail_domain(
                        &state,
                        &registry,
                        "library",
                        &format!("path:{name}"),
                    )
                    .unwrap(),
                )
            })
            .collect();
        assert!(registry.lookup(&played).is_some());
        assert!(thumbs.iter().all(|token| registry.lookup(token).is_some()));
    }

    #[test]
    fn subtitles_beside_a_video_are_read_and_the_rest_is_left_alone() {
        let (_dir, root, state) = tag_test_library();
        let cue = "1\n00:00:01,000 --> 00:00:02,000\nHello\n";
        fs::create_dir(root.join("Sub")).unwrap();
        let names = [
            "film.mp4",
            "film.part2.mp4",
            "film.srt",
            "Film.en.srt",
            "film.vi.srt",
            "film.de.srt",
            "film.part2.srt",
            "film.part2.fr.srt",
            "other.srt",
            "Sub/film.srt",
        ];
        for name in names {
            fs::write(root.join(name), cue).unwrap();
        }
        fs::write(root.join("film.de.srt"), "no times in here").unwrap();
        let _ = targets_for(&state, &root, &names);
        // Changed after the scan, so it is not the file the scan saw.
        fs::write(root.join("film.vi.srt"), format!("{cue}more")).unwrap();
        let read = |id: &str| load_subtitles_domain(&state, "library", id).unwrap();
        let labels = |found: &crate::subtitles::Subtitles| -> Vec<String> {
            found.tracks.iter().map(|t| t.label.clone()).collect()
        };
        let film = read("path:film.mp4");
        assert_eq!(labels(&film), ["", "en"]);
        assert_eq!(film.tracks[0].cues[0].text, "Hello");
        assert_eq!(film.failed, ["film.de.srt", "film.vi.srt"]);
        assert_eq!(labels(&read("path:film.part2.mp4")), ["", "fr"]);
        assert!(load_subtitles_domain(&state, "library", "path:gone.mp4").is_err());
        assert!(load_subtitles_domain(&state, "unknown", "path:film.mp4").is_err());
    }

    #[test]
    fn plain_subtitle_files_come_before_ass_and_each_type_has_its_own_size_limit() {
        let (_dir, root, state) = tag_test_library();
        let srt = "1\n00:00:01,000 --> 00:00:02,000\nHello\n";
        let ass = "[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,,,,,,,{\\b1}Hello\n";
        let files = [
            ("film.mp4", "film"),
            ("film.ass", ass),
            ("film.en.ASS", ass),
            ("film.en.srt", srt),
            ("film.en.ssa", ass),
            ("film.srt", srt),
            ("large.mp4", "film"),
            ("large.ass", ass),
            ("large.srt", srt),
            ("large.de.ass", ass),
        ];
        for (name, content) in files {
            fs::write(root.join(name), content).unwrap();
        }
        const MIB: usize = 1024 * 1024;
        // Fonts can follow the lines.
        let fonts = format!("{ass}[Fonts]\n{}", "A".repeat(5 * MIB));
        fs::write(root.join("large.ass"), fonts).unwrap();
        fs::write(
            root.join("large.srt"),
            format!("{srt}{}", "A".repeat(4 * MIB)),
        )
        .unwrap();
        fs::write(
            root.join("large.de.ass"),
            format!("{ass}{}", " ".repeat(16 * MIB)),
        )
        .unwrap();
        let _ = targets_for(&state, &root, &files.map(|(name, _)| name));
        let read = |id: &str| load_subtitles_domain(&state, "library", id).unwrap();
        let listed = |found: &crate::subtitles::Subtitles| -> Vec<(String, &str)> {
            let tracks = found.tracks.iter();
            tracks.map(|t| (t.label.clone(), t.format)).collect()
        };
        let film = read("path:film.mp4");
        let expected = [
            ("", "srt"),
            ("", "ass"),
            ("en", "srt"),
            ("en", "ass"),
            ("en", "ssa"),
        ];
        assert_eq!(
            listed(&film),
            expected.map(|(label, format)| (label.to_string(), format))
        );
        assert_eq!(film.tracks[1].cues[0].text, "<b>Hello</b>");
        assert_eq!(
            serde_json::to_value(&film.tracks[1]).unwrap()["format"],
            "ass"
        );
        assert!(film.failed.is_empty());
        let large = read("path:large.mp4");
        assert_eq!(listed(&large), [(String::new(), "ass")]);
        assert_eq!(large.failed, ["large.srt", "large.de.ass"]);
    }

    #[test]
    fn subtitles_inside_an_mkv_are_listed_and_read_one_at_a_time() {
        use crate::mkv_subtitles::Loaded;
        let film = include_bytes!("../tests/fixtures/subtitles.mkv");
        let (_dir, root, state) = tag_test_library();
        // The MP4 is an MKV by content only, and the changed file is not the one the scan saw.
        let names = ["film.mkv", "film.mp4", "changed.mkv", "broken.mkv"];
        for name in names {
            fs::write(root.join(name), film).unwrap();
        }
        fs::write(root.join("broken.mkv"), "no film").unwrap();
        let _ = targets_for(&state, &root, &names);
        fs::write(root.join("changed.mkv"), [&film[..], b"more"].concat()).unwrap();
        let listed = |id: &str| {
            let found = load_subtitles_domain(&state, "library", id).unwrap();
            found
                .inside
                .tracks
                .iter()
                .map(|t| t.number)
                .collect::<Vec<_>>()
        };
        assert_eq!(listed("path:film.mkv"), [2, 3, 4]);
        for id in ["path:film.mp4", "path:changed.mkv", "path:broken.mkv"] {
            assert!(listed(id).is_empty(), "{id}");
        }
        let read = |library: &str, id: &str, track| {
            load_inside_subtitles_domain(&state, library, id, track, false, &|| false)
        };
        let Ok(Loaded::Cues { cues }) = read("library", "path:film.mkv", 3) else {
            panic!("the track should be read");
        };
        assert_eq!(cues.len(), 8);
        for (library, id, track) in [
            ("library", "path:film.mkv", 1),
            ("library", "path:film.mp4", 3),
            ("library", "path:changed.mkv", 3),
            ("library", "path:broken.mkv", 3),
            ("library", "path:gone.mkv", 3),
            ("unknown", "path:film.mkv", 3),
        ] {
            assert!(read(library, id, track).is_err(), "{library} {id} {track}");
        }
        assert_eq!(fs::read(root.join("film.mkv")).unwrap(), film);
    }

    #[test]
    fn subtitles_inside_an_mp4_are_read_and_hidden_where_the_player_lists_them_too() {
        use crate::media_stream::{MediaRegistry, VideoSource, PLAYER_LISTS_SUBTITLES};
        use crate::mkv_subtitles::Loaded;
        let film = include_bytes!("../tests/fixtures/subtitles.mp4");
        let sounds = include_bytes!("../tests/fixtures/sounds.mp4");
        // The same film with closed captions in place of the second track.
        let mut captions = film.to_vec();
        let entries = captions.windows(4).enumerate();
        let second = entries.filter(|(_, name)| name == b"tx3g").nth(1).unwrap();
        let at = second.0;
        captions[at..at + 4].copy_from_slice(b"c608");
        let (_dir, root, state) = tag_test_library();
        let names = [
            "film.mp4",
            "film.M4V",
            "captions.mp4",
            "sounds.mp4",
            "changed.mp4",
            "film.avi",
        ];
        for name in names {
            fs::write(root.join(name), film).unwrap();
        }
        fs::write(root.join("captions.mp4"), &captions).unwrap();
        fs::write(root.join("sounds.mp4"), sounds).unwrap();
        let _ = targets_for(&state, &root, &names);
        fs::write(root.join("changed.mp4"), [&film[..], b"more"].concat()).unwrap();
        let inside = |name: &str| {
            let id = format!("path:{name}");
            let found = load_subtitles_domain(&state, "library", &id)
                .unwrap()
                .inside;
            (found.tracks.len(), found.unsupported)
        };
        assert_eq!(inside("film.mp4"), (2, 0));
        assert_eq!(inside("film.M4V"), (2, 0));
        // Where the player has a menu of its own, it may still offer them.
        let left = usize::from(!PLAYER_LISTS_SUBTITLES);
        assert_eq!(inside("captions.mp4"), (1, left));
        for name in ["sounds.mp4", "changed.mp4", "film.avi"] {
            assert_eq!(inside(name), (0, 0), "{name}");
        }
        let read = |name: &str, track| {
            let id = format!("path:{name}");
            load_inside_subtitles_domain(&state, "library", &id, track, false, &|| false)
        };
        assert!(matches!(read("film.mp4", 3), Ok(Loaded::Cues { cues }) if cues.len() == 3));
        for (name, track) in [("film.mp4", 1), ("changed.mp4", 3), ("film.avi", 3)] {
            assert!(read(name, track).is_err(), "{name} {track}");
        }

        let registry = MediaRegistry::default();
        let served = |id: &str| {
            let source =
                prepare_video_domain(&state, &registry, "library", id, false, &|| false).unwrap();
            let VideoSource::Playable { token, .. } = source else {
                panic!("{id} should play");
            };
            serve_media_domain(&state, &registry, &token, None, false).body
        };
        let body = served("path:film.mp4");
        let hidden = |bytes: &[u8]| {
            let found = crate::mp4_subtitles::list(std::io::Cursor::new(bytes), bytes.len() as u64);
            found.tracks.is_empty()
        };
        assert_eq!(body.len(), film.len());
        assert_eq!(hidden(&body), PLAYER_LISTS_SUBTITLES);
        assert_eq!(served("path:sounds.mp4"), sounds);
        assert_eq!(fs::read(root.join("film.mp4")).unwrap(), film);
    }

    #[test]
    fn hidden_subtitles_stay_hidden_with_every_sound_track_and_every_part() {
        use crate::media_stream::{MediaEntry, MediaRegistry};
        let film = include_bytes!("../tests/fixtures/sounds.mp4");
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("film.mp4"), film).unwrap();
        let _ = targets_for(&state, &root, &["film.mp4"]);
        let scanned = open_scanned_video(&state, "library", "path:film.mp4").unwrap();
        let sounds = crate::sound_tracks::list(&scanned.file, scanned.length, "mp4");
        let registry = MediaRegistry::default();
        let token = registry.register(MediaEntry {
            library_id: "library".into(),
            root: scanned.root,
            path: scanned.path,
            length: scanned.length,
            modified: scanned.modified,
            mime: "video/mp4",
            prefix: Default::default(),
            sounds: std::sync::Arc::new(sounds),
            hidden: std::sync::Arc::new(vec![(10, b"free".to_vec())]),
            whole: false,
        });
        for address in [token.clone(), format!("{token}-1")] {
            let serve = |range: Option<&str>| {
                serve_media_domain(&state, &registry, &address, range, false).body
            };
            assert_eq!(serve(None)[10..14], *b"free");
            // Cut by the edge of a part.
            assert_eq!(serve(Some("bytes=0-11"))[10..], *b"fr");
            assert_eq!(serve(Some("bytes=12-20"))[..2], *b"ee");
        }
    }

    #[test]
    fn a_webm_is_sent_whole_for_playing_only_where_the_web_view_needs_it() {
        use crate::media_stream::{
            MediaRegistry, VideoSource, CHUNK_BYTES, MAX_WHOLE_WEBM, WEBM_NEEDS_WHOLE,
        };
        let (_dir, root, state) = tag_test_library();
        let registry = MediaRegistry::default();
        let film = vec![7u8; CHUNK_BYTES as usize + 5];
        for name in ["film.webm", "film.mp4"] {
            fs::write(root.join(name), &film).unwrap();
        }
        // Holds no data on disk.
        let large = fs::File::create(root.join("large.webm")).unwrap();
        large.set_len(MAX_WHOLE_WEBM + 1).unwrap();
        let _ = targets_for(&state, &root, &["film.webm", "film.mp4", "large.webm"]);
        let prepare = |id: &str| {
            let source =
                prepare_video_domain(&state, &registry, "library", id, false, &|| false).unwrap();
            let VideoSource::Playable {
                token, only_start, ..
            } = source
            else {
                panic!("{id} should play");
            };
            (token, only_start)
        };
        let ask = |token: &str, range| {
            let answer = serve_media_domain(&state, &registry, token, range, false);
            (answer.status, answer.body.len() as u64)
        };
        let (webm, only_start) = prepare("path:film.webm");
        assert!(!only_start);
        let whole = (200, film.len() as u64);
        let part = (206, CHUNK_BYTES);
        assert_eq!(
            ask(&webm, None),
            if WEBM_NEEDS_WHOLE { whole } else { part }
        );
        assert_eq!(ask(&webm, Some("bytes=0-")), part);
        let (mp4, _) = prepare("path:film.mp4");
        assert_eq!(ask(&mp4, None), part);
        let (large, only_start) = prepare("path:large.webm");
        assert_eq!(only_start, WEBM_NEEDS_WHOLE);
        assert_eq!(ask(&large, None), part);
        let thumbnail =
            prepare_video_thumbnail_domain(&state, &registry, "library", "path:film.webm").unwrap();
        let VideoSource::Playable { token, .. } = thumbnail else {
            panic!("a card should get its picture");
        };
        assert_eq!(ask(&token, None), part);
    }

    #[test]
    fn video_preparation_registers_playable_files_and_explains_the_rest() {
        use crate::media_stream::{MediaRegistry, VideoSource};
        let (_dir, root, state) = tag_test_library();
        let registry = MediaRegistry::default();
        for name in ["clip.MP4", "talk.webm", "home.mov", "old.wmv", "tiny.avi"] {
            fs::write(root.join(name), vec![5u8; 64]).unwrap();
        }
        fs::write(root.join("empty.mp4"), b"").unwrap();
        fs::write(root.join("notes.txt"), "text").unwrap();
        fs::create_dir(root.join("Folder")).unwrap();
        let _ = targets_for(
            &state,
            &root,
            &[
                "clip.MP4",
                "talk.webm",
                "home.mov",
                "old.wmv",
                "tiny.avi",
                "empty.mp4",
                "notes.txt",
                "Folder",
            ],
        );
        let prepare =
            |id: &str| prepare_video_domain(&state, &registry, "library", id, false, &|| false);
        for (id, mime) in [
            ("path:clip.MP4", "video/mp4"),
            ("path:talk.webm", "video/webm"),
            ("path:home.mov", "video/quicktime"),
        ] {
            let VideoSource::Playable {
                token, mime_type, ..
            } = prepare(id).unwrap()
            else {
                panic!("{id} should play");
            };
            assert_eq!(mime_type, mime);
            assert!(crate::media_stream::is_token(&token), "{token}");
            assert!(!token.contains("clip"));
        }
        for (id, ext) in [("path:old.wmv", ".wmv"), ("path:tiny.avi", ".avi")] {
            let VideoSource::Unsupported { message } = prepare(id).unwrap() else {
                panic!("{id} should not play");
            };
            assert!(
                message.contains(ext) && message.contains("MP4, M4V, MOV, MKV and WebM"),
                "{message}"
            );
        }
        assert_eq!(
            prepare("path:empty.mp4").unwrap(),
            VideoSource::Unsupported {
                message: "This video file is empty.".into()
            }
        );
        assert_eq!(
            prepare("path:notes.txt").unwrap_err().message,
            "Preview unavailable for this file type"
        );
        assert_eq!(
            prepare("path:Folder").unwrap_err().message,
            "Folders and missing assets cannot be previewed"
        );
        assert_eq!(
            prepare("path:absent.mp4").unwrap_err().message,
            "Asset was absent during scan; rescan before previewing"
        );
        // A video changed since the scan is refused until the list refreshes.
        fs::write(root.join("clip.MP4"), vec![5u8; 99]).unwrap();
        assert_eq!(prepare("path:clip.MP4").unwrap_err().message, MODEL_CHANGED);
    }

    #[test]
    fn an_mkv_is_served_so_that_this_systems_web_view_can_play_it() {
        use crate::media_stream::{MediaRegistry, VideoSource, MAX_UNASKED_READ, MKV_NEEDS_INDEX};
        let sample = include_bytes!("../tests/fixtures/sample.mkv");
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("film.mkv"), sample).unwrap();
        fs::write(root.join("broken.mkv"), b"not a video").unwrap();
        let long = fs::File::create(root.join("long.mkv")).unwrap();
        long.set_len(MAX_UNASKED_READ + 1).unwrap();
        let _ = targets_for(&state, &root, &["film.mkv", "broken.mkv", "long.mkv"]);
        let registry = MediaRegistry::default();
        let prepare = |id: &str, read_all: bool| {
            prepare_video_domain(&state, &registry, "library", id, read_all, &|| false).unwrap()
        };
        let VideoSource::Playable {
            token, mime_type, ..
        } = prepare("path:film.mkv", false)
        else {
            panic!("film.mkv should play");
        };
        let served = serve_media_domain(&state, &registry, &token, None, false).body;
        assert!(served.ends_with(sample));
        let thumbnail =
            prepare_video_thumbnail_domain(&state, &registry, "library", "path:film.mkv").unwrap();
        if MKV_NEEDS_INDEX {
            assert_eq!(mime_type, "video/mp4");
            assert_eq!(&served[4..8], b"ftyp");
            // A thumbnail gets its own, shorter index without the sound.
            let VideoSource::Playable {
                token, mime_type, ..
            } = thumbnail
            else {
                panic!("film.mkv should give a thumbnail");
            };
            assert_eq!(mime_type, "video/mp4");
            let short = serve_media_domain(&state, &registry, &token, None, false).body;
            assert!(short.ends_with(sample) && short.len() < served.len());
            let broken =
                prepare_video_thumbnail_domain(&state, &registry, "library", "path:broken.mkv")
                    .unwrap();
            assert!(matches!(broken, VideoSource::Unsupported { .. }));
            assert_eq!(
                prepare("path:long.mkv", false),
                VideoSource::NeedsFullRead {
                    bytes: MAX_UNASKED_READ + 1
                }
            );
            for id in ["path:long.mkv", "path:broken.mkv"] {
                let VideoSource::Unsupported { message } = prepare(id, true) else {
                    panic!("{id} is not a video");
                };
                assert!(message.contains("damaged"), "{message}");
            }
        } else {
            assert_eq!(mime_type, "video/x-matroska");
            assert_eq!(served.len(), sample.len());
        }
        // Changed since: the index no longer fits, so nothing is served.
        fs::write(root.join("film.mkv"), [&sample[..], b"x"].concat()).unwrap();
        let gone = serve_media_domain(&state, &registry, &token, None, false);
        assert_eq!(gone.status, 410);
    }

    #[test]
    fn a_video_is_served_with_only_the_chosen_sound_and_stays_as_it_is_on_disk() {
        use crate::media_stream::{MediaRegistry, VideoSource};
        let (_dir, root, state) = tag_test_library();
        let films: [(&str, &[u8]); 2] = [
            ("film.mp4", include_bytes!("../tests/fixtures/sounds.mp4")),
            ("film.mkv", include_bytes!("../tests/fixtures/sounds.mkv")),
        ];
        for (name, film) in films {
            fs::write(root.join(name), film).unwrap();
        }
        let _ = targets_for(&state, &root, &["film.mp4", "film.mkv"]);
        let registry = MediaRegistry::default();
        for (name, film) in films {
            let id = format!("path:{name}");
            let source =
                prepare_video_domain(&state, &registry, "library", &id, false, &|| false).unwrap();
            let VideoSource::Playable { token, sounds, .. } = source else {
                panic!("{name} should play");
            };
            assert_eq!(sounds.len(), 3);
            let serve = |address: &str| serve_media_domain(&state, &registry, address, None, false);
            let plain = serve(&token);
            assert!(plain.body.ends_with(film));
            let mut seen = vec![plain.body];
            for nth in 0..3 {
                let one = serve(&format!("{token}-{nth}"));
                assert_eq!((one.status, one.body.len()), (206, seen[0].len()));
                assert!(!seen.contains(&one.body));
                seen.push(one.body);
            }
            for wrong in ["-3", "-", "-x"] {
                assert_eq!(serve(&format!("{token}{wrong}")).status, 404);
            }
            let thumbnail =
                prepare_video_thumbnail_domain(&state, &registry, "library", &id).unwrap();
            assert!(matches!(thumbnail, VideoSource::Playable { sounds, .. } if sounds.is_empty()));
            assert_eq!(fs::read(root.join(name)).unwrap(), film);
        }
    }

    #[test]
    fn a_video_larger_than_any_preview_limit_is_still_prepared_because_it_is_streamed() {
        let (_dir, root, state) = tag_test_library();
        let big = fs::File::create(root.join("long.mp4")).unwrap();
        big.set_len(5 * 1024 * 1024 * 1024).unwrap();
        let _ = targets_for(&state, &root, &["long.mp4"]);
        let registry = crate::media_stream::MediaRegistry::default();
        let token = token_of(
            prepare_video_domain(
                &state,
                &registry,
                "library",
                "path:long.mp4",
                false,
                &|| false,
            )
            .unwrap(),
        );
        let response = serve_media_domain(
            &state,
            &registry,
            &token,
            Some("bytes=4294967296-4294967299"),
            false,
        );
        assert_eq!(response.status, 206);
        assert_eq!(response.body, vec![0u8; 4]);
        assert!(response
            .headers
            .iter()
            .any(|(name, value)| *name == "Content-Range"
                && value == "bytes 4294967296-4294967299/5368709120"));
    }

    #[test]
    fn served_ranges_are_the_files_bytes_and_every_request_is_checked_again() {
        let (_dir, root, state) = tag_test_library();
        let registry = crate::media_stream::MediaRegistry::default();
        let content: Vec<u8> = (0..200u8).collect();
        fs::write(root.join("clip.mp4"), &content).unwrap();
        let _ = targets_for(&state, &root, &["clip.mp4"]);
        let token = token_of(
            prepare_video_domain(
                &state,
                &registry,
                "library",
                "path:clip.mp4",
                false,
                &|| false,
            )
            .unwrap(),
        );
        let get = |range: Option<&str>| serve_media_domain(&state, &registry, &token, range, false);
        let part = get(Some("bytes=10-19"));
        assert_eq!((part.status, part.body.as_slice()), (206, &content[10..20]));
        let tail = get(Some("bytes=-5"));
        assert_eq!((tail.status, tail.body.as_slice()), (206, &content[195..]));
        assert_eq!(get(Some("bytes=500-")).status, 416);
        let head = serve_media_domain(&state, &registry, &token, Some("bytes=0-9"), true);
        assert_eq!((head.status, head.body.len()), (206, 0));
        // Not a token this process issued, or not shaped like one.
        for bad in [
            "",
            "../clip.mp4",
            "clip.mp4",
            &"0".repeat(32),
            &token.to_uppercase(),
        ] {
            assert_eq!(
                serve_media_domain(&state, &registry, bad, None, false).status,
                404,
                "{bad:?}"
            );
        }
        // The file changed in size, then was put back but with another modification time.
        fs::write(root.join("clip.mp4"), vec![1u8; 300]).unwrap();
        assert_eq!(get(None).status, 410);
        fs::write(root.join("clip.mp4"), &content).unwrap();
        let set_back = fs::File::options()
            .write(true)
            .open(root.join("clip.mp4"))
            .unwrap();
        set_back
            .set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(3600))
            .unwrap();
        assert_eq!(
            get(None).status,
            410,
            "a different modification time is a different file"
        );
    }

    #[test]
    fn a_file_with_another_length_is_gone_even_when_its_modification_time_was_put_back() {
        let (_dir, root, state) = tag_test_library();
        let registry = crate::media_stream::MediaRegistry::default();
        fs::write(root.join("clip.mp4"), vec![3u8; 200]).unwrap();
        let _ = targets_for(&state, &root, &["clip.mp4"]);
        let token = token_of(
            prepare_video_domain(
                &state,
                &registry,
                "library",
                "path:clip.mp4",
                false,
                &|| false,
            )
            .unwrap(),
        );
        let original = fs::metadata(root.join("clip.mp4"))
            .unwrap()
            .modified()
            .unwrap();
        fs::write(root.join("clip.mp4"), vec![3u8; 300]).unwrap();
        fs::File::options()
            .write(true)
            .open(root.join("clip.mp4"))
            .unwrap()
            .set_modified(original)
            .unwrap();
        assert_eq!(
            serve_media_domain(&state, &registry, &token, None, false).status,
            410
        );
    }

    #[test]
    fn a_served_video_stops_with_the_library_the_file_or_a_replaced_link() {
        let (_dir, root, state) = tag_test_library();
        let registry = crate::media_stream::MediaRegistry::default();
        fs::write(root.join("clip.mp4"), vec![9u8; 64]).unwrap();
        fs::write(root.join("other.mp4"), vec![9u8; 64]).unwrap();
        let _ = targets_for(&state, &root, &["clip.mp4", "other.mp4"]);
        let token = token_of(
            prepare_video_domain(
                &state,
                &registry,
                "library",
                "path:clip.mp4",
                false,
                &|| false,
            )
            .unwrap(),
        );
        let other = token_of(
            prepare_video_domain(
                &state,
                &registry,
                "library",
                "path:other.mp4",
                false,
                &|| false,
            )
            .unwrap(),
        );
        assert_eq!(
            serve_media_domain(&state, &registry, &token, None, false).status,
            206
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let outside = tempdir().unwrap();
            fs::write(outside.path().join("secret.mp4"), vec![1u8; 64]).unwrap();
            fs::remove_file(root.join("other.mp4")).unwrap();
            symlink(outside.path().join("secret.mp4"), root.join("other.mp4")).unwrap();
            assert_eq!(
                serve_media_domain(&state, &registry, &other, None, false).status,
                410
            );
        }
        let _ = other;
        fs::remove_file(root.join("clip.mp4")).unwrap();
        assert_eq!(
            serve_media_domain(&state, &registry, &token, None, false).status,
            410
        );
        // Removing the library stops whatever it had prepared.
        fs::write(root.join("clip.mp4"), vec![9u8; 64]).unwrap();
        let _ = targets_for(&state, &root, &["clip.mp4"]);
        let token = token_of(
            prepare_video_domain(
                &state,
                &registry,
                "library",
                "path:clip.mp4",
                false,
                &|| false,
            )
            .unwrap(),
        );
        assert_eq!(
            serve_media_domain(&state, &registry, &token, None, false).status,
            206
        );
        super::super::remove_library_domain(&state, "library").unwrap();
        assert_eq!(
            serve_media_domain(&state, &registry, &token, None, false).status,
            410
        );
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

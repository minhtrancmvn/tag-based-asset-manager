//! Takes the latest Delete back: the items from the system Trash and their entries. Rules: `docs/design/undo-delete.md`
//! and "Undoing a Delete" in `docs/metadata-format.md`.
//!
//! The item goes first and its entry after it. If the app stops in between, or the sidecar can't be written, the copy
//! that Delete saved is still there and automatic cleanup brings the tags back from it.
//!
//! Locks as for Delete: the sidecar write lock throughout, the backend lock only for short looks.

use super::asset_move::{by_fold, has_other, refusal_of_entry, write_error, ByFold};
use super::{
    approved_edit_root, checked_folder, fresh_folder, reject_reparse_or_symlink, AppError,
    BackendState, CommandResult, RenameError,
};
use crate::file_id::{device_and_id, FileId, RootVolume};
use crate::manifest::{self, Entry};
use crate::reconcile::parent;
use crate::reconcile_apply::{read_sidecar, Sidecar, Write};
use crate::sightings::{uuid_key, Record};
use chrono::Utc;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use tauri::State;

/// One item Delete moved, with everything needed to know it again.
#[derive(Clone)]
pub(super) struct TrashedItem {
    pub(super) asset_id: String,
    pub(super) relative: String,
    /// Where it is in the Trash. Never sent to the page.
    pub(super) place: PathBuf,
    pub(super) kind: String,
    pub(super) size_bytes: Option<u64>,
    pub(super) modified_at: Option<String>,
    /// Only where IDs last.
    pub(super) file_id: Option<FileId>,
    /// The UUID of its entry in the parent folder's sidecar, also when Delete could not remove that entry.
    pub(super) metadata_id: Option<String>,
    /// The entry Delete removed.
    pub(super) entry: Option<Entry>,
}

impl TrashedItem {
    fn name(&self) -> &str {
        self.relative.rsplit('/').next().unwrap_or(&self.relative)
    }

    pub(super) fn is(&self, found: &fs::Metadata) -> bool {
        let is_file = found.is_file();
        reject_reparse_or_symlink(found).is_ok()
            && if self.kind == "file" {
                is_file
                    && self.size_bytes == Some(found.len())
                    && self.modified_at == found.modified().ok().and_then(super::system_time_string)
            } else {
                found.is_dir()
            }
            && (self.file_id.is_none() || self.file_id == device_and_id(found).1)
    }
}

/// The latest Delete that can be taken back. Only in memory.
pub(super) struct LastDelete {
    pub(super) id: String,
    pub(super) library_id: String,
    pub(super) root: PathBuf,
    pub(super) items: Vec<TrashedItem>,
}

/// What an undo did. Shape pinned by `fixtures/undo-delete-result.json`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoDeleteResult {
    /// Row IDs of items that are in their old place again.
    pub restored: Vec<String>,
    /// Row IDs of items that are still in the Trash.
    pub not_restored: Vec<String>,
    /// Those of `restored` whose tags did not come back.
    pub without_tags: Vec<String>,
    pub error: Option<AppError>,
}

pub(super) type TakeBack<'t> = dyn Fn(&Path, &Path) -> Result<(), RenameError> + 't;

#[tauri::command]
pub async fn undo_delete(
    library_id: String,
    undo_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<UndoDeleteResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        undo_delete_with(
            &state,
            &library_id,
            &undo_id,
            &crate::trash_place::take_back,
            &manifest::write_atomic,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Undo task failed: {error}")))?
}

/// An `Err` means that nothing changed.
pub(super) fn undo_delete_with(
    state: &BackendState,
    library_id: &str,
    undo_id: &str,
    take_back: &TakeBack,
    write: &Write,
) -> CommandResult<UndoDeleteResult> {
    let _sidecar_writes = state.sidecar_write_guard();
    let over = || AppError::from("This delete can no longer be undone");
    let (last_root, items) = state
        .last_delete()
        .as_ref()
        .filter(|last| last.id == undo_id && last.library_id == library_id)
        .map(|last| (last.root.clone(), last.items.clone()))
        .ok_or_else(over)?;
    let (root, used_elsewhere) = {
        let inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        let used: HashMap<String, String> = inner
            .scan_snapshots
            .get(library_id)
            .into_iter()
            .flat_map(|snapshot| snapshot.assets.values())
            .filter_map(|asset| {
                let id = asset.metadata_id.as_deref()?;
                Some((uuid_key(id), asset.relative_path.clone()))
            })
            .collect();
        (approved_edit_root(&inner, library_id)?, used)
    };
    if root != last_root {
        return Err(over());
    }
    let volume = RootVolume::read(&root);
    check(&root, &volume, &items)?;

    let guard = state
        .sightings()
        .begin_write(library_id, &root.to_string_lossy());
    let mut result = UndoDeleteResult::default();
    let mut back: Vec<&TrashedItem> = Vec::new();
    for item in &items {
        let to = root.join(&item.relative);
        if let Err(error) = take_back(&item.place, &to) {
            result.error = Some(error.into_app_error(&to));
            break;
        }
        back.push(item);
        result.restored.push(item.asset_id.clone());
    }
    let left = items[back.len()..].to_vec();
    result
        .not_restored
        .extend(left.iter().map(|item| item.asset_id.clone()));

    let mut folders: BTreeMap<&str, Vec<(&TrashedItem, &Entry)>> = BTreeMap::new();
    for item in back {
        let Some(entry) = &item.entry else { continue };
        let is_used = used_elsewhere
            .get(&uuid_key(&entry.id))
            .is_some_and(|path| *path != item.relative);
        if is_used {
            result.without_tags.push(item.asset_id.clone());
        } else {
            folders
                .entry(parent(&item.relative))
                .or_default()
                .push((item, entry));
        }
    }
    for (folder, entries) in folders {
        match put_entries_back(&root, folder, &entries, write) {
            Ok(updated_at) => {
                let records = entries.iter().map(|(item, entry)| {
                    let record = record(item, entry, folder, &updated_at);
                    (uuid_key(&entry.id), Some(record))
                });
                // This also drops the saved copy. If it can't be saved, the next scan sees the entry at its place.
                let _ = guard.finish_unit(records.collect());
            }
            Err(details) => {
                let ids = entries.iter().map(|(item, _)| item.asset_id.clone());
                result.without_tags.extend(ids);
                result
                    .error
                    .get_or_insert_with(|| write_error(folder, details));
            }
        }
    }
    if !result.restored.is_empty() {
        // Before the write guard goes, so a refresh that overlapped the changes can't be applied.
        state.note_sidecar_written();
        let mut last = state.last_delete();
        if left.is_empty() {
            *last = None;
        } else if let Some(last) = last.as_mut() {
            last.items = left;
        }
    }
    drop(guard);
    Ok(result)
}

/// Everything that can be known before anything changes.
fn check(root: &Path, volume: &RootVolume, items: &[TrashedItem]) -> CommandResult<()> {
    let mut folders: HashMap<&str, (PathBuf, ByFold, ByFold, Sidecar)> = HashMap::new();
    for item in items {
        let name = item.name();
        let found = fs::symlink_metadata(&item.place).map_err(|error| {
            let gone = error.kind() == io::ErrorKind::NotFound;
            AppError {
                details: (!gone).then(|| error.to_string()),
                ..AppError::from(if gone {
                    format!("“{name}” is no longer in Trash / Recycle Bin")
                } else {
                    format!("“{name}” can't be read in Trash / Recycle Bin")
                })
            }
        })?;
        if !item.is(&found) {
            return Err(AppError::from(format!(
                "“{name}” changed in Trash / Recycle Bin, so it can't be brought back from here"
            )));
        }
        let folder = parent(&item.relative);
        if !folders.contains_key(folder) {
            let path = checked_folder(root, folder).map_err(|error| AppError {
                details: Some(error),
                ..AppError::from(format!(
                    "The old folder “{folder}” is no longer in the library"
                ))
            })?;
            let fresh = fresh_folder(root, folder, volume)
                .map_err(|error| AppError::at_path(error, &path))?;
            let sidecar = read_sidecar(root, folder).map_err(|error| AppError {
                details: Some(error),
                ..AppError::from("The folder's metadata can't be read, so tags can't come back")
            })?;
            let keys = by_fold(sidecar.manifest.items.keys().cloned());
            folders.insert(folder, (path, by_fold(fresh.names), keys, sidecar));
        }
        let (path, names, keys, sidecar) = &folders[folder];
        let to = path.join(name);
        if has_other(names, name, |_| false) || fs::symlink_metadata(&to).is_ok() {
            return Err(AppError {
                details: Some(format!("“{name}”")),
                ..RenameError::AlreadyExists.into_app_error(&to)
            });
        }
        // The item's own entry may be there: Delete could not remove it, or another computer wrote it again.
        let is_own = |key: &str| {
            key == name
                && item.metadata_id.as_deref().is_some_and(|id| {
                    let entry = sidecar.manifest.items.get(key);
                    entry.is_some_and(|entry| uuid_key(&entry.id) == uuid_key(id))
                })
        };
        if has_other(keys, name, is_own) {
            return Err(refusal_of_entry(name));
        }
        let device = fs::symlink_metadata(path)
            .ok()
            .map(|dir| device_and_id(&dir).0);
        if device.is_some_and(|device| device != device_and_id(&found).0) {
            return Err(RenameError::OtherVolume.into_app_error(&to));
        }
    }
    Ok(())
}

/// Writes the folder's sidecar once with the entries as they were. Returns its new time.
fn put_entries_back(
    root: &Path,
    folder: &str,
    entries: &[(&TrashedItem, &Entry)],
    write: &Write,
) -> Result<String, String> {
    let Sidecar {
        bytes,
        manifest: mut metadata,
        ..
    } = read_sidecar(root, folder)?;
    let mut changed = false;
    for (item, entry) in entries {
        // One that is there already is this item's own and may be newer.
        if !metadata.items.contains_key(item.name()) {
            metadata
                .items
                .insert(item.name().to_string(), (*entry).clone());
            changed = true;
        }
    }
    if changed {
        metadata.updated_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let after = metadata.serialize()?;
        let path = checked_folder(root, folder)?.join(manifest::MANIFEST_NAME);
        write(&path, bytes.as_deref(), &after)?;
    }
    Ok(metadata.updated_at)
}

fn record(item: &TrashedItem, entry: &Entry, folder: &str, updated_at: &str) -> Record {
    Record {
        folder: folder.to_string(),
        key: item.name().to_string(),
        kind: item.kind.clone(),
        size_bytes: item.size_bytes,
        modified_at: item.modified_at.clone().filter(|_| item.kind == "file"),
        file_id: item.file_id,
        entry: entry.clone(),
        sidecar_updated_at: updated_at.to_string(),
        missing_since: None,
        displaced_since: None,
        moving_to: None,
        seen_here: true,
        no_sidecar_since: None,
    }
}

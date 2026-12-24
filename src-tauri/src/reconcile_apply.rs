//! Writes what `reconcile::plan` decided, one unit at a time. Every fact a unit depends on is read again from disk
//! right before the write, because the plan comes from a scan that is already over.
//!
//! Locks: the sidecar write lock is held for one unit, the backend lock only for short looks. The sightings lock is
//! taken by the store itself, never around a library-volume call.

use crate::backend::{
    checked_folder, fresh_folder, AppError, BackendState, FreshFolder, ScanObservations,
    ScanResult, SidecarObservation,
};
use crate::file_id::RootVolume;
use crate::manifest::{self, Entry, Manifest, ReadManifest};
use crate::reconcile::{self, item_path, parent, second, Action, Step, Target, Unit, SOON};
use crate::sightings::{
    uuid_key, Failure, Millis, Record, SavedCopy, StoredPlan, Update, WriteGuard,
};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::time::Duration;

/// A failed sidecar is tried again after this long, or once its content changes.
const RETRY_AFTER: Millis = SOON;
/// When a scan came too late to count, another one should follow this soon.
const SCAN_AGAIN: u64 = 5000;
/// Between two units, so that a user's edit waiting for the sidecar write lock gets it first.
const PAUSE: Duration = Duration::from_millis(1);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemPaths {
    pub path: String,
    /// Where a moved entry went.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tally {
    pub count: usize,
    pub first: Option<ItemPaths>,
}

impl Tally {
    fn add(&mut self, path: String, to: Option<String>) {
        self.count += 1;
        self.first.get_or_insert(ItemPaths { path, to });
    }
}

/// What a run did. The failures count folders and include those still waiting for their next try.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconcileOutcome {
    /// `done`, `nothing` or `cancelled`. A cancelled run may have changed something before it stopped.
    pub status: &'static str,
    pub moved: Tally,
    pub removed: Tally,
    pub restored: Tally,
    pub failed_writes: Tally,
    pub failed_copies: Tally,
}

pub(crate) type Write<'w> = dyn Fn(&Path, Option<&[u8]>, &[u8]) -> Result<(), String> + 'w;
pub(crate) type SaveCopies<'s> = dyn Fn(&WriteGuard, Vec<SavedCopy>) -> Result<(), String> + 's;

/// The disk and clock, replaced in tests.
pub(crate) struct Tools<'t> {
    pub(crate) clock: &'t dyn Fn() -> Millis,
    pub(crate) write: &'t Write<'t>,
    pub(crate) save: &'t SaveCopies<'t>,
}

/// Remembers a finished scan and plans from it. Returns in how many milliseconds `reconcile_missing` has something to
/// do; 0 is now. `sequence` was taken before the scan started. Call it without the backend lock.
pub(crate) fn record_scan(
    state: &BackendState,
    root_path: &str,
    sequence: u64,
    result: &ScanResult,
    seen: &ScanObservations,
    now: Millis,
) -> Option<u64> {
    let store = state.sightings();
    let library_id = &result.library_id;
    let volume = seen.volume.as_deref();
    let update = store.update(library_id, root_path, volume, sequence, |sightings| {
        reconcile::observe_and_plan(sightings, seen, result, now)
    });
    match update {
        Ok(Update::Applied(plan)) => {
            let fingerprint = |folder: &str| match seen.folders.get(folder) {
                Some(folder) => match &folder.sidecar {
                    SidecarObservation::Valid(manifest) => fingerprint(Some(manifest)),
                    _ => fingerprint(None),
                },
                None => fingerprint(None),
            };
            store.store_plan(
                library_id,
                StoredPlan {
                    plan,
                    root_path: root_path.to_string(),
                    volume: seen.volume.clone(),
                    sequence,
                    made_at: now,
                },
                fingerprint,
            )
        }
        Ok(Update::Ignored) => Some(SCAN_AGAIN),
        // Nothing was remembered, so nothing may be written either. Asking again later also keeps a failure message
        // that is still true.
        Err(_) => state
            .has_library(library_id, Path::new(root_path))
            .then_some(SOON as u64),
    }
}

/// Moves, removes and restores the entries the last scan found ready.
#[tauri::command]
pub async fn reconcile_missing(
    library_id: String,
    run_id: String,
    state: tauri::State<'_, BackendState>,
) -> Result<ReconcileOutcome, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let tools = Tools {
            clock: &|| chrono::Utc::now().timestamp_millis(),
            write: &manifest::write_atomic,
            save: &|guard, copies| guard.save_copies(copies),
        };
        reconcile_with(&state, &library_id, &run_id, &tools)
    })
    .await
    .map_err(|error| AppError::from(format!("Cleanup task failed: {error}")))?
}

pub(crate) fn reconcile_with(
    state: &BackendState,
    library_id: &str,
    run_id: &str,
    tools: &Tools,
) -> Result<ReconcileOutcome, AppError> {
    let run = state.begin_cleanup(library_id, run_id)?;
    let root = run.root.clone();
    let root_text = root.to_string_lossy();
    let store = state.sightings();
    let mut outcome = ReconcileOutcome {
        status: "nothing",
        moved: Tally::default(),
        removed: Tally::default(),
        restored: Tally::default(),
        failed_writes: Tally::default(),
        failed_copies: Tally::default(),
    };
    let mut cancelled = false;
    let plan = store.take_plan(library_id, &root_text, (tools.clock)());
    if let Some((plan, volume)) = plan {
        for (index, unit) in plan.units.iter().enumerate() {
            if index > 0 {
                std::thread::sleep(PAUSE);
            }
            if run.is_cancelled() {
                cancelled = true;
                break;
            }
            let _sidecar_writes = state.sidecar_write_guard();
            // Waiting for a user's edit may have taken a while.
            if run.is_cancelled() || !state.has_library(library_id, &root) {
                cancelled = true;
                break;
            }
            let job = Job {
                state,
                library_id,
                root: &root,
                volume: volume.as_deref(),
                tools,
            };
            for done in job.apply(unit) {
                match done {
                    Done::Moved(from, to) => outcome.moved.add(from, Some(to)),
                    Done::Removed(path) => outcome.removed.add(path, None),
                    Done::Restored(path) => outcome.restored.add(path, None),
                }
            }
        }
    }
    for failure in store.failures(library_id) {
        let tally = if failure.copy {
            &mut outcome.failed_copies
        } else {
            &mut outcome.failed_writes
        };
        tally.add(failure.folder, None);
    }
    let changed = outcome.moved.count + outcome.removed.count + outcome.restored.count > 0;
    outcome.status = match (cancelled, changed) {
        (true, _) => "cancelled",
        (false, true) => "done",
        (false, false) => "nothing",
    };
    Ok(outcome)
}

enum Done {
    Moved(String, String),
    Removed(String),
    Restored(String),
}

/// A sidecar as it is on disk, and as it should become.
pub(crate) struct Sidecar {
    pub(crate) bytes: Option<Vec<u8>>,
    pub(crate) manifest: Manifest,
    changed: bool,
}

/// An absent sidecar counts as an empty one, but not if it may exist only online.
pub(crate) fn read_sidecar(root: &Path, folder: &str) -> Result<Sidecar, String> {
    let path = checked_folder(root, folder)?;
    let (bytes, manifest) = match manifest::read(&path) {
        ReadManifest::Valid { manifest, bytes } => (Some(bytes), manifest),
        ReadManifest::Missing if !is_not_there(&path.join(manifest::MANIFEST_STAND_IN)) => {
            return Err("The metadata file is only online".into())
        }
        ReadManifest::Missing => (None, Manifest::empty()),
        ReadManifest::Blocked { .. } => return Err("Metadata can't be read".into()),
    };
    Ok(Sidecar {
        bytes,
        manifest,
        changed: false,
    })
}

/// What one unit reads and changes. A folder that can't be read stops the action that needs it.
struct Fresh<'a> {
    root: &'a Path,
    volume: RootVolume,
    folders: HashMap<String, FreshFolder>,
    sidecars: BTreeMap<String, Sidecar>,
}

impl Fresh<'_> {
    fn folder(&mut self, folder: &str) -> Option<&FreshFolder> {
        if !self.folders.contains_key(folder) {
            let fresh = fresh_folder(self.root, folder, &self.volume).ok()?;
            self.folders.insert(folder.to_string(), fresh);
        }
        self.folders.get(folder)
    }

    fn sidecar(&mut self, folder: &str) -> Option<&mut Sidecar> {
        if !self.sidecars.contains_key(folder) {
            let sidecar = read_sidecar(self.root, folder).ok()?;
            self.sidecars.insert(folder.to_string(), sidecar);
        }
        self.sidecars.get_mut(folder)
    }

    fn entry(&mut self, folder: &str, key: &str) -> Option<Entry> {
        self.sidecar(folder)?.manifest.items.get(key).cloned()
    }

    /// The entry is still exactly the planned one.
    fn holds(&mut self, record: &Record) -> bool {
        self.entry(&record.folder, &record.key).as_ref() == Some(&record.entry)
    }

    /// Compares exact names, so a change of letter case counts as gone.
    fn name_is_gone(&mut self, record: &Record) -> bool {
        self.folder(&record.folder)
            .is_some_and(|folder| !folder.names.contains(&record.key))
    }

    /// The target is still the item the scan saw.
    fn is_same_item(&mut self, target: &Target) -> bool {
        let path = item_path(&target.folder, &target.key);
        let name = path.rsplit('/').next().unwrap_or_default().to_string();
        let Some(folder) = self.folder(parent(&path)) else {
            return false;
        };
        let Some((item, id)) = folder.items.get(&name) else {
            return false;
        };
        item.kind == target.kind
            && if target.file_id.is_some() && target.ids_are_lasting {
                *id == target.file_id
            } else {
                item.size_bytes == target.size_bytes
                    && (item.kind != "file"
                        || second(&item.modified_at) == second(&target.modified_at))
            }
    }

    /// No metadata of its own, also not in the other place a folder's entry can be.
    fn is_untagged(&mut self, target: &Target) -> bool {
        let path = item_path(&target.folder, &target.key);
        let mut places = vec![(target.folder.clone(), target.key.clone())];
        if target.kind == "folder" {
            let name = path.rsplit('/').next().unwrap_or_default();
            places.push((parent(&path).to_string(), name.to_string()));
            places.push((path.clone(), ".".to_string()));
        }
        places.iter().all(|(folder, key)| {
            self.sidecar(folder)
                .is_some_and(|sidecar| !sidecar.manifest.items.contains_key(key))
        })
    }

    fn take(&mut self, record: &Record) {
        if let Some(sidecar) = self.sidecars.get_mut(&record.folder) {
            sidecar.manifest.items.remove(&record.key);
            sidecar.changed = true;
        }
    }

    /// Automatic writes keep `updatedAt`, so two computers write the same bytes. A new sidecar takes the latest one
    /// among its entries.
    fn put(&mut self, target: &Target, entry: &Entry, updated_at: &str) {
        let Some(sidecar) = self.sidecars.get_mut(&target.folder) else {
            return;
        };
        let manifest = &mut sidecar.manifest;
        if sidecar.bytes.is_none() {
            let time = |text: &str| chrono::DateTime::parse_from_rfc3339(text).ok();
            if manifest.items.is_empty()
                || (time(updated_at), updated_at)
                    > (time(&manifest.updated_at), &manifest.updated_at)
            {
                manifest.updated_at = updated_at.to_string();
            }
        }
        manifest.items.insert(target.key.clone(), entry.clone());
        sidecar.changed = true;
    }

    fn updated_at(&mut self, folder: &str) -> String {
        let sidecar = self.sidecar(folder);
        sidecar.map_or_else(String::new, |sidecar| sidecar.manifest.updated_at.clone())
    }
}

/// The system itself says "not found", not "access denied" or a timeout.
fn is_not_there(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
}

/// The content of a sidecar, for telling whether it changed since a write failed.
pub(crate) fn fingerprint(manifest: Option<&Manifest>) -> String {
    manifest::revision(&manifest)
}

struct Job<'a> {
    state: &'a BackendState,
    library_id: &'a str,
    root: &'a Path,
    volume: Option<&'a str>,
    tools: &'a Tools<'a>,
}

/// What an action needs once the sidecars are written.
#[derive(Default)]
struct Pending {
    done: Vec<Done>,
    copies: Vec<SavedCopy>,
    /// Entries on their way to another sidecar.
    moves: Vec<(String, (String, String))>,
    records: BTreeMap<String, Option<Record>>,
}

impl Job<'_> {
    /// The caller holds the sidecar write lock.
    fn apply(&self, unit: &Unit) -> Vec<Done> {
        let volume = RootVolume::read(self.root);
        if volume.identity.as_deref() != self.volume {
            return Vec::new();
        }
        let mut fresh = Fresh {
            root: self.root,
            volume,
            folders: HashMap::new(),
            sidecars: BTreeMap::new(),
        };
        if self.is_waiting(unit, &mut fresh) {
            return Vec::new();
        }
        let mut pending = Pending::default();
        for action in &unit.actions {
            self.prepare(action, &mut fresh, &mut pending);
        }
        if pending.done.is_empty() {
            return Vec::new();
        }
        self.write(&fresh, pending)
    }

    /// A folder whose last write failed is left alone until its sidecar changes or the wait is over.
    fn is_waiting(&self, unit: &Unit, fresh: &mut Fresh) -> bool {
        let now = (self.tools.clock)();
        let folders = unit.folders();
        let failures = self.state.sightings().failures(self.library_id);
        failures.iter().any(|failure| {
            folders.contains(failure.folder.as_str())
                && now < failure.retry_at
                && fresh
                    .sidecar(&failure.folder)
                    .is_none_or(|sidecar| failure.fingerprint == content(sidecar))
        })
    }

    /// Checks one action against the disk and changes the sidecars in memory. An action whose facts no longer hold
    /// is left out; the next scan plans again.
    fn prepare(&self, action: &Action, fresh: &mut Fresh, pending: &mut Pending) {
        match action {
            Action::Move(step) => {
                if fresh.holds(&step.record)
                    && fresh.name_is_gone(&step.record)
                    && fresh.is_same_item(&step.to)
                    && fresh.is_untagged(&step.to)
                {
                    follow(std::slice::from_ref(step), fresh, pending);
                }
            }
            Action::Regroup(steps) => {
                // A target may hold the entry of another member, which moves on in the same write.
                let is_member = |target: &Target| {
                    steps.iter().any(|step| {
                        step.record.folder == target.folder && step.record.key == target.key
                    })
                };
                let agrees = steps.iter().all(|step| {
                    fresh.holds(&step.record)
                        && fresh.is_same_item(&step.to)
                        && (is_member(&step.to) || fresh.is_untagged(&step.to))
                });
                if agrees {
                    follow(steps, fresh, pending);
                }
            }
            Action::Remove { uuid, record } => {
                if fresh.holds(record) && self.is_really_absent(record, fresh) {
                    fresh.take(record);
                    pending.copies.push(self.copy(record));
                    pending.records.insert(uuid.clone(), None);
                    let path = item_path(&record.folder, &record.key);
                    pending.done.push(Done::Removed(path));
                }
            }
            Action::Restore { uuid, copy, to } => {
                let in_use = fresh.sidecar(&to.folder).is_none_or(|sidecar| {
                    let entries = sidecar.manifest.items.values();
                    entries
                        .into_iter()
                        .any(|entry| uuid_key(&entry.id) == *uuid)
                });
                if !in_use && fresh.is_same_item(to) && fresh.is_untagged(to) {
                    let entry = &copy.record.entry;
                    fresh.put(to, entry, &copy.record.sidecar_updated_at);
                    let updated_at = fresh.updated_at(&to.folder);
                    let record = seen_at(to, entry, updated_at);
                    pending.records.insert(uuid.clone(), Some(record));
                    let path = item_path(&to.folder, &to.key);
                    pending.done.push(Done::Restored(path));
                }
            }
            Action::FinishMove(step) => {
                let Step { uuid, record, to } = step;
                if fresh.holds(record)
                    && fresh.entry(&to.folder, &to.key).as_ref() == Some(&record.entry)
                    && fresh.name_is_gone(record)
                    && fresh.is_same_item(to)
                {
                    fresh.take(record);
                    pending.copies.push(self.copy(record));
                    let updated_at = fresh.updated_at(&to.folder);
                    let moved = seen_at(to, &record.entry, updated_at);
                    pending.records.insert(uuid.clone(), Some(moved));
                    pending.done.push(moved_paths(step));
                }
            }
        }
    }

    fn copy(&self, record: &Record) -> SavedCopy {
        SavedCopy {
            record: record.clone(),
            removed_at: (self.tools.clock)(),
            back_since: None,
        }
    }

    fn is_really_absent(&self, record: &Record, fresh: &mut Fresh) -> bool {
        let stand_in = format!(".{}.icloud", record.key);
        let Some(folder) = fresh.folder(&record.folder) else {
            return false;
        };
        !folder.names.contains(&record.key)
            && !folder.names.contains(&stand_in)
            && is_not_there(&folder.path.join(&record.key))
    }

    /// Saves the copies, then writes the sidecars, then the new records. After a stop or failure anywhere, each
    /// entry is still in a sidecar or in a saved copy.
    fn write(&self, fresh: &Fresh, pending: Pending) -> Vec<Done> {
        let store = self.state.sightings();
        let guard = store.begin_write(self.library_id, &self.root.to_string_lossy());
        let changed = fresh.sidecars.iter().filter(|(_, sidecar)| sidecar.changed);
        let mut changed: Vec<_> = changed.collect();
        // Between two folders the destination comes first, so the entry is never nowhere. The moves are noted before,
        // so the next scan knows them if the second write doesn't happen.
        let destination = pending.moves.first().map(|(_, (folder, _))| folder.clone());
        if let Some(destination) = destination {
            changed.sort_by_key(|(folder, _)| **folder != destination);
        }
        let noted = pending.moves.is_empty() || guard.begin_moves(pending.moves).is_ok();
        let saved = pending.copies.is_empty() || (self.tools.save)(&guard, pending.copies).is_ok();
        if !noted || !saved {
            for (folder, sidecar) in changed {
                self.note_failure(folder, sidecar, true);
            }
            return Vec::new();
        }
        let mut wrote = false;
        let mut failed = false;
        for (folder, sidecar) in changed {
            let result = checked_folder(self.root, folder).and_then(|path| {
                let bytes = sidecar.manifest.serialize()?;
                let path = path.join(manifest::MANIFEST_NAME);
                (self.tools.write)(&path, sidecar.bytes.as_deref(), &bytes)
            });
            if result.is_err() {
                self.note_failure(folder, sidecar, false);
                failed = true;
                break;
            }
            wrote = true;
            store.note_failure(self.library_id, folder, None);
        }
        if wrote {
            self.state.note_sidecar_written();
        }
        if failed {
            return Vec::new();
        }
        // If this can't be saved, the next scan finds the entries at their new places by itself.
        let _ = guard.finish_unit(pending.records);
        pending.done
    }

    fn note_failure(&self, folder: &str, sidecar: &Sidecar, copy: bool) {
        // The planned content is in memory; what counts is what is still on disk.
        let on_disk = sidecar.bytes.as_deref().map(Manifest::parse);
        let failure = Failure {
            folder: folder.to_string(),
            fingerprint: fingerprint(on_disk.and_then(Result::ok).as_ref()),
            copy,
            retry_at: (self.tools.clock)() + RETRY_AFTER,
        };
        let store = self.state.sightings();
        store.note_failure(self.library_id, folder, Some(failure));
    }
}

fn content(sidecar: &Sidecar) -> String {
    fingerprint(sidecar.bytes.as_ref().map(|_| &sidecar.manifest))
}

/// Moves the entries of all steps at once: first out of every old place, then into every new one.
fn follow(steps: &[Step], fresh: &mut Fresh, pending: &mut Pending) {
    let times: Vec<String> = steps
        .iter()
        .map(|step| fresh.updated_at(&step.record.folder))
        .collect();
    for step in steps {
        fresh.take(&step.record);
    }
    for (step, updated_at) in steps.iter().zip(&times) {
        fresh.put(&step.to, &step.record.entry, updated_at);
    }
    for step in steps {
        let updated_at = fresh.updated_at(&step.to.folder);
        let record = seen_at(&step.to, &step.record.entry, updated_at);
        pending.records.insert(step.uuid.clone(), Some(record));
        pending.done.push(moved_paths(step));
        if step.record.folder != step.to.folder {
            let to = (step.to.folder.clone(), step.to.key.clone());
            pending.moves.push((step.uuid.clone(), to));
        }
    }
}

fn moved_paths(step: &Step) -> Done {
    Done::Moved(
        item_path(&step.record.folder, &step.record.key),
        item_path(&step.to.folder, &step.to.key),
    )
}

fn seen_at(target: &Target, entry: &Entry, sidecar_updated_at: String) -> Record {
    Record {
        folder: target.folder.clone(),
        key: target.key.clone(),
        kind: target.kind.clone(),
        size_bytes: target.size_bytes,
        modified_at: target.modified_at.clone().filter(|_| target.kind == "file"),
        file_id: target.file_id.filter(|_| target.ids_are_lasting),
        entry: entry.clone(),
        sidecar_updated_at,
        missing_since: None,
        displaced_since: None,
        moving_to: None,
        seen_here: true,
        no_sidecar_since: None,
    }
}

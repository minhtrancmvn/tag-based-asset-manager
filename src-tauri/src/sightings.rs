//! What this computer last saw of each tagged item, saved per library in the app's own data folder.
//!
//! A scan compares the library with these records to tell a renamed file from a deleted one. The file also keeps
//! removed entries for 30 days. It never leaves this computer, is never written inside a library, and is deleted
//! with the library's registration. Losing it is safe: nothing happens until items have been seen again.
//!
//! The lock here is held for one load, change and save. Never take it with the backend lock held, and never make a
//! library-volume call inside `update`'s closure.

use crate::file_id::FileId;
use crate::manifest::{self, Entry};
use crate::reconcile::{Plan, Unit};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use uuid::Uuid;

const VERSION: u32 = 1;
/// A larger file is neither read nor written.
const MAX_BYTES: u64 = 256 * 1024 * 1024;
const FOLDER: &str = "sightings";
const TEMPORARY: &str = ".sightings-";

/// Milliseconds since 1970, UTC.
pub(crate) type Millis = i64;

/// One tagged item: where its entry is and what the item looked like when it was last seen there.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Record {
    /// The folder whose sidecar holds the entry, relative to the library root (`.` for the root).
    pub(crate) folder: String,
    /// The entry's key in that sidecar: a name, or `.` for the folder itself.
    pub(crate) key: String,
    /// `file` or `folder`.
    pub(crate) kind: String,
    pub(crate) size_bytes: Option<u64>,
    pub(crate) modified_at: Option<String>,
    /// Only from a folder with lasting IDs, on the volume in `Sightings::volume`.
    pub(crate) file_id: Option<FileId>,
    /// The whole entry, unknown fields included.
    pub(crate) entry: Entry,
    /// The sidecar's `updatedAt`, for a sidecar that has to be created again.
    pub(crate) sidecar_updated_at: String,
    /// When the item was first found missing.
    pub(crate) missing_since: Option<Millis>,
    /// When another entry's item was first found under this name.
    pub(crate) displaced_since: Option<Millis>,
    /// Folder and key of a move between two sidecars this app is writing. Still set only if the move stopped halfway.
    pub(crate) moving_to: Option<(String, String)>,
    /// Whether the item was ever seen at this place on this computer.
    pub(crate) seen_here: bool,
    /// When the sidecar was first found gone while the item was still there.
    pub(crate) no_sidecar_since: Option<Millis>,
}

/// A removed entry, kept so it can come back with its item.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedCopy {
    pub(crate) record: Record,
    pub(crate) removed_at: Millis,
    /// When an item was first seen again at the old path.
    pub(crate) back_since: Option<Millis>,
}

/// The key of an entry's record and copy. Sidecars may spell the same UUID in several ways.
pub(crate) fn uuid_key(id: &str) -> String {
    Uuid::parse_str(id).map_or_else(|_| id.to_lowercase(), |uuid| uuid.to_string())
}

/// Everything remembered about one library. Records and copies are keyed by `uuid_key`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Sightings {
    /// The volume the file IDs belong to.
    pub(crate) volume: Option<String>,
    /// False until a complete scan was recorded; every file that scan finds counts as old.
    pub(crate) learned: bool,
    pub(crate) records: BTreeMap<String, Record>,
    /// `path_hash` of each file and folder, and when something was first seen there. 0 means old: it was there
    /// before this app, or it has metadata, so it still counts as old if the metadata goes away.
    pub(crate) first_seen: BTreeMap<u64, Millis>,
    pub(crate) copies: BTreeMap<String, SavedCopy>,
}

impl Sightings {
    /// File IDs of another volume mean nothing here, so they are dropped and learned again. A missing item can't be
    /// learned again, and without its ID a renamed one looks deleted, so its entry waits until the item is seen.
    fn bind_volume(&mut self, volume: Option<&str>) {
        if self.volume.as_deref() == volume {
            return;
        }
        self.volume = volume.map(str::to_string);
        for record in self.records.values_mut() {
            if record.file_id.take().is_some() && record.missing_since.is_some() {
                record.missing_since = None;
                record.seen_here = false;
            }
        }
        for copy in self.copies.values_mut() {
            copy.record.file_id = None;
        }
    }
}

/// A path in `first_seen`, so the file doesn't list the names of untagged files.
pub(crate) fn path_hash(relative_path: &str) -> u64 {
    // FNV-1a. A scan hashes every path, and the number must be the same in every version of the app.
    relative_path
        .bytes()
        .fold(0xcbf2_9ce4_8422_2325, |hash: u64, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
        })
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedFile {
    version: u32,
    library_id: String,
    root_path: String,
    sightings: Sightings,
}

/// What became of a scan's update.
#[derive(Debug, PartialEq)]
pub(crate) enum Update<T> {
    Applied(T),
    /// The scan may describe the library as it was before a newer scan or a sidecar write. Scan again.
    Ignored,
}

#[derive(Default)]
struct LibraryState {
    /// The newest scan applied.
    applied: u64,
    /// Taken when the last sidecar write finished; scans that started earlier are out of date.
    written: u64,
    /// Sidecar writes under way.
    writing: usize,
    deleted: bool,
    plan: Option<StoredPlan>,
    failures: Vec<Failure>,
    /// The file as last read or written, so an unchanged one isn't parsed again.
    parsed: Option<(Vec<u8>, SavedFile)>,
}

/// What a scan found ready or due, and which scan that was.
pub(crate) struct StoredPlan {
    pub(crate) plan: Plan,
    pub(crate) root_path: String,
    pub(crate) volume: Option<String>,
    pub(crate) sequence: u64,
    pub(crate) made_at: Millis,
}

/// A sidecar or copy that couldn't be written. In memory only.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Failure {
    pub(crate) folder: String,
    /// The sidecar's content at that time; the write is tried again early if it changes.
    pub(crate) fingerprint: String,
    /// The copy could not be saved, so the sidecar was not touched.
    pub(crate) copy: bool,
    pub(crate) retry_at: Millis,
}

/// A plan older than this is not used.
const PLAN_LIFE: Millis = 60 * 1000;

#[derive(Clone)]
pub(crate) struct SightingsStore {
    dir: PathBuf,
    /// `MAX_BYTES`, or less in tests.
    max_bytes: u64,
    sequence: Arc<AtomicU64>,
    libraries: Arc<Mutex<HashMap<String, LibraryState>>>,
}

impl SightingsStore {
    /// `app_data` is the folder holding the settings file.
    pub(crate) fn new(app_data: &Path) -> Self {
        Self {
            dir: app_data.join(FOLDER),
            max_bytes: MAX_BYTES,
            sequence: Arc::default(),
            libraries: Arc::default(),
        }
    }

    /// Numbers a scan. Take it before the scan reads anything.
    pub(crate) fn next_sequence(&self) -> u64 {
        self.sequence.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Applies a finished scan: loads, changes and saves under one lock. Nothing is written when nothing changed.
    /// An error means nothing was saved and the scan doesn't count as applied.
    pub(crate) fn update<T>(
        &self,
        library_id: &str,
        root_path: &str,
        volume: Option<&str>,
        sequence: u64,
        change: impl FnOnce(&mut Sightings) -> T,
    ) -> Result<Update<T>, String> {
        let mut libraries = self.lock();
        let state = libraries.entry(library_id.to_string()).or_default();
        if state.writing > 0 || sequence < state.applied || sequence < state.written {
            return Ok(Update::Ignored);
        }
        let result = self.change(state, library_id, root_path, |sightings| {
            sightings.bind_volume(volume);
            change(sightings)
        })?;
        state.applied = sequence;
        Ok(Update::Applied(result))
    }

    /// Keeps the plan of the scan that was applied last, and returns when something in it is due: 0 for now. A
    /// folder whose write failed isn't due before its next try. `fingerprint` gives a sidecar's current content.
    pub(crate) fn store_plan(
        &self,
        library_id: &str,
        stored: StoredPlan,
        fingerprint: impl Fn(&str) -> String,
    ) -> Option<u64> {
        let (plan, now) = (&stored.plan, stored.made_at);
        let mut libraries = self.lock();
        let state = libraries.get_mut(library_id)?;
        if state.applied != stored.sequence || state.deleted {
            return None;
        }
        let folders: BTreeSet<&str> = plan.units.iter().flat_map(Unit::folders).collect();
        state.failures.retain(|failure| {
            folders.contains(failure.folder.as_str())
                && failure.fingerprint == fingerprint(&failure.folder)
        });
        let waiting = plan.units.iter().map(|unit| {
            let folders = unit.folders();
            let failures = state.failures.iter();
            let failures = failures.filter(|failure| folders.contains(failure.folder.as_str()));
            let retry_at = failures.map(|failure| failure.retry_at).max();
            retry_at.map_or(0, |at| u64::try_from(at - now).unwrap_or(0))
        });
        let due = waiting.chain(plan.later_ms).min();
        state.plan = Some(stored);
        due
    }

    /// Hands out the stored plan once, with the identity of its volume. Only the plan of the newest applied scan
    /// counts, and only for a minute.
    pub(crate) fn take_plan(
        &self,
        library_id: &str,
        root_path: &str,
        now: Millis,
    ) -> Option<(Plan, Option<String>)> {
        let mut libraries = self.lock();
        let state = libraries.get_mut(library_id)?;
        let stored = state.plan.take()?;
        (stored.sequence == state.applied
            && stored.root_path == root_path
            && !state.deleted
            && (0..PLAN_LIFE).contains(&(now - stored.made_at)))
        .then_some((stored.plan, stored.volume))
    }

    pub(crate) fn failures(&self, library_id: &str) -> Vec<Failure> {
        let libraries = self.lock();
        let state = libraries.get(library_id);
        state.map_or_else(Vec::new, |state| state.failures.clone())
    }

    /// Replaces what is known about the folder; `None` after a write that worked.
    pub(crate) fn note_failure(&self, library_id: &str, folder: &str, failure: Option<Failure>) {
        let mut libraries = self.lock();
        let state = libraries.entry(library_id.to_string()).or_default();
        state.failures.retain(|failure| failure.folder != folder);
        state.failures.extend(failure);
    }

    /// Marks a sidecar write as under way until the guard is dropped, so no scan that overlaps it is applied.
    pub(crate) fn begin_write(&self, library_id: &str, root_path: &str) -> WriteGuard {
        self.lock()
            .entry(library_id.to_string())
            .or_default()
            .writing += 1;
        WriteGuard {
            store: self.clone(),
            library_id: library_id.to_string(),
            root_path: root_path.to_string(),
        }
    }

    /// Drops the record and the copy of an entry the user removed or connected to another file. A scan already running
    /// can't bring them back.
    pub(crate) fn forget(
        &self,
        library_id: &str,
        root_path: &str,
        uuid: &str,
    ) -> Result<(), String> {
        self.forget_all(library_id, root_path, &[uuid])
    }

    /// [`Self::forget`] for several entries, saved once.
    pub(crate) fn forget_all(
        &self,
        library_id: &str,
        root_path: &str,
        uuids: &[&str],
    ) -> Result<(), String> {
        let mut libraries = self.lock();
        let state = libraries.entry(library_id.to_string()).or_default();
        state.written = self.next_sequence();
        self.change(state, library_id, root_path, |sightings| {
            for uuid in uuids {
                sightings.records.remove(&uuid_key(uuid));
                sightings.copies.remove(&uuid_key(uuid));
            }
        })
    }

    /// Deletes what a crash or a failed `delete` left behind: temporary files, and files of libraries that are no
    /// longer in the app. Only for the start of the app, before anything is saved.
    pub(crate) fn sweep(&self, library_ids: &[String]) {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return;
        };
        let known: BTreeSet<PathBuf> = library_ids.iter().map(|id| self.file_for(id)).collect();
        for path in entries.flatten().map(|entry| entry.path()) {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            let is_temporary = name.starts_with(TEMPORARY) && name.ends_with(".tmp");
            if is_temporary || (name.ends_with(".json") && !known.contains(&path)) {
                let _ = fs::remove_file(&path);
            }
        }
    }

    /// Deletes a removed library's file and refuses any save for it still on its way. If the file can't be deleted
    /// now, `sweep` does it at the next start.
    pub(crate) fn delete(&self, library_id: &str) {
        let mut libraries = self.lock();
        libraries.entry(library_id.to_string()).or_default().deleted = true;
        let _ = fs::remove_file(self.file_for(library_id));
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, LibraryState>> {
        // Every save replaces the file whole, so a panic elsewhere leaves nothing half done.
        self.libraries
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// The file for a library. Named by a hash of the ID, so no ID text ever becomes part of a path.
    fn file_for(&self, library_id: &str) -> PathBuf {
        let digest = Sha256::digest(library_id.as_bytes());
        self.dir.join(format!("{digest:x}.json"))
    }

    /// `state` proves the lock is held.
    fn change<T>(
        &self,
        state: &mut LibraryState,
        library_id: &str,
        root_path: &str,
        change: impl FnOnce(&mut Sightings) -> T,
    ) -> Result<T, String> {
        if state.deleted {
            return Err("The library was removed from the app".into());
        }
        let before = self.read(library_id)?;
        let parsed = state.parsed.take();
        let sightings = match (parsed, before.as_deref()) {
            (Some((bytes, file)), Some(before))
                if bytes == before && file.root_path == root_path =>
            {
                Some(file.sightings)
            }
            (_, Some(before)) => parse(before, library_id, root_path),
            (_, None) => None,
        };
        let mut file = SavedFile {
            version: VERSION,
            library_id: library_id.to_string(),
            root_path: root_path.to_string(),
            sightings: sightings.unwrap_or_default(),
        };
        let result = change(&mut file.sightings);
        let after = serde_json::to_vec(&file).map_err(|error| error.to_string())?;
        if before.as_ref() != Some(&after) {
            self.write(library_id, &after)?;
        }
        state.parsed = Some((after, file));
        Ok(result)
    }

    /// `None` if there is no usable file. A file that exists but can't be read right now is an error, because
    /// replacing it would lose the saved copies.
    fn read(&self, library_id: &str) -> Result<Option<Vec<u8>>, String> {
        let path = self.file_for(library_id);
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        if !metadata.is_file() || metadata.len() > self.max_bytes {
            return Ok(None);
        }
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        fs::File::open(&path)
            .and_then(|file| file.take(self.max_bytes).read_to_end(&mut bytes))
            .map_err(|error| error.to_string())?;
        Ok(Some(bytes))
    }

    fn write(&self, library_id: &str, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() as u64 > self.max_bytes {
            return Err("Too much to remember for this library".into());
        }
        fs::create_dir_all(&self.dir).map_err(|error| error.to_string())?;
        let temp = self.dir.join(format!("{TEMPORARY}{}.tmp", Uuid::new_v4()));
        let written = (|| {
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)?;
            out.write_all(bytes)?;
            out.sync_all()
        })()
        .map_err(|error: std::io::Error| error.to_string())
        // A sidecar is written next, so a saved copy must outlast a power cut from here on.
        .and_then(|()| manifest::replace(&temp, &self.file_for(library_id)));
        if written.is_err() {
            let _ = fs::remove_file(&temp);
        } else if let Ok(dir) = fs::File::open(&self.dir) {
            let _ = dir.sync_all();
        }
        written
    }
}

/// A damaged file, another version, another library or another root counts as empty.
fn parse(bytes: &[u8], library_id: &str, root_path: &str) -> Option<Sightings> {
    let file: SavedFile = serde_json::from_slice(bytes).ok()?;
    (file.version == VERSION && file.library_id == library_id && file.root_path == root_path)
        .then_some(file.sightings)
}

/// A sidecar write under way. The saves here belong to that write, so no newer scan can make them void.
pub(crate) struct WriteGuard {
    store: SightingsStore,
    library_id: String,
    root_path: String,
}

impl WriteGuard {
    /// Saves entries about to be removed. Only `Ok` means they are on disk; otherwise don't remove anything.
    /// Their records stay until `finish_unit`.
    pub(crate) fn save_copies(&self, copies: Vec<SavedCopy>) -> Result<(), String> {
        self.change(|sightings| {
            for copy in copies {
                sightings
                    .copies
                    .insert(uuid_key(&copy.record.entry.id), copy);
            }
        })
    }

    /// Notes where entries are about to be moved, so a move that stops halfway can be told from a copied folder.
    pub(crate) fn begin_moves(&self, moves: Vec<(String, (String, String))>) -> Result<(), String> {
        self.change(|sightings| {
            for (uuid, to) in moves {
                if let Some(record) = sightings.records.get_mut(&uuid_key(&uuid)) {
                    record.moving_to = Some(to);
                }
            }
        })
    }

    /// The same for a move the user asked for, before the item itself moves. The records hold what is known about the
    /// items right now, so the move can also be finished when no scan has recorded them yet.
    pub(crate) fn begin_user_moves(
        &self,
        volume: Option<&str>,
        records: Vec<Record>,
    ) -> Result<(), String> {
        self.change(|sightings| {
            sightings.bind_volume(volume);
            for record in records {
                sightings.records.insert(uuid_key(&record.entry.id), record);
            }
        })
    }

    /// Takes back `begin_moves` for entries that stay where they are.
    pub(crate) fn cancel_moves(&self, uuids: &[String]) -> Result<(), String> {
        if uuids.is_empty() {
            return Ok(());
        }
        self.change(|sightings| {
            for uuid in uuids {
                if let Some(record) = sightings.records.get_mut(uuid) {
                    record.moving_to = None;
                }
            }
        })
    }

    /// Records what was written, by UUID: a record at its new place, which ends its copy, or `None` for an entry
    /// that is gone, which leaves its copy.
    pub(crate) fn finish_unit(
        &self,
        changes: BTreeMap<String, Option<Record>>,
    ) -> Result<(), String> {
        self.change(|sightings| {
            for (uuid, record) in changes {
                let uuid = uuid_key(&uuid);
                if let Some(record) = record {
                    sightings.copies.remove(&uuid);
                    sightings.records.insert(uuid, record);
                } else {
                    sightings.records.remove(&uuid);
                }
            }
        })
    }

    fn change(&self, change: impl FnOnce(&mut Sightings)) -> Result<(), String> {
        let mut libraries = self.store.lock();
        let state = libraries.entry(self.library_id.clone()).or_default();
        self.store
            .change(state, &self.library_id, &self.root_path, change)
    }
}

impl Drop for WriteGuard {
    fn drop(&mut self) {
        let mut libraries = self.store.lock();
        let state = libraries.entry(self.library_id.clone()).or_default();
        state.writing = state.writing.saturating_sub(1);
        state.written = self.store.next_sequence();
    }
}

#[cfg(test)]
#[path = "sightings_tests.rs"]
mod tests;

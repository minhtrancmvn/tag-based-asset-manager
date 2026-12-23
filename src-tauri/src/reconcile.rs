//! Decides what happened to tagged items that are no longer where their entry says: renamed, moved, deleted, or
//! back again. See `docs/design/missing-entry-cleanup.md`.
//!
//! `observe` brings the saved sightings up to date with a scan, and `plan` decides what to write. Both are pure
//! functions: no clock, no disk.
#![cfg_attr(not(test), allow(dead_code))]

use crate::backend::{Asset, ScanObservations, ScanResult, SidecarObservation};
use crate::file_id::FileId;
use crate::manifest::Entry;
use crate::sightings::{path_hash, uuid_key, Millis, Record, SavedCopy, Sightings};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const SECOND: Millis = 1000;
const MINUTE: Millis = 60 * SECOND;
const DAY: Millis = 24 * 60 * 60 * 1000;
/// How long copies and records without a sidecar are kept.
const KEEP: Millis = 30 * DAY;
/// How long both the loss and the target must have been known before an entry moves.
const SETTLE: Millis = 5 * SECOND;
/// The same if the target folder has no sidecar, because its own may still be syncing.
const SETTLE_WITHOUT_SIDECAR: Millis = 60 * SECOND;
/// How long an item must be missing before its entry is removed.
const REMOVE_AFTER: Millis = 60 * SECOND;
const REMOVE_AFTER_WITHOUT_ID: Millis = 7 * DAY;
/// How far apart a loss and an arrival may be to have something to do with each other.
const RELATED: Millis = 10 * MINUTE;
/// A wait longer than this is left to the regular checks.
const SOON: Millis = 5 * MINUTE;

/// An entry in a sidecar that was read.
#[derive(Clone, Copy)]
struct Found<'a> {
    folder: &'a str,
    key: &'a str,
    entry: &'a Entry,
    updated_at: &'a str,
}

/// Whether a scan saw something at a path.
#[derive(Clone, Copy)]
enum Presence<'a> {
    Item(&'a Asset),
    Absent,
    /// Its folder was not listed, or the name belongs to something the scanner skips, such as a link.
    Unknown,
}

enum FolderState {
    Listed,
    Gone,
    Unknown,
}

/// One scan, indexed the way the rules ask.
struct View<'a> {
    seen: &'a ScanObservations,
    items: HashMap<&'a str, &'a Asset>,
    paths_by_id: HashMap<FileId, Vec<&'a str>>,
    entries: BTreeMap<String, Vec<Found<'a>>>,
}

impl<'a> View<'a> {
    fn new(seen: &'a ScanObservations, result: &'a ScanResult) -> Self {
        let mut paths_by_id: HashMap<FileId, Vec<&str>> = HashMap::new();
        for (path, id) in &seen.file_ids {
            paths_by_id.entry(*id).or_default().push(path);
        }
        let mut entries: BTreeMap<String, Vec<Found>> = BTreeMap::new();
        for (folder, state) in &seen.folders {
            if let SidecarObservation::Valid(manifest) = &state.sidecar {
                for (key, entry) in &manifest.items {
                    entries.entry(uuid_key(&entry.id)).or_default().push(Found {
                        folder,
                        key,
                        entry,
                        updated_at: &manifest.updated_at,
                    });
                }
            }
        }
        Self {
            seen,
            items: result
                .assets
                .iter()
                .filter(|asset| asset.status != "missing")
                .map(|asset| (asset.relative_path.as_str(), asset))
                .collect(),
            paths_by_id,
            entries,
        }
    }

    fn folder(&self, folder: &str) -> FolderState {
        if let Some(state) = self.seen.folders.get(folder) {
            return if state.listed {
                FolderState::Listed
            } else {
                FolderState::Unknown
            };
        }
        if folder == "." {
            return FolderState::Unknown;
        }
        // It has no row. That means it is gone only if the folder above it could be listed.
        match self.folder(parent(folder)) {
            FolderState::Listed => FolderState::Gone,
            state => state,
        }
    }

    fn at(&self, folder: &str, key: &str) -> Presence<'a> {
        let path = item_path(folder, key);
        if let Some(item) = self.items.get(path.as_str()) {
            return Presence::Item(item);
        }
        match self.folder(folder) {
            FolderState::Unknown => Presence::Unknown,
            FolderState::Gone => Presence::Absent,
            FolderState::Listed => {
                let named = self
                    .seen
                    .folders
                    .get(folder)
                    .is_some_and(|state| state.names.contains(key));
                if named {
                    Presence::Unknown
                } else {
                    Presence::Absent
                }
            }
        }
    }

    /// The item's ID, if IDs last in the folder that holds it.
    fn lasting_id(&self, path: &str) -> Option<FileId> {
        let folder = self.seen.folders.get(parent(path))?;
        folder
            .ids_are_lasting
            .then(|| self.seen.file_ids.get(path).copied())
            .flatten()
    }

    /// Whether any path counts as the recorded item. Backups under another extension and sync caches don't.
    fn id_is_somewhere(&self, record: &Record) -> bool {
        let Some(id) = record.file_id else {
            return false;
        };
        let old_path = item_path(&record.folder, &record.key);
        self.paths_by_id
            .get(&id)
            .into_iter()
            .flatten()
            .any(|path| !in_dot_folder(path) && same_extension(path, &old_path, &record.kind))
    }

    /// Whether the item at the copy's old path can take the entry back. `None` if the scan couldn't tell.
    fn can_return(&self, uuid: &str, copy: &SavedCopy) -> Option<bool> {
        let record = &copy.record;
        let item = match self.at(&record.folder, &record.key) {
            Presence::Item(item) => item,
            Presence::Absent => return Some(false),
            Presence::Unknown => return None,
        };
        if self.entries.contains_key(uuid) || item.kind != record.kind {
            return Some(false);
        }
        match self.seen.folders.get(&record.folder)?.sidecar {
            SidecarObservation::Blocked | SidecarObservation::NotRead => None,
            SidecarObservation::Valid(_) | SidecarObservation::Absent => {
                Some(has_no_metadata(item))
            }
        }
    }
}

/// `folder/key`, or the folder itself for `.`.
fn item_path(folder: &str, key: &str) -> String {
    match (folder, key) {
        (folder, ".") => folder.to_string(),
        (".", key) => key.to_string(),
        (folder, key) => format!("{folder}/{key}"),
    }
}

/// The folder that holds `path`, `.` for the library root.
fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or(".", |(folder, _)| folder)
}

/// Sync clients keep deleted files in such folders.
fn in_dot_folder(path: &str) -> bool {
    path != "." && path.split('/').any(|part| part.starts_with('.'))
}

fn extension(path: &str) -> Option<String> {
    std::path::Path::new(path)
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
}

/// Folder names have no extension to compare.
fn same_extension(path: &str, other: &str, kind: &str) -> bool {
    kind != "file" || extension(path) == extension(other)
}

/// Not even an entry without tags.
fn has_no_metadata(item: &Asset) -> bool {
    item.metadata_id.is_none() && item.metadata_state == "none"
}

/// Brings the sightings up to date with a finished scan. After an incomplete one, only copies and records without a
/// sidecar are looked at.
pub(crate) fn observe(
    sightings: &mut Sightings,
    seen: &ScanObservations,
    result: &ScanResult,
    now: Millis,
) {
    let view = View::new(seen, result);
    turn_back_times(sightings, now);
    sightings.copies.retain(|uuid, copy| {
        match view.at(&copy.record.folder, &copy.record.key) {
            Presence::Item(_) => {
                copy.back_since.get_or_insert(now);
            }
            Presence::Absent => copy.back_since = None,
            Presence::Unknown => {}
        }
        // An item that is back in time keeps its copy until the restore is written. One that can't be judged
        // because of a read problem may be such an item.
        now - copy.removed_at < KEEP || view.can_return(uuid, copy).unwrap_or(true)
    });
    sightings.records.retain(|_, record| {
        record
            .no_sidecar_since
            .is_none_or(|since| now - since < KEEP)
    });
    if !seen.complete {
        return;
    }
    observe_paths(sightings, &view, now);
    observe_entries(sightings, &view, now);
    sightings.learned = true;
}

/// A clock set backwards would otherwise stretch or void the waits.
fn turn_back_times(sightings: &mut Sightings, now: Millis) {
    let clamp = |time: &mut Option<Millis>| *time = time.map(|time| time.min(now));
    let records = sightings.records.values_mut();
    let copies = sightings.copies.values_mut().map(|copy| {
        copy.removed_at = copy.removed_at.min(now);
        clamp(&mut copy.back_since);
        &mut copy.record
    });
    for record in records.chain(copies) {
        clamp(&mut record.missing_since);
        clamp(&mut record.no_sidecar_since);
    }
    for time in sightings.first_seen.values_mut() {
        *time = (*time).min(now);
    }
}

/// Forgets paths that are gone, so an item that appears there later is new.
fn observe_paths(sightings: &mut Sightings, view: &View, now: Millis) {
    let before = std::mem::take(&mut sightings.first_seen);
    let first_seen_now = if sightings.learned { now } else { 0 };
    sightings.first_seen = view
        .items
        .values()
        .filter(|item| !in_dot_folder(&item.relative_path))
        .map(|item| {
            let hash = path_hash(&item.relative_path);
            let first_seen = if has_no_metadata(item) {
                before.get(&hash).copied().unwrap_or(first_seen_now)
            } else {
                0
            };
            (hash, first_seen)
        })
        .collect();
}

fn observe_entries(sightings: &mut Sightings, view: &View, now: Millis) {
    // Which entry each ID was recorded for, before this scan changes anything.
    let mut owners: HashMap<FileId, Vec<String>> = HashMap::new();
    for (uuid, record) in &sightings.records {
        if let (Some(id), true) = (record.file_id, view.entries.contains_key(uuid)) {
            owners.entry(id).or_default().push(uuid.clone());
        }
    }
    let regrouped: BTreeSet<String> = groups(sightings, view)
        .into_iter()
        .flatten()
        .map(|(uuid, _)| uuid)
        .collect();
    let uuids: BTreeSet<String> = view
        .entries
        .keys()
        .chain(sightings.records.keys())
        .cloned()
        .collect();
    for uuid in uuids {
        let places = view.entries.get(&uuid).map_or(&[][..], Vec::as_slice);
        let mut outside = places.iter().filter(|place| !in_dot_folder(place.folder));
        match (outside.next(), places.len()) {
            (Some(place), 1) => {
                let id = view.lasting_id(&item_path(place.folder, place.key));
                let displaced = regrouped.contains(&uuid)
                    || id
                        .filter(|id| {
                            let record = sightings.records.get(&uuid);
                            record.is_none_or(|record| record.file_id != Some(*id))
                        })
                        .and_then(|id| owners.get(&id))
                        .is_some_and(|owners| owners.iter().any(|owner| *owner != uuid));
                observe_place(sightings, view, displaced, &uuid, *place, now);
            }
            // In two places: a copied folder, or a move that stopped halfway. Nothing here can tell.
            (Some(_), _) => {}
            (None, _) => observe_lost_entry(sightings, view, &uuid, now),
        }
    }
}

/// The entry is in exactly one sidecar. `displaced` means that the item there belongs to another entry, or that
/// this entry's own item now has the name of another one.
fn observe_place(
    sightings: &mut Sightings,
    view: &View,
    displaced: bool,
    uuid: &str,
    place: Found,
    now: Millis,
) {
    // With a record, the removal was never written. Without one, the entry had gone and came back.
    let had_copy = sightings.copies.remove(uuid).is_some();
    let path = item_path(place.folder, place.key);
    let presence = view.at(place.folder, place.key);
    let id = view.lasting_id(&path);
    let Some(record) = sightings.records.get_mut(uuid) else {
        let record = match presence {
            Presence::Item(item) => Some(present(place, item, id)),
            // Without a copy it was never seen on this computer.
            _ => had_copy.then(|| not_seen_here(place)),
        };
        if let Some(record) = record {
            sightings.records.insert(uuid.to_string(), record);
        }
        return;
    };
    let same_place = record.folder == place.folder && record.key == place.key;
    let same_id = id.is_some() && id == record.file_id;
    if !same_place {
        // Another computer moved the entry. Its sidecar can arrive here before the files do.
        let follow = same_id || (!view.id_is_somewhere(record) && !displaced);
        if follow {
            *record = match presence {
                Presence::Item(item) => present(place, item, id),
                _ => Record {
                    kind: record.kind.clone(),
                    ..not_seen_here(place)
                },
            };
        }
        return;
    }
    match presence {
        Presence::Item(item) if !displaced => {
            *record = present(place, item, id);
            return;
        }
        // What is known about a displaced item stays.
        Presence::Item(_) | Presence::Absent => {
            if record.seen_here {
                record.missing_since.get_or_insert(now);
            }
        }
        Presence::Unknown => {}
    }
    record.entry = place.entry.clone();
    record.sidecar_updated_at = place.updated_at.to_string();
    record.no_sidecar_since = None;
}

/// The entry is in no sidecar that counts.
fn observe_lost_entry(sightings: &mut Sightings, view: &View, uuid: &str, now: Millis) {
    let Some(record) = sightings.records.get_mut(uuid) else {
        return;
    };
    let folder_is_gone = match view.folder(&record.folder) {
        FolderState::Unknown => return,
        FolderState::Gone => true,
        FolderState::Listed => {
            let sidecar = view.seen.folders.get(&record.folder);
            match sidecar.map(|folder| &folder.sidecar) {
                Some(SidecarObservation::Absent) => false,
                Some(SidecarObservation::Valid(_)) => {
                    sightings.records.remove(uuid);
                    return;
                }
                _ => return,
            }
        }
    };
    let absent = match view.at(&record.folder, &record.key) {
        Presence::Item(_) => false,
        Presence::Absent => true,
        Presence::Unknown => return,
    };
    if !folder_is_gone && !absent {
        // Someone removed the tags on purpose, or sync is replacing the sidecar.
        record.no_sidecar_since.get_or_insert(now);
    } else if record.no_sidecar_since.is_none() {
        // The files were moved out first, so this may be a move whose tags can follow.
        if let Some(record) = sightings.records.remove(uuid) {
            sightings.copies.insert(
                uuid.to_string(),
                SavedCopy {
                    record,
                    removed_at: now,
                    back_since: None,
                },
            );
        }
    }
}

fn present(place: Found, item: &Asset, id: Option<FileId>) -> Record {
    Record {
        kind: item.kind.clone(),
        size_bytes: item.size_bytes,
        // A folder's own time changes with every file in it and is never compared.
        modified_at: item.modified_at.clone().filter(|_| item.kind == "file"),
        file_id: id,
        seen_here: true,
        ..not_seen_here(place)
    }
}

/// No move, regrouping or removal until the item is seen at this place.
fn not_seen_here(place: Found) -> Record {
    Record {
        folder: place.folder.to_string(),
        key: place.key.to_string(),
        kind: if place.key == "." { "folder" } else { "file" }.into(),
        size_bytes: None,
        modified_at: None,
        file_id: None,
        entry: place.entry.clone(),
        sidecar_updated_at: place.updated_at.to_string(),
        missing_since: None,
        seen_here: false,
        no_sidecar_since: None,
    }
}

/// An item that gets an entry, as the scan saw it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Target {
    /// Where the entry goes: the folder of the sidecar and the key in it.
    pub(crate) folder: String,
    pub(crate) key: String,
    pub(crate) kind: String,
    pub(crate) file_id: Option<FileId>,
    pub(crate) ids_are_lasting: bool,
    pub(crate) size_bytes: Option<u64>,
    pub(crate) modified_at: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Step {
    pub(crate) uuid: String,
    pub(crate) record: Record,
    pub(crate) to: Target,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Action {
    Move(Step),
    /// Swapped or renumbered names in one folder: all steps or none.
    Regroup(Vec<Step>),
    Remove {
        uuid: String,
        record: Record,
    },
    Restore {
        uuid: String,
        copy: SavedCopy,
        to: Target,
    },
    /// The entry is already at `to`; only the one at the record's place is left to remove.
    FinishMove(Step),
}

/// Everything ready for one sidecar, or one move between two.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Unit {
    pub(crate) actions: Vec<Action>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Plan {
    pub(crate) units: Vec<Unit>,
    /// 0 if something is ready, the shortest wait if something will be soon, otherwise `None`.
    pub(crate) next_due_ms: Option<u64>,
}

/// Where an entry should go, if the scan shows it clearly.
enum Match<'a> {
    One(&'a Asset),
    /// The item is nowhere, and nothing looks like it.
    None,
    /// Several candidates, or one that can't be used. The entry stays Missing.
    Unclear,
}

/// Size and extension.
type Look = (u64, Option<String>);

/// Untagged files that arrived since the app began watching this library.
#[derive(Default)]
struct Arrivals<'a> {
    by_look: HashMap<Look, Vec<(&'a Asset, Millis)>>,
    by_folder: HashMap<(&'a str, Option<String>), Vec<Millis>>,
}

impl<'a> Arrivals<'a> {
    fn new(sightings: &Sightings, view: &View<'a>) -> Self {
        let mut arrivals = Self::default();
        for (path, item) in &view.items {
            if item.kind != "file" || !has_no_metadata(item) || in_dot_folder(path) {
                continue;
            }
            let Some(time) = sightings.first_seen.get(&path_hash(path)) else {
                continue;
            };
            if *time == 0 {
                continue;
            }
            let extension = extension(path);
            arrivals
                .by_folder
                .entry((parent(path), extension.clone()))
                .or_default()
                .push(*time);
            if let Some(size) = item.size_bytes.filter(|size| *size > 0) {
                arrivals
                    .by_look
                    .entry((size, extension))
                    .or_default()
                    .push((item, *time));
            }
        }
        arrivals
    }

    fn lookalikes(&self, record: &Record, lost_at: Millis) -> Vec<&'a Asset> {
        let look = (
            record.size_bytes.unwrap_or(0),
            extension(&item_path(&record.folder, &record.key)),
        );
        let candidates = self.by_look.get(&look).into_iter().flatten();
        candidates
            .filter(|(item, time)| *time >= lost_at - RELATED && looks_like(record, item))
            .map(|(item, _)| *item)
            .collect()
    }

    /// An untagged file of the same type came to the folder around the time of the loss. It may be the same file,
    /// edited and renamed.
    fn may_be_edited(&self, record: &Record, lost_at: Millis) -> bool {
        let key = (record.folder.as_str(), extension(&record.key));
        self.by_folder
            .get(&key)
            .into_iter()
            .flatten()
            .any(|time| (time - lost_at).abs() <= RELATED)
    }
}

/// Size, time to the second and extension. Never true for folders and empty files.
fn looks_like(record: &Record, item: &Asset) -> bool {
    let second = |time: &Option<String>| {
        let time = chrono::DateTime::parse_from_rfc3339(time.as_deref()?).ok()?;
        Some(time.timestamp())
    };
    let modified = second(&record.modified_at);
    record.kind == "file"
        && item.kind == "file"
        && record.size_bytes.is_some_and(|size| size > 0)
        && record.size_bytes == item.size_bytes
        && modified.is_some()
        && modified == second(&item.modified_at)
        && extension(&item.relative_path) == extension(&record.key)
}

impl<'a> View<'a> {
    /// Paths with the record's ID, without those in sync caches.
    fn id_paths(&self, record: &Record) -> Vec<&'a str> {
        let paths = record.file_id.and_then(|id| self.paths_by_id.get(&id));
        let paths = paths.into_iter().flatten().copied();
        paths.filter(|path| !in_dot_folder(path)).collect()
    }

    /// The only item with the record's ID, if it is of the same kind and type.
    fn same_item(&self, record: &Record) -> Option<&'a Asset> {
        let paths = self.id_paths(record);
        let [path] = paths.as_slice() else {
            return None;
        };
        let item = self.items.get(path).copied()?;
        let old_path = item_path(&record.folder, &record.key);
        (item.kind == record.kind && same_extension(path, &old_path, &record.kind)).then_some(item)
    }

    fn find(&self, arrivals: &Arrivals<'a>, record: &Record, lost_at: Millis) -> Match<'a> {
        if !self.id_paths(record).is_empty() {
            return match self.same_item(record) {
                Some(item) if has_no_metadata(item) => Match::One(item),
                _ => Match::Unclear,
            };
        }
        match arrivals.lookalikes(record, lost_at).as_slice() {
            [] => Match::None,
            [item] => Match::One(item),
            _ => Match::Unclear,
        }
    }

    /// The entry of a folder that kept its own tags goes back into that folder.
    fn target(&self, item: &Asset, own_key: bool) -> Target {
        let path = item.relative_path.as_str();
        let (folder, key) = if own_key {
            (path, ".")
        } else {
            (parent(path), item.name.as_str())
        };
        Target {
            folder: folder.to_string(),
            key: key.to_string(),
            kind: item.kind.clone(),
            file_id: self.seen.file_ids.get(path).copied(),
            ids_are_lasting: self
                .seen
                .folders
                .get(parent(path))
                .is_some_and(|folder| folder.ids_are_lasting),
            size_bytes: item.size_bytes,
            modified_at: item.modified_at.clone(),
        }
    }

    fn settle(&self, target: &Target) -> Millis {
        let folder = self.seen.folders.get(&target.folder);
        match folder.map(|folder| &folder.sidecar) {
            Some(SidecarObservation::Valid(_)) => SETTLE,
            _ => SETTLE_WITHOUT_SIDECAR,
        }
    }
}

/// An entry that is where its record says, was seen there, and may be acted on.
fn settled_record<'r>(sightings: &'r Sightings, view: &View, uuid: &str) -> Option<&'r Record> {
    let record = sightings.records.get(uuid)?;
    let [place] = view.entries.get(uuid)?.as_slice() else {
        return None;
    };
    (record.seen_here
        && record.folder == place.folder
        && record.key == place.key
        && !in_dot_folder(place.folder)
        && !in_dot_folder(&item_path(place.folder, place.key)))
    .then_some(record)
}

/// Swapped or renumbered names: every entry of a group with the item it follows. Each entry's item has the name of
/// the next one; the last one closes the circle or has a name without metadata. Only groups that can be followed
/// as a whole are returned.
fn groups<'a>(sightings: &Sightings, view: &View<'a>) -> Vec<Vec<(String, &'a Asset)>> {
    let mut entry_at: HashMap<String, Vec<&str>> = HashMap::new();
    for (uuid, places) in &view.entries {
        for place in places {
            let path = item_path(place.folder, place.key);
            entry_at.entry(path).or_default().push(uuid);
        }
    }
    // Where each entry's item is now, if it is under another name in the same folder.
    let mut moved: BTreeMap<&str, &Asset> = BTreeMap::new();
    let mut claims: HashMap<&str, usize> = HashMap::new();
    for uuid in view.entries.keys() {
        let Some(record) = settled_record(sightings, view, uuid) else {
            continue;
        };
        let Some(item) = view.same_item(record) else {
            continue;
        };
        let path = item.relative_path.as_str();
        *claims.entry(path).or_default() += 1;
        if record.key != "."
            && parent(path) == record.folder
            && path != item_path(&record.folder, &record.key)
        {
            moved.insert(uuid, item);
        }
    }
    let next = |uuid: &str| -> Option<&str> {
        let path = moved.get(uuid)?.relative_path.as_str();
        match entry_at.get(path)?.as_slice() {
            [next] => Some(*next),
            _ => None,
        }
    };
    let followed: BTreeSet<&str> = moved.keys().filter_map(|uuid| next(uuid)).collect();
    let mut groups = Vec::new();
    let mut done: BTreeSet<&str> = BTreeSet::new();
    // Rows start at an entry whose name no other entry's item took. What is left after them are circles.
    let starts = moved.keys().filter(|uuid| !followed.contains(*uuid));
    for start in starts.chain(moved.keys()) {
        let mut group = Vec::new();
        let mut current = Some(*start);
        let mut complete = true;
        while let Some(uuid) = current {
            let Some(item) = moved.get(uuid) else {
                // The next entry's own item isn't clearly somewhere else in this folder.
                complete = false;
                break;
            };
            if !done.insert(uuid) {
                // Back at the start of a circle, or already handled.
                complete &= uuid == *start && !group.is_empty();
                break;
            }
            let path = item.relative_path.as_str();
            complete &= claims.get(path) == Some(&1);
            group.push((uuid.to_string(), *item));
            current = next(uuid);
            if current.is_none() {
                complete &= has_no_metadata(item);
            }
        }
        if complete && group.len() > 1 {
            groups.push(group);
        }
    }
    groups
}

/// An action with the path it wants and the time it may happen.
struct Candidate {
    action: Action,
    wants: Vec<String>,
    ready_at: Millis,
}

/// Decides what can be written now. After an incomplete scan that is only an entry going back to an item at its old
/// path.
pub(crate) fn plan(
    sightings: &Sightings,
    seen: &ScanObservations,
    result: &ScanResult,
    now: Millis,
) -> Plan {
    let view = View::new(seen, result);
    let mut candidates = Vec::new();
    let mut unclaimed = Vec::new();
    if seen.complete {
        let arrivals = Arrivals::new(sightings, &view);
        plan_groups(sightings, &view, now, &mut candidates);
        for uuid in view.entries.keys() {
            plan_missing(sightings, &view, &arrivals, uuid, now, &mut candidates);
            candidates.extend(finish_move(sightings, &view, uuid, now));
        }
        for (uuid, copy) in &sightings.copies {
            candidates.extend(plan_return(sightings, &view, &arrivals, uuid, copy, now));
        }
    }
    let wanted: BTreeSet<String> = candidates
        .iter()
        .flat_map(|candidate| candidate.wants.iter().cloned())
        .collect();
    // An item known to belong to one entry is never given to another just because of its name.
    for candidate in same_path_returns(sightings, &view, &candidates, now) {
        if !wanted.contains(&candidate.wants[0]) {
            unclaimed.push(candidate);
        }
    }
    candidates.extend(unclaimed);
    assemble(candidates, now)
}

fn first_seen(sightings: &Sightings, item: &Asset, now: Millis) -> Millis {
    let hash = path_hash(&item.relative_path);
    sightings.first_seen.get(&hash).copied().unwrap_or(now)
}

fn plan_groups(sightings: &Sightings, view: &View, now: Millis, candidates: &mut Vec<Candidate>) {
    for group in groups(sightings, view) {
        let mut ready_at = 0;
        let mut steps = Vec::new();
        let mut wants = Vec::new();
        for (uuid, item) in group {
            let Some(record) = sightings.records.get(&uuid) else {
                continue;
            };
            let known = record.missing_since.unwrap_or(now);
            ready_at = ready_at.max(known + SETTLE);
            if has_no_metadata(item) {
                ready_at = ready_at.max(first_seen(sightings, item, now) + SETTLE);
            }
            wants.push(item.relative_path.clone());
            steps.push(Step {
                uuid,
                record: record.clone(),
                to: view.target(item, false),
            });
        }
        candidates.push(Candidate {
            action: Action::Regroup(steps),
            wants,
            ready_at,
        });
    }
}

/// A move or a removal for an entry whose item is gone from its place.
fn plan_missing(
    sightings: &Sightings,
    view: &View,
    arrivals: &Arrivals,
    uuid: &str,
    now: Millis,
    candidates: &mut Vec<Candidate>,
) {
    let Some(record) = settled_record(sightings, view, uuid) else {
        return;
    };
    let absent = matches!(view.at(&record.folder, &record.key), Presence::Absent);
    let Some(lost_at) = record.missing_since.filter(|_| absent) else {
        return;
    };
    match view.find(arrivals, record, lost_at) {
        Match::One(item) => {
            let to = view.target(item, record.key == ".");
            let known = lost_at.max(first_seen(sightings, item, now));
            candidates.push(Candidate {
                ready_at: known + view.settle(&to),
                wants: vec![item.relative_path.clone()],
                action: Action::Move(Step {
                    uuid: uuid.to_string(),
                    record: record.clone(),
                    to,
                }),
            });
        }
        Match::None if may_be_removed(view, arrivals, record, lost_at) => {
            let wait = if record.file_id.is_some() {
                REMOVE_AFTER
            } else {
                REMOVE_AFTER_WITHOUT_ID
            };
            candidates.push(Candidate {
                action: Action::Remove {
                    uuid: uuid.to_string(),
                    record: record.clone(),
                },
                wants: Vec::new(),
                ready_at: lost_at + wait,
            });
        }
        Match::None | Match::Unclear => {}
    }
}

fn may_be_removed(view: &View, arrivals: &Arrivals, record: &Record, lost_at: Millis) -> bool {
    // A folder held by its parent may only be unticked in a sync client.
    let is_file = record.kind == "file";
    // macOS 13 and older show an online-only iCloud file under this name.
    let stand_in = format!(".{}.icloud", record.key);
    let has_stand_in = view
        .seen
        .folders
        .get(&record.folder)
        .is_none_or(|folder| folder.names.contains(&stand_in));
    is_file && !has_stand_in && !arrivals.may_be_edited(record, lost_at)
}

/// The app stopped between the two writes of a move.
fn finish_move(sightings: &Sightings, view: &View, uuid: &str, now: Millis) -> Option<Candidate> {
    let record = sightings.records.get(uuid)?;
    let [one, two] = view.entries.get(uuid)?.as_slice() else {
        return None;
    };
    let is_source = |place: &Found| place.folder == record.folder && place.key == record.key;
    let (source, destination) = if is_source(one) {
        (one, two)
    } else {
        (two, one)
    };
    let paths = [source, destination].map(|place| item_path(place.folder, place.key));
    if !record.seen_here
        || !is_source(source)
        || source.entry != destination.entry
        || paths.iter().any(|path| in_dot_folder(path))
        || !matches!(view.at(source.folder, source.key), Presence::Absent)
    {
        return None;
    }
    let Presence::Item(item) = view.at(destination.folder, destination.key) else {
        return None;
    };
    let matches = if view.id_paths(record).is_empty() {
        looks_like(record, item)
    } else {
        view.same_item(record)
            .is_some_and(|same| same.relative_path == item.relative_path)
    };
    matches.then(|| Candidate {
        action: Action::FinishMove(Step {
            uuid: uuid.to_string(),
            record: Record {
                entry: source.entry.clone(),
                sidecar_updated_at: source.updated_at.to_string(),
                ..record.clone()
            },
            to: view.target(item, destination.key == "."),
        }),
        wants: Vec::new(),
        ready_at: now,
    })
}

/// A copy whose item was found by its ID or its look.
fn plan_return(
    sightings: &Sightings,
    view: &View,
    arrivals: &Arrivals,
    uuid: &str,
    copy: &SavedCopy,
    now: Millis,
) -> Option<Candidate> {
    if view.entries.contains_key(uuid) || now - copy.removed_at >= KEEP {
        return None;
    }
    let lost_at = copy.record.missing_since.unwrap_or(copy.removed_at);
    let Match::One(item) = view.find(arrivals, &copy.record, lost_at) else {
        return None;
    };
    let to = view.target(item, copy.record.key == ".");
    let known = copy.removed_at.max(first_seen(sightings, item, now));
    Some(Candidate {
        ready_at: known + view.settle(&to),
        wants: vec![item.relative_path.clone()],
        action: Action::Restore {
            uuid: uuid.to_string(),
            copy: copy.clone(),
            to,
        },
    })
}

/// Copies whose old path has an item again. If several were removed there, the item's ID or look decides, and
/// otherwise the latest removal.
fn same_path_returns(
    sightings: &Sightings,
    view: &View,
    planned: &[Candidate],
    now: Millis,
) -> Vec<Candidate> {
    let planned: BTreeSet<&str> = planned
        .iter()
        .filter_map(|candidate| match &candidate.action {
            Action::Restore { uuid, .. } => Some(uuid.as_str()),
            _ => None,
        })
        .collect();
    struct Best<'b> {
        rank: (bool, bool, Millis),
        uuid: &'b str,
        copy: &'b SavedCopy,
        item: &'b Asset,
    }
    let mut best: BTreeMap<String, Best> = BTreeMap::new();
    for (uuid, copy) in &sightings.copies {
        let record = &copy.record;
        if planned.contains(uuid.as_str()) || view.can_return(uuid, copy) != Some(true) {
            continue;
        }
        let Presence::Item(item) = view.at(&record.folder, &record.key) else {
            continue;
        };
        let id = view.seen.file_ids.get(&item.relative_path).copied();
        let rank = (
            id.is_some() && id == record.file_id,
            looks_like(record, item),
            copy.removed_at,
        );
        let path = item_path(&record.folder, &record.key);
        if best.get(&path).is_none_or(|other| rank > other.rank) {
            let better = Best {
                rank,
                uuid,
                copy,
                item,
            };
            best.insert(path, better);
        }
    }
    best.into_iter()
        .map(
            |(
                path,
                Best {
                    uuid, copy, item, ..
                },
            )| {
                let to = view.target(item, copy.record.key == ".");
                let known = copy.removed_at.max(copy.back_since.unwrap_or(now));
                Candidate {
                    ready_at: known + view.settle(&to),
                    wants: vec![path],
                    action: Action::Restore {
                        uuid: uuid.to_string(),
                        copy: copy.clone(),
                        to,
                    },
                }
            },
        )
        .collect()
}

/// Drops every action that wants an item another one wants too, and sorts the rest by sidecar.
fn assemble(candidates: Vec<Candidate>, now: Millis) -> Plan {
    let mut wanted: HashMap<String, usize> = HashMap::new();
    for path in candidates.iter().flat_map(|candidate| &candidate.wants) {
        *wanted.entry(path.clone()).or_default() += 1;
    }
    let mut between = Vec::new();
    let mut within: BTreeMap<String, Vec<Action>> = BTreeMap::new();
    let mut next_due: Option<Millis> = None;
    for candidate in candidates {
        if candidate.wants.iter().any(|path| wanted[path] > 1) {
            continue;
        }
        let wait = (candidate.ready_at - now).max(0);
        next_due = Some(next_due.map_or(wait, |due| due.min(wait)));
        if wait > 0 {
            continue;
        }
        let folder = match &candidate.action {
            Action::Move(step) if step.record.folder != step.to.folder => None,
            Action::FinishMove(step) if step.record.folder != step.to.folder => None,
            Action::Move(step) | Action::FinishMove(step) => Some(&step.record.folder),
            Action::Regroup(steps) => steps.first().map(|step| &step.record.folder),
            Action::Remove { record, .. } => Some(&record.folder),
            Action::Restore { to, .. } => Some(&to.folder),
        };
        match folder.cloned() {
            Some(folder) => within.entry(folder).or_default().push(candidate.action),
            None => between.push(Unit {
                actions: vec![candidate.action],
            }),
        }
    }
    let within = within.into_values().map(|actions| Unit { actions });
    Plan {
        units: between.into_iter().chain(within).collect(),
        next_due_ms: next_due
            .filter(|wait| *wait <= SOON)
            .and_then(|wait| u64::try_from(wait).ok()),
    }
}

#[cfg(test)]
#[path = "reconcile_tests.rs"]
mod tests;

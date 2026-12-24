use super::*;
use crate::backend::{FolderObservation, ScanIssue};
use crate::manifest::Manifest;
use crate::sightings::{SightingsStore, Update};

fn observe(sightings: &mut Sightings, seen: &ScanObservations, result: &ScanResult, now: Millis) {
    super::observe(sightings, &View::new(seen, result), now);
}

fn plan(sightings: &Sightings, seen: &ScanObservations, result: &ScanResult, now: Millis) -> Plan {
    super::plan(sightings, &View::new(seen, result), now)
}

const T0: Millis = 1_800_000_000_000;

fn uuid(entry: u8) -> String {
    format!("{entry:08}-1111-4111-8111-111111111111")
}

#[derive(Clone)]
struct File {
    id: u64,
    size: u64,
    modified: String,
}

/// A library as a scan would see it, without a disk.
#[derive(Clone)]
struct World {
    /// Folder path to its ID.
    folders: BTreeMap<String, u64>,
    files: BTreeMap<String, File>,
    sidecars: BTreeMap<String, BTreeMap<String, Entry>>,
    updated_at: BTreeMap<String, String>,
    blocked: BTreeSet<String>,
    unlisted: BTreeSet<String>,
    lasting: bool,
    ids_missing: bool,
    next_id: u64,
}

impl World {
    fn new() -> Self {
        Self {
            folders: BTreeMap::from([(".".into(), 1)]),
            files: BTreeMap::new(),
            sidecars: BTreeMap::new(),
            updated_at: BTreeMap::new(),
            blocked: BTreeSet::new(),
            unlisted: BTreeSet::new(),
            lasting: true,
            ids_missing: false,
            next_id: 100,
        }
    }

    fn new_id(&mut self) -> u64 {
        self.next_id += 1;
        self.next_id
    }

    fn folder(&mut self, path: &str) {
        if !self.folders.contains_key(path) {
            let id = self.new_id();
            self.folders.insert(path.into(), id);
            self.folder(parent(path));
        }
    }

    /// A file with its own ID, size and time.
    fn file(&mut self, path: &str) {
        self.folder(parent(path));
        let id = self.new_id();
        let file = File {
            id,
            size: id,
            modified: format!("2026-12-01T00:{:02}:{:02}.000Z", id / 60 % 60, id % 60),
        };
        self.files.insert(path.into(), file);
    }

    fn entry(&mut self, folder: &str, key: &str, number: u8) {
        self.folder(folder);
        let entry = Entry {
            id: uuid(number),
            tags: vec![format!("tag:{number}")],
            notes: Some(format!("note {number}")),
            extra: BTreeMap::from([("futureField".into(), serde_json::json!(number))]),
        };
        self.sidecars
            .entry(folder.into())
            .or_default()
            .insert(key.into(), entry);
    }

    /// A file with an entry for it in its folder's sidecar.
    fn tagged(&mut self, path: &str, number: u8) {
        self.file(path);
        let key = path.rsplit('/').next().unwrap().to_string();
        self.entry(parent(path), &key, number);
    }

    fn untag(&mut self, folder: &str, key: &str) -> Entry {
        let sidecar = self.sidecars.get_mut(folder).unwrap();
        sidecar.remove(key).unwrap()
    }

    /// Moves only the entry, as a sidecar from another computer does.
    fn move_entry(&mut self, from: (&str, &str), to: (&str, &str)) {
        let entry = self.untag(from.0, from.1);
        self.folder(to.0);
        let sidecar = self.sidecars.entry(to.0.into()).or_default();
        sidecar.insert(to.1.into(), entry);
    }

    fn rename(&mut self, from: &str, to: &str) {
        self.folder(parent(to));
        let file = self.files.remove(from).unwrap();
        self.files.insert(to.into(), file);
    }

    fn delete(&mut self, path: &str) {
        self.files.remove(path).unwrap();
    }

    /// Removes a folder with everything in it.
    fn delete_folder(&mut self, folder: &str) {
        let inside = format!("{folder}/");
        let keep = |path: &String| path != folder && !path.starts_with(&inside);
        self.folders.retain(|path, _| keep(path));
        self.files.retain(|path, _| keep(path));
        self.sidecars.retain(|path, _| keep(path));
    }

    /// Moves a folder with everything in it, IDs and sidecars included.
    fn rename_folder(&mut self, from: &str, to: &str) {
        fn moved<T>(map: &mut BTreeMap<String, T>, from: &str, to: &str) {
            *map = std::mem::take(map)
                .into_iter()
                .map(|(path, value)| match path.strip_prefix(from) {
                    Some(rest) if rest.is_empty() || rest.starts_with('/') => {
                        (format!("{to}{rest}"), value)
                    }
                    _ => (path, value),
                })
                .collect();
        }
        self.folder(parent(to));
        moved(&mut self.folders, from, to);
        moved(&mut self.files, from, to);
        moved(&mut self.sidecars, from, to);
    }

    fn scan(&self) -> (ScanObservations, ScanResult) {
        let asset = |path: &str, kind: &str, file: Option<&File>| {
            let name = path.rsplit('/').next().unwrap();
            let own = (kind == "folder")
                .then(|| self.sidecars.get(path)?.get("."))
                .flatten();
            let entry = own.or_else(|| self.sidecars.get(parent(path))?.get(name));
            Asset {
                id: format!("path:{path}"),
                name: name.into(),
                relative_path: path.into(),
                kind: kind.into(),
                extension: extension(path).filter(|_| kind == "file"),
                modified_at: file.map(|file| file.modified.clone()),
                size_bytes: file.map(|file| file.size),
                tags: entry.map(|entry| entry.tags.clone()).unwrap_or_default(),
                status: "untagged".into(),
                notes: None,
                metadata_id: entry.map(|entry| entry.id.clone()),
                metadata_state: if entry.is_some() { "valid" } else { "none" }.into(),
                metadata_revision: String::new(),
            }
        };
        let mut assets: Vec<Asset> = Vec::new();
        let mut file_ids = HashMap::new();
        for (path, id) in &self.folders {
            assets.push(asset(path, "folder", None));
            if path != "." {
                file_ids.insert(path.clone(), FileId(*id));
            }
        }
        let hidden = |path: &str| self.unlisted.contains(parent(path));
        for (path, file) in self.files.iter().filter(|(path, _)| !hidden(path)) {
            assets.push(asset(path, "file", Some(file)));
            file_ids.insert(path.clone(), FileId(file.id));
        }
        for (folder, entries) in &self.sidecars {
            for (key, entry) in entries {
                let path = item_path(folder, key);
                if !assets.iter().any(|asset| asset.relative_path == path) {
                    let mut missing = asset(&path, "file", None);
                    missing.status = "missing".into();
                    missing.metadata_id = Some(entry.id.clone());
                    assets.push(missing);
                }
            }
        }
        let folders = self
            .folders
            .keys()
            .map(|folder| {
                let sidecar = if self.blocked.contains(folder) {
                    SidecarObservation::Blocked
                } else if let Some(items) = self.sidecars.get(folder) {
                    let updated_at = self.updated_at.get(folder).cloned();
                    SidecarObservation::Valid(Manifest {
                        updated_at: updated_at.unwrap_or_else(|| "2026-12-01T00:00:00Z".into()),
                        items: items.clone(),
                        ..Manifest::empty()
                    })
                } else {
                    SidecarObservation::Absent
                };
                let children = self.files.keys().chain(self.folders.keys());
                let names = children
                    .filter(|path| *path != "." && parent(path) == folder)
                    .map(|path| path.rsplit('/').next().unwrap().to_string())
                    .collect();
                let state = FolderObservation {
                    listed: !self.unlisted.contains(folder),
                    names: if matches!(sidecar, SidecarObservation::Absent) {
                        Default::default()
                    } else {
                        names
                    },
                    sidecar,
                    ids_are_lasting: self.lasting,
                };
                (folder.clone(), state)
            })
            .collect();
        let seen = ScanObservations {
            complete: self.blocked.is_empty() && self.unlisted.is_empty(),
            ids_missing: self.ids_missing,
            volume: Some("volume".into()),
            file_ids,
            folders,
        };
        let result = ScanResult {
            library_id: "lib".into(),
            scan_id: "scan".into(),
            assets,
            issues: Vec::<ScanIssue>::new(),
            scanned_at: String::new(),
            catalog_token: String::new(),
        };
        (seen, result)
    }

    fn observe(&self, sightings: &mut Sightings, now: Millis) {
        let (seen, result) = self.scan();
        observe(sightings, &seen, &result, now);
    }

    /// A first scan at `T0`.
    fn learn(&self) -> Sightings {
        let mut sightings = Sightings::default();
        self.observe(&mut sightings, T0);
        sightings
    }
}

fn place(record: &Record) -> (&str, &str) {
    (&record.folder, &record.key)
}

fn copy_of(record: Record, removed_at: Millis) -> SavedCopy {
    SavedCopy {
        record,
        removed_at,
        back_since: None,
    }
}

/// A library whose entry 1 for `F/a.stl` was removed at `T0`, together with the file.
fn removed() -> (World, Sightings) {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    world.tagged("F/other.stl", 2);
    let mut sightings = world.learn();
    world.delete("F/a.stl");
    world.untag("F", "a.stl");
    let record = sightings.records.remove(&uuid(1)).unwrap();
    sightings.copies.insert(uuid(1), copy_of(record, T0));
    (world, sightings)
}

// The item is present, and the entry is where the record says.

#[test]
fn reconcile_observe_first_scan_records_items_and_marks_all_files_old() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    world.file("F/plain.stl");
    world.entry("F", ".", 2);
    world.entry("F", "never-seen.stl", 3);
    let sightings = world.learn();
    let record = &sightings.records[&uuid(1)];
    assert_eq!(place(record), ("F", "a.stl"));
    assert_eq!(record.file_id, Some(FileId(world.files["F/a.stl"].id)));
    assert_eq!(record.size_bytes, Some(world.files["F/a.stl"].size));
    assert_eq!(record.entry, world.sidecars["F"]["a.stl"]);
    assert_eq!(record.sidecar_updated_at, "2026-12-01T00:00:00Z");
    assert!(record.seen_here && record.missing_since.is_none());
    let folder = &sightings.records[&uuid(2)];
    assert_eq!(
        (folder.kind.as_str(), folder.file_id),
        ("folder", Some(FileId(world.folders["F"])))
    );
    assert!(!sightings.records.contains_key(&uuid(3)));
    assert_eq!(sightings.first_seen.len(), 4);
    assert!(sightings.first_seen.values().all(|time| *time == 0));
    assert!(sightings.learned);
}

#[test]
fn reconcile_observe_unchanged_library_changes_nothing() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    world.tagged("gone.stl", 2);
    world.file("plain.stl");
    let mut sightings = world.learn();
    world.delete("gone.stl");
    world.observe(&mut sightings, T0 + SECOND);
    let before = sightings.clone();
    world.observe(&mut sightings, T0 + DAY);
    assert_eq!(sightings, before);
}

#[test]
fn reconcile_observe_any_change_refreshes_the_record() {
    type Change = fn(&mut World);
    let changes: [Change; 5] = [
        |world| world.files.get_mut("F/a.stl").unwrap().size += 1,
        |world| world.files.get_mut("F/a.stl").unwrap().modified = "2026-12-02T00:00:00Z".into(),
        |world| world.files.get_mut("F/a.stl").unwrap().id = 77,
        |world| {
            let sidecar = world.sidecars.get_mut("F").unwrap();
            sidecar.get_mut("a.stl").unwrap().notes = None;
        },
        |world| drop(world.updated_at.insert("F".into(), "later".into())),
    ];
    for (index, change) in changes.into_iter().enumerate() {
        let (mut world, mut sightings) = one();
        let before = sightings.records[&uuid(1)].clone();
        change(&mut world);
        world.observe(&mut sightings, T0 + SECOND);
        let record = &sightings.records[&uuid(1)];
        assert_ne!(*record, before, "change {index}");
        assert_eq!(*record, world.learn().records[&uuid(1)], "change {index}");
    }
}

#[test]
fn reconcile_observe_file_that_was_tagged_counts_as_old() {
    let (mut world, mut sightings) = one();
    world.file("F/new.stl");
    world.observe(&mut sightings, T0 + SECOND);
    let hash = path_hash("F/new.stl");
    assert_eq!(sightings.first_seen[&hash], T0 + SECOND);
    world.entry("F", "new.stl", 3);
    world.observe(&mut sightings, T0 + 2 * SECOND);
    world.untag("F", "new.stl");
    world.observe(&mut sightings, T0 + 3 * SECOND);
    assert_eq!(sightings.first_seen[&hash], 0);
}

#[test]
fn reconcile_observe_extra_entry_in_a_sync_cache_changes_nothing() {
    let (mut world, mut sightings) = one();
    let before = sightings.records.clone();
    world.entry(".cache/F", "a.stl", 1);
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records, before);
    assert!(sightings.copies.is_empty());
}

#[test]
fn reconcile_observe_edit_refreshes_the_record() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    world.entry(".", "a.stl", 1);
    let entry = world.sidecars.get_mut(".").unwrap().get_mut("a.stl");
    entry.unwrap().tags = vec!["new".into()];
    world.updated_at.insert(".".into(), "later".into());
    world.observe(&mut sightings, T0 + SECOND);
    let record = &sightings.records[&uuid(1)];
    assert_eq!(record.entry.tags, ["new"]);
    assert_eq!(record.sidecar_updated_at, "later");
}

#[test]
fn reconcile_observe_save_by_replacing_refreshes_the_id() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    world.file("a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    let record = &sightings.records[&uuid(1)];
    assert_eq!(record.file_id, Some(FileId(world.files["a.stl"].id)));
    assert_eq!(record.missing_since, None);
}

#[test]
fn reconcile_observe_displaced_item_keeps_its_old_record() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    world.tagged("b.stl", 2);
    let mut sightings = world.learn();
    let before = sightings.clone();
    world.rename("a.stl", "x");
    world.rename("b.stl", "a.stl");
    world.rename("x", "b.stl");
    world.observe(&mut sightings, T0 + SECOND);
    world.observe(&mut sightings, T0 + 2 * SECOND);
    for number in [1, 2] {
        let (old, new) = (
            &before.records[&uuid(number)],
            &sightings.records[&uuid(number)],
        );
        assert_eq!(new.file_id, old.file_id);
        assert_eq!(new.displaced_since, Some(T0 + SECOND));
        assert_eq!(new.missing_since, None);
    }
}

#[test]
fn reconcile_observe_no_lasting_ids_are_not_stored() {
    let mut world = World::new();
    world.lasting = false;
    world.tagged("a.stl", 1);
    assert_eq!(world.learn().records[&uuid(1)].file_id, None);
}

// The entry is somewhere else.

#[test]
fn reconcile_observe_sidecar_before_files_for_a_rename() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    let before = sightings.records.clone();
    world.move_entry((".", "a.stl"), (".", "b.stl"));
    world.observe(&mut sightings, T0 + SECOND);
    world.observe(&mut sightings, T0 + 8 * DAY);
    assert_eq!(sightings.records, before);
    world.rename("a.stl", "b.stl");
    world.observe(&mut sightings, T0 + 9 * DAY);
    let record = &sightings.records[&uuid(1)];
    assert_eq!(place(record), (".", "b.stl"));
    assert!(record.seen_here);
}

#[test]
fn reconcile_observe_sidecar_before_files_for_a_folder_move() {
    let mut world = World::new();
    world.tagged("Old/a.stl", 1);
    let mut sightings = world.learn();
    let before = sightings.records.clone();
    world.move_entry(("Old", "a.stl"), ("New", "a.stl"));
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records, before);
}

#[test]
fn reconcile_observe_sidecar_before_files_for_a_renumbering() {
    let mut world = World::new();
    world.tagged("1.stl", 1);
    world.tagged("2.stl", 2);
    let mut sightings = world.learn();
    let before = sightings.records.clone();
    world.move_entry((".", "2.stl"), (".", "3.stl"));
    world.move_entry((".", "1.stl"), (".", "2.stl"));
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records, before);
    world.rename("2.stl", "3.stl");
    world.rename("1.stl", "2.stl");
    world.observe(&mut sightings, T0 + 2 * SECOND);
    assert_eq!(place(&sightings.records[&uuid(1)]), (".", "2.stl"));
    assert_eq!(place(&sightings.records[&uuid(2)]), (".", "3.stl"));
}

#[test]
fn reconcile_observe_sidecar_before_files_for_a_manual_reconnect() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    world.file("b.stl");
    let mut sightings = world.learn();
    let before = sightings.records.clone();
    world.move_entry((".", "a.stl"), (".", "b.stl"));
    // The recorded file is still here under its old name.
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records, before);
    world.delete("a.stl");
    world.observe(&mut sightings, T0 + 2 * SECOND);
    let record = &sightings.records[&uuid(1)];
    assert_eq!(place(record), (".", "b.stl"));
    assert_eq!(record.file_id, Some(FileId(world.files["b.stl"].id)));
}

#[test]
fn reconcile_observe_follows_to_an_item_that_is_not_there_yet() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    world.delete("a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    world.move_entry((".", "a.stl"), ("New", "b.stl"));
    world.observe(&mut sightings, T0 + 2 * SECOND);
    world.observe(&mut sightings, T0 + 8 * DAY);
    let record = &sightings.records[&uuid(1)];
    assert_eq!(place(record), ("New", "b.stl"));
    assert!(!record.seen_here && record.missing_since.is_none());
    world.file("New/b.stl");
    world.observe(&mut sightings, T0 + 9 * DAY);
    assert!(sightings.records[&uuid(1)].seen_here);
}

#[test]
fn reconcile_observe_does_not_follow_to_another_entrys_item() {
    let mut world = World::new();
    world.tagged("1.stl", 1);
    world.tagged("2.stl", 2);
    let mut sightings = world.learn();
    let before = sightings.records[&uuid(1)].clone();
    // Entry 1's file is gone, and the item at its new place is still entry 2's.
    world.delete("1.stl");
    world.move_entry((".", "2.stl"), (".", "3.stl"));
    world.move_entry((".", "1.stl"), (".", "2.stl"));
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records[&uuid(1)], before);
}

#[test]
fn reconcile_observe_old_id_under_a_backup_name_does_not_count() {
    let mut world = World::new();
    world.tagged("a.blend", 1);
    let mut sightings = world.learn();
    // The program keeps the old file as a backup; the entry was connected to another file.
    world.rename("a.blend", "a.blend1");
    world.file("b.blend");
    world.move_entry((".", "a.blend"), (".", "b.blend"));
    world.observe(&mut sightings, T0 + SECOND);
    let record = &sightings.records[&uuid(1)];
    assert_eq!(place(record), (".", "b.blend"));
    assert_eq!(record.file_id, Some(FileId(world.files["b.blend"].id)));
}

#[test]
fn reconcile_observe_old_id_in_a_sync_cache_does_not_count() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    world.rename("a.stl", ".dropbox.cache/a.stl");
    world.file("b.stl");
    world.move_entry((".", "a.stl"), (".", "b.stl"));
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(place(&sightings.records[&uuid(1)]), (".", "b.stl"));
}

#[test]
fn reconcile_observe_folder_moved_with_its_sidecar_makes_no_copy() {
    let mut world = World::new();
    world.tagged("Old/a.stl", 1);
    world.entry("Old", ".", 2);
    for lasting in [true, false] {
        world.lasting = lasting;
        let mut sightings = world.learn();
        let mut moved = world.clone();
        moved.rename_folder("Old", "Up/New");
        moved.observe(&mut sightings, T0 + SECOND);
        assert!(sightings.copies.is_empty());
        assert_eq!(place(&sightings.records[&uuid(1)]), ("Up/New", "a.stl"));
        assert_eq!(place(&sightings.records[&uuid(2)]), ("Up/New", "."));
        assert!(sightings.records.values().all(|record| record.seen_here));
    }
}

// The item is absent, and the entry is where the record says.

#[test]
fn reconcile_observe_notes_when_an_item_was_first_missing() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    let file = world.files["a.stl"].clone();
    world.delete("a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    world.observe(&mut sightings, T0 + 9 * SECOND);
    let record = &sightings.records[&uuid(1)];
    assert_eq!(record.missing_since, Some(T0 + SECOND));
    assert_eq!(record.file_id, Some(FileId(file.id)));
    world.files.insert("a.stl".into(), file);
    world.observe(&mut sightings, T0 + 10 * SECOND);
    assert_eq!(sightings.records[&uuid(1)].missing_since, None);
}

#[test]
fn reconcile_observe_case_only_rename_counts_as_missing() {
    let mut world = World::new();
    world.tagged("dragon.stl", 1);
    let mut sightings = world.learn();
    world.rename("dragon.stl", "Dragon.stl");
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records[&uuid(1)].missing_since, Some(T0 + SECOND));
}

#[test]
fn reconcile_observe_skipped_name_is_not_missing() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    let before = sightings.records.clone();
    world.delete("a.stl");
    let (mut seen, result) = world.scan();
    // A link took its place: listed, but without a row.
    let root = seen.folders.get_mut(".").unwrap();
    root.names.insert("a.stl".into());
    observe(&mut sightings, &seen, &result, T0 + SECOND);
    assert_eq!(sightings.records, before);
}

// The sidecar or its folder is gone, or no longer holds the entry.

#[test]
fn reconcile_observe_entry_gone_from_its_sidecar_drops_the_record() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    world.tagged("b.stl", 2);
    let mut sightings = world.learn();
    world.untag(".", "a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    assert!(!sightings.records.contains_key(&uuid(1)));
    assert!(sightings.copies.is_empty());
    // The file never left, so it doesn't look like one that just arrived.
    assert_eq!(sightings.first_seen[&path_hash("a.stl")], 0);
}

#[test]
fn reconcile_observe_sidecar_deleted_while_files_are_present_marks_the_record() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    let mut sightings = world.learn();
    let sidecar = world.sidecars.remove("F").unwrap();
    world.observe(&mut sightings, T0 + SECOND);
    world.observe(&mut sightings, T0 + DAY);
    assert_eq!(
        sightings.records[&uuid(1)].no_sidecar_since,
        Some(T0 + SECOND)
    );
    assert!(sightings.copies.is_empty());
    // Sync was only replacing the file.
    world.sidecars.insert("F".into(), sidecar);
    world.observe(&mut sightings, T0 + 2 * DAY);
    assert_eq!(sightings.records[&uuid(1)].no_sidecar_since, None);
}

#[test]
fn reconcile_observe_sidecar_deleted_earlier_and_folder_later_makes_no_copy() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    let mut sightings = world.learn();
    world.sidecars.remove("F");
    world.observe(&mut sightings, T0 + SECOND);
    world.delete("F/a.stl");
    world.observe(&mut sightings, T0 + 2 * SECOND);
    world.delete_folder("F");
    world.observe(&mut sightings, T0 + 3 * SECOND);
    assert!(sightings.copies.is_empty());
    assert!(sightings.records.contains_key(&uuid(1)));
}

#[test]
fn reconcile_observe_files_moved_out_then_sidecar_then_folder_deleted_makes_a_copy() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    let mut sightings = world.learn();
    let record = sightings.records[&uuid(1)].clone();
    world.rename("F/a.stl", "a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    world.sidecars.remove("F");
    world.observe(&mut sightings, T0 + 2 * SECOND);
    world.delete_folder("F");
    world.observe(&mut sightings, T0 + 3 * SECOND);
    assert!(sightings.records.is_empty());
    let copy = &sightings.copies[&uuid(1)];
    assert_eq!(copy.removed_at, T0 + 2 * SECOND);
    assert_eq!(copy.record.file_id, record.file_id);
    assert_eq!(copy.record.entry, record.entry);
}

#[test]
fn reconcile_observe_folder_gone_makes_a_copy() {
    let mut world = World::new();
    world.tagged("Up/F/a.stl", 1);
    let mut sightings = world.learn();
    world.delete_folder("Up");
    world.observe(&mut sightings, T0 + SECOND);
    assert!(sightings.records.is_empty());
    assert_eq!(sightings.copies[&uuid(1)].removed_at, T0 + SECOND);
}

#[test]
fn reconcile_observe_sidecar_in_a_dot_folder_does_not_hold_the_entry() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    let mut sightings = world.learn();
    world.rename_folder("F", ".dropbox.cache/F");
    world.observe(&mut sightings, T0 + SECOND);
    assert!(sightings.copies.contains_key(&uuid(1)));
    world.observe(&mut sightings, T0 + 2 * SECOND);
    // It neither gets a record nor ends the copy.
    assert!(sightings.records.is_empty());
    assert!(sightings.copies.contains_key(&uuid(1)));
}

#[test]
fn reconcile_observe_duplicate_uuid_is_left_alone() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    let mut sightings = world.learn();
    let before = sightings.records.clone();
    world.file("Copy/a.stl");
    world.entry("Copy", "a.stl", 1);
    world.delete("F/a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records, before);
}

// Copies.

#[test]
fn reconcile_observe_copy_with_a_record_and_a_live_entry_is_dropped() {
    let mut world = World::new();
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    world.delete("a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    let record = sightings.records[&uuid(1)].clone();
    let copy = copy_of(record.clone(), T0 + 61 * SECOND);
    sightings.copies.insert(uuid(1), copy);
    world.observe(&mut sightings, T0 + 62 * SECOND);
    assert!(sightings.copies.is_empty());
    assert_eq!(sightings.records[&uuid(1)], record);
}

#[test]
fn reconcile_observe_copy_without_a_record_and_a_live_entry_becomes_a_record() {
    for item_is_back in [false, true] {
        let (mut world, mut sightings) = removed();
        world.entry("F", "a.stl", 1);
        if item_is_back {
            world.file("F/a.stl");
        }
        world.observe(&mut sightings, T0 + SECOND);
        assert!(sightings.copies.is_empty());
        let record = &sightings.records[&uuid(1)];
        assert_eq!(record.seen_here, item_is_back);
        assert_eq!(record.missing_since, None);
    }
}

#[test]
fn reconcile_observe_copy_expires_after_30_days_on_disk_too() {
    let (mut world, mut sightings) = removed();
    sightings.records.clear();
    world.observe(&mut sightings, T0 + KEEP - 1);
    assert!(sightings.copies.contains_key(&uuid(1)));

    let dir = tempfile::tempdir().unwrap();
    let store = SightingsStore::new(dir.path());
    let apply = |change: &dyn Fn(&mut Sightings)| {
        let sequence = store.next_sequence();
        let applied = store.update("lib", "/root", None, sequence, |sightings| {
            change(sightings)
        });
        assert_eq!(applied, Ok(Update::Applied(())));
    };
    apply(&|saved| *saved = sightings.clone());
    let on_disk = || {
        let folder = std::fs::read_dir(dir.path().join("sightings")).unwrap();
        std::fs::read_to_string(folder.last().unwrap().unwrap().path()).unwrap()
    };
    assert!(on_disk().contains(&uuid(1)));
    // An incomplete scan is enough.
    world.folder("Private");
    world.unlisted.insert("Private".into());
    apply(&|saved| world.observe(saved, T0 + KEEP));
    assert!(!on_disk().contains(&uuid(1)));
}

#[test]
fn reconcile_observe_copy_with_a_returned_item_survives_day_31() {
    let (mut world, mut sightings) = removed();
    world.file("F/a.stl");
    world.observe(&mut sightings, T0 + 31 * DAY);
    world.observe(&mut sightings, T0 + 31 * DAY + 60 * SECOND);
    let back = sightings.copies[&uuid(1)].back_since;
    assert_eq!(back, Some(T0 + 31 * DAY));
    // Once the item is gone again, so is the copy.
    world.delete("F/a.stl");
    world.observe(&mut sightings, T0 + 31 * DAY + 120 * SECOND);
    assert!(sightings.copies.is_empty());
}

#[test]
fn reconcile_observe_copy_whose_old_place_cannot_be_read_survives_day_31() {
    let (mut world, sightings) = removed();
    world.file("F/a.stl");
    let mut blocked = world.clone();
    blocked.blocked.insert("F".into());
    let mut unlisted = world.clone();
    unlisted.unlisted.insert("F".into());
    for world in [&blocked, &unlisted] {
        let mut sightings = sightings.clone();
        world.observe(&mut sightings, T0 + 31 * DAY);
        assert!(sightings.copies.contains_key(&uuid(1)));
    }
    // With a blocked sidecar the listing still shows that the item isn't back.
    blocked.delete("F/a.stl");
    let mut sightings = sightings.clone();
    blocked.observe(&mut sightings, T0 + 31 * DAY);
    assert!(sightings.copies.is_empty());
}

#[test]
fn reconcile_observe_returned_item_that_left_again_starts_over() {
    let (mut world, mut sightings) = removed();
    let file = File {
        id: 500,
        size: 5,
        modified: String::new(),
    };
    for (seconds, there) in [(1, true), (2, false), (3, true)] {
        world.files.remove("F/a.stl");
        if there {
            world.files.insert("F/a.stl".into(), file.clone());
        }
        let now = T0 + seconds * SECOND;
        world.observe(&mut sightings, now);
        let back = sightings.copies[&uuid(1)].back_since;
        assert_eq!(back, there.then_some(now));
    }
}

#[test]
fn reconcile_observe_copy_whose_place_was_taken_expires() {
    let (mut world, mut sightings) = removed();
    world.tagged("F/a.stl", 3);
    world.observe(&mut sightings, T0 + 31 * DAY);
    assert!(sightings.copies.is_empty());
}

#[test]
fn reconcile_observe_marked_record_expires_after_an_incomplete_scan() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    let mut sightings = world.learn();
    world.sidecars.remove("F");
    world.observe(&mut sightings, T0);
    world.folder("Private");
    world.unlisted.insert("Private".into());
    world.observe(&mut sightings, T0 + KEEP - 1);
    assert!(sightings.records.contains_key(&uuid(1)));
    world.observe(&mut sightings, T0 + 31 * DAY);
    assert!(sightings.records.is_empty() && sightings.copies.is_empty());
}

// Incomplete scans, files and the clock.

#[test]
fn reconcile_observe_incomplete_scan_only_looks_at_copies() {
    let (mut world, mut sightings) = removed();
    let before = sightings.clone();
    world.file("F/a.stl");
    world.delete("F/other.stl");
    world.file("F/new.stl");
    world.blocked.insert(".".into());
    world.observe(&mut sightings, T0 + SECOND);
    assert_eq!(sightings.records, before.records);
    assert_eq!(sightings.first_seen, before.first_seen);
    let back = sightings.copies[&uuid(1)].back_since;
    assert_eq!(back, Some(T0 + SECOND));
    assert!(Sightings::default() != sightings);

    let mut first = Sightings::default();
    world.observe(&mut first, T0);
    assert_eq!(first, Sightings::default());
}

#[test]
fn reconcile_observe_path_absent_and_back_counts_as_new() {
    let mut world = World::new();
    world.file("a.stl");
    let mut sightings = world.learn();
    world.delete("a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    assert!(!sightings.first_seen.contains_key(&path_hash("a.stl")));
    world.file("a.stl");
    world.observe(&mut sightings, T0 + 2 * SECOND);
    world.observe(&mut sightings, T0 + 3 * SECOND);
    let first_seen = sightings.first_seen[&path_hash("a.stl")];
    assert_eq!(first_seen, T0 + 2 * SECOND);
}

#[test]
fn reconcile_observe_clock_set_backwards_moves_times_to_now() {
    let (mut world, mut sightings) = removed();
    world.tagged("gone.stl", 3);
    world.file("F/a.stl");
    world.observe(&mut sightings, T0 + SECOND);
    world.delete("gone.stl");
    world.file("new.stl");
    world.observe(&mut sightings, T0 + 2 * SECOND);
    let now = T0 - DAY;
    world.observe(&mut sightings, now);
    let copy = &sightings.copies[&uuid(1)];
    assert_eq!((copy.removed_at, copy.back_since), (now, Some(now)));
    assert_eq!(sightings.records[&uuid(3)].missing_since, Some(now));
    assert_eq!(sightings.first_seen[&path_hash("new.stl")], now);
}

// The planner. Each test scans at the times that matter and reads the plan of the last scan.

/// Observes and plans, as a finished scan does.
fn step(world: &World, sightings: &mut Sightings, now: Millis) -> Plan {
    let (seen, result) = world.scan();
    observe(sightings, &seen, &result, now);
    plan(sightings, &seen, &result, now)
}

/// The actions as short text, such as `move 1: a.stl > b.stl`.
fn actions(plan: &Plan) -> Vec<String> {
    let number = |uuid: &str| uuid[..8].trim_start_matches('0').to_string();
    let moved = |step: &Step| {
        format!(
            "{}: {} > {}",
            number(&step.uuid),
            item_path(&step.record.folder, &step.record.key),
            item_path(&step.to.folder, &step.to.key)
        )
    };
    let all = plan.units.iter().flat_map(|unit| &unit.actions);
    all.map(|action| match action {
        Action::Move(step) => format!("move {}", moved(step)),
        Action::FinishMove(step) => format!("finish {}", moved(step)),
        Action::Regroup(steps) => {
            let mut steps: Vec<_> = steps.iter().map(moved).collect();
            steps.sort();
            format!("group {}", steps.join(", "))
        }
        Action::Remove { uuid, record } => {
            let path = item_path(&record.folder, &record.key);
            format!("remove {}: {path}", number(uuid))
        }
        Action::Restore { uuid, to, .. } => {
            format!(
                "restore {}: {}",
                number(uuid),
                item_path(&to.folder, &to.key)
            )
        }
    })
    .collect()
}

/// A second scan at `T0 + SECOND` that sees the change, then the plan after each wait.
fn after(world: &World, sightings: &mut Sightings, wait: Millis) -> Vec<String> {
    let changed = T0 + SECOND;
    step(world, sightings, changed);
    actions(&step(world, sightings, changed + wait))
}

const NOTHING: [&str; 0] = [];
const LONG: [Millis; 3] = [0, 61 * SECOND, 8 * DAY];

/// Nothing happens now, after a minute, or after a week.
fn assert_inert(world: &World, sightings: &Sightings) {
    for wait in LONG {
        assert_eq!(
            after(world, &mut sightings.clone(), wait),
            NOTHING,
            "{wait}"
        );
    }
}

/// Gives a file the size and time of another, but its own ID.
fn look_like(world: &mut World, path: &str, other: &File) {
    let id = world.files[path].id;
    let file = File {
        id,
        ..other.clone()
    };
    world.files.insert(path.into(), file);
}

/// One tagged file, `F/a.stl`, after the first scan. The sidecar also holds an entry for the folder.
fn one() -> (World, Sightings) {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    world.entry("F", ".", 9);
    let sightings = world.learn();
    (world, sightings)
}

// Moves.

#[test]
fn reconcile_plan_move_in_the_same_folder_waits_5_seconds() {
    let (mut world, mut sightings) = one();
    world.rename("F/a.stl", "F/b.stl");
    let changed = T0 + SECOND;
    let first = step(&world, &mut sightings, changed);
    assert_eq!(first.next_due_ms, Some(5000));
    let early = step(&world, &mut sightings, changed + 4 * SECOND);
    assert_eq!((actions(&early).len(), early.next_due_ms), (0, Some(1000)));
    let ready = step(&world, &mut sightings, changed + 5 * SECOND);
    assert_eq!(actions(&ready), ["move 1: F/a.stl > F/b.stl"]);
    assert_eq!(ready.next_due_ms, Some(0));
    let Action::Move(planned) = &ready.units[0].actions[0] else {
        panic!("a move");
    };
    assert_eq!(planned.to.file_id, planned.record.file_id);
    assert_eq!(planned.record.entry, world.sidecars["F"]["a.stl"]);
}

#[test]
fn reconcile_plan_move_waits_for_a_late_target_too() {
    let (mut world, mut sightings) = one();
    let file = world.files["F/a.stl"].clone();
    world.delete("F/a.stl");
    let lost = T0 + SECOND;
    step(&world, &mut sightings, lost);
    world.files.insert("F/b.stl".into(), file);
    let arrived = lost + 20 * SECOND;
    let wait = step(&world, &mut sightings, arrived).next_due_ms;
    assert_eq!(wait, Some(5000));
    let ready = step(&world, &mut sightings, arrived + SETTLE);
    assert_eq!(actions(&ready), ["move 1: F/a.stl > F/b.stl"]);
}

#[test]
fn reconcile_plan_move_to_a_folder_without_a_sidecar_waits_60_seconds() {
    let (mut world, sightings) = one();
    world.rename("F/a.stl", "New/a.stl");
    let at = |wait| after(&world, &mut sightings.clone(), wait);
    assert_eq!(at(59 * SECOND), NOTHING);
    assert_eq!(at(60 * SECOND), ["move 1: F/a.stl > New/a.stl"]);
    world.entry("New", ".", 8);
    let at = |wait| after(&world, &mut sightings.clone(), wait);
    assert_eq!(at(5 * SECOND), ["move 1: F/a.stl > New/a.stl"]);
}

#[test]
fn reconcile_plan_case_only_rename_moves() {
    let (mut world, mut sightings) = one();
    world.rename("F/a.stl", "F/A.stl");
    let done = after(&world, &mut sightings, SETTLE);
    assert_eq!(done, ["move 1: F/a.stl > F/A.stl"]);
}

#[test]
fn reconcile_plan_legacy_folder_entry_moves_by_id() {
    let mut world = World::new();
    world.folder("Old");
    world.entry(".", "Old", 1);
    let mut sightings = world.learn();
    world.rename_folder("Old", "New");
    let done = after(&world, &mut sightings, SETTLE);
    assert_eq!(done, ["move 1: Old > New"]);
}

#[test]
fn reconcile_plan_id_beats_lookalike() {
    let (mut world, mut sightings) = one();
    let file = world.files["F/a.stl"].clone();
    world.rename("F/a.stl", "F/b.stl");
    world.file("F/c.stl");
    look_like(&mut world, "F/c.stl", &file);
    let done = after(&world, &mut sightings, SETTLE);
    assert_eq!(done, ["move 1: F/a.stl > F/b.stl"]);
}

#[test]
fn reconcile_plan_lookalike_moves_if_it_is_new() {
    let (mut world, sightings) = one();
    let file = world.files["F/a.stl"].clone();
    world.file("F/b.stl");
    look_like(&mut world, "F/b.stl", &file);
    let target = world.files["F/b.stl"].clone();
    // It arrived a while before the old name went away, as a sync client may do it.
    for (before, expected) in [(10 * MINUTE, true), (10 * MINUTE + SECOND, false)] {
        let mut sightings = sightings.clone();
        step(&world, &mut sightings, T0 + SECOND);
        let mut world = world.clone();
        world.delete("F/a.stl");
        let lost = T0 + SECOND + before;
        // The wait starts with the loss, not with the earlier arrival.
        assert_eq!(actions(&step(&world, &mut sightings, lost)), NOTHING);
        let done = actions(&step(&world, &mut sightings, lost + SETTLE));
        let moves = ["move 1: F/a.stl > F/b.stl"];
        assert_eq!(done, if expected { &moves[..] } else { &[] });
    }
    // Each part of the look counts.
    let lost = |change: &dyn Fn(&mut File)| {
        let mut world = world.clone();
        world.delete("F/a.stl");
        let mut file = target.clone();
        change(&mut file);
        world.files.insert("F/b.stl".into(), file);
        after(&world, &mut sightings.clone(), SETTLE)
    };
    assert_eq!(lost(&|_| ()).len(), 1);
    assert_eq!(lost(&|file| file.size += 1), NOTHING);
    assert_eq!(
        lost(&|file| file.modified = "2026-12-02T00:00:00.000Z".into()),
        NOTHING
    );
    let same_second = target.modified.replace(".000Z", ".999Z");
    assert_eq!(lost(&|file| file.modified = same_second.clone()).len(), 1);
}

#[test]
fn reconcile_plan_undone_rename_without_lasting_ids_follows_both_times() {
    let mut world = World::new();
    world.lasting = false;
    world.tagged("a.stl", 1);
    let mut sightings = world.learn();
    world.rename("a.stl", "b.stl");
    let done = after(&world, &mut sightings, SETTLE);
    assert_eq!(done, ["move 1: a.stl > b.stl"]);
    world.move_entry((".", "a.stl"), (".", "b.stl"));
    step(&world, &mut sightings, T0 + 10 * SECOND);
    world.rename("b.stl", "a.stl");
    step(&world, &mut sightings, T0 + 11 * SECOND);
    let back = step(&world, &mut sightings, T0 + 16 * SECOND);
    assert_eq!(actions(&back), ["move 1: b.stl > a.stl"]);
}

// Cases that stay Missing.

#[test]
fn reconcile_plan_entry_never_seen_here_is_left_alone() {
    let (mut world, sightings) = one();
    world.entry("F", "elsewhere.stl", 2);
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_sidecar_before_its_files_is_left_alone() {
    let (mut world, sightings) = one();
    // The record is still at the old place.
    world.move_entry(("F", "a.stl"), ("F", "b.stl"));
    assert_inert(&world, &sightings);
    // The old file is gone as well, so the record followed, but the new one was never seen.
    world.delete("F/a.stl");
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_deleted_folder_whose_sidecar_comes_back_first_is_left_alone() {
    let (mut world, mut sightings) = one();
    let sidecar = world.sidecars["F"].clone();
    world.delete_folder("F");
    step(&world, &mut sightings, T0);
    assert!(sightings.copies.contains_key(&uuid(1)));
    world.folder("F");
    world.sidecars.insert("F".into(), sidecar);
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_two_paths_with_the_id_are_left_alone() {
    let (mut world, sightings) = one();
    let file = world.files["F/a.stl"].clone();
    world.rename("F/a.stl", "F/b.stl");
    world.files.insert("F/hard-link.stl".into(), file);
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_two_lookalikes_are_left_alone() {
    let (mut world, sightings) = one();
    let file = world.files["F/a.stl"].clone();
    world.delete("F/a.stl");
    for path in ["Up/b.stl", "Up/c.stl"] {
        world.file(path);
        look_like(&mut world, path, &file);
    }
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_old_copy_of_the_file_is_no_target() {
    let mut world = World::new();
    world.tagged("F/a.stl", 1);
    world.file("Backup/a.stl");
    let file = world.files["F/a.stl"].clone();
    look_like(&mut world, "Backup/a.stl", &file);
    let mut sightings = world.learn();
    world.delete("F/a.stl");
    let done = after(&world, &mut sightings, 61 * SECOND);
    assert_eq!(done, ["remove 1: F/a.stl"]);
}

#[test]
fn reconcile_plan_two_entries_for_one_file_are_left_alone() {
    let mut world = World::new();
    world.lasting = false;
    world.tagged("F/a.stl", 1);
    world.tagged("G/b.stl", 2);
    let file = world.files["F/a.stl"].clone();
    look_like(&mut world, "G/b.stl", &file);
    let sightings = world.learn();
    world.delete("F/a.stl");
    world.delete("G/b.stl");
    world.file("Up/c.stl");
    look_like(&mut world, "Up/c.stl", &file);
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_target_with_an_empty_entry_is_left_alone() {
    let (mut world, sightings) = one();
    world.rename("F/a.stl", "F/b.stl");
    world.entry("F", "b.stl", 2);
    let entry = world.sidecars.get_mut("F").unwrap().get_mut("b.stl");
    let entry = entry.unwrap();
    (entry.tags, entry.notes) = (Vec::new(), None);
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_empty_file_is_no_lookalike() {
    let mut world = World::new();
    world.lasting = false;
    world.tagged("F/a.stl", 1);
    world.files.get_mut("F/a.stl").unwrap().size = 0;
    let file = world.files["F/a.stl"].clone();
    let mut sightings = world.learn();
    world.delete("F/a.stl");
    world.file("Up/b.stl");
    look_like(&mut world, "Up/b.stl", &file);
    assert_eq!(after(&world, &mut sightings, 61 * SECOND), NOTHING);
}

#[test]
fn reconcile_plan_changed_extension_is_left_alone() {
    let (mut world, sightings) = one();
    world.rename("F/a.stl", "F/a.bak");
    assert_inert(&world, &sightings);
    let mut upper = world.clone();
    upper.rename("F/a.bak", "F/a.STL");
    let done = after(&upper, &mut sightings.clone(), SETTLE);
    assert_eq!(done, ["move 1: F/a.stl > F/a.STL"]);
}

#[test]
fn reconcile_plan_file_in_a_dot_folder_is_no_target() {
    let (mut world, mut sightings) = one();
    world.rename("F/a.stl", ".dropbox.cache/a.stl");
    assert_eq!(after(&world, &mut sightings, 59 * SECOND), NOTHING);
    // The ID counts as gone.
    let done = step(&world, &mut sightings, T0 + 62 * SECOND);
    assert_eq!(actions(&done), ["remove 1: F/a.stl"]);
}

/// Windows could not list the IDs of some folder, and the file may be in it.
#[test]
fn reconcile_plan_id_that_could_not_be_looked_up_is_not_gone() {
    let (mut world, sightings) = one();
    world.delete("F/a.stl");
    world.ids_missing = true;
    assert_inert(&world, &sightings);
    world.ids_missing = false;
    let done = after(&world, &mut sightings.clone(), 61 * SECOND);
    assert_eq!(done, ["remove 1: F/a.stl"]);
}

/// A NAS moves deleted files there and keeps their size and time.
#[test]
fn reconcile_plan_file_in_a_nas_recycle_folder_is_no_target() {
    for folder in ["#recycle", "@Recycle"] {
        let mut world = World::new();
        world.lasting = false;
        world.tagged("F/a.stl", 1);
        let mut sightings = world.learn();
        world.rename("F/a.stl", &format!("{folder}/F/a.stl"));
        let done = after(&world, &mut sightings, 61 * SECOND);
        assert_eq!(done, NOTHING, "{folder}");
        let done = step(&world, &mut sightings, T0 + 8 * DAY);
        assert_eq!(actions(&done), ["remove 1: F/a.stl"], "{folder}");
    }
}

#[test]
fn reconcile_plan_incomplete_scan_moves_and_removes_nothing() {
    let (mut world, mut sightings) = one();
    world.tagged("F/gone.stl", 2);
    step(&world, &mut sightings, T0);
    world.rename("F/a.stl", "F/b.stl");
    world.delete("F/gone.stl");
    step(&world, &mut sightings, T0 + SECOND);
    world.folder("Private");
    world.unlisted.insert("Private".into());
    let plan = step(&world, &mut sightings, T0 + 8 * DAY);
    assert_eq!(plan, Plan::default());
}

// Restores.

#[test]
fn reconcile_plan_restore_by_id() {
    let (mut world, mut sightings) = removed();
    let file = File {
        id: sightings.copies[&uuid(1)].record.file_id.unwrap().0,
        size: 5,
        modified: "2026-12-20T00:00:00.000Z".into(),
    };
    world.folder("G");
    world.files.insert("G/renamed.stl".into(), file);
    let done = after(&world, &mut sightings.clone(), 59 * SECOND);
    assert_eq!(done, NOTHING);
    let done = after(&world, &mut sightings, 60 * SECOND);
    assert_eq!(done, ["restore 1: G/renamed.stl"]);
}

#[test]
fn reconcile_plan_restore_at_the_same_path() {
    let (mut world, mut sightings) = removed();
    world.file("F/a.stl");
    let at = |wait| after(&world, &mut sightings.clone(), wait);
    assert_eq!(at(4 * SECOND), NOTHING);
    assert_eq!(at(5 * SECOND), ["restore 1: F/a.stl"]);
    // Without a sidecar in the folder it takes a minute.
    world.sidecars.remove("F");
    assert_eq!(after(&world, &mut sightings, 59 * SECOND), NOTHING);
    let done = step(&world, &mut sightings, T0 + 61 * SECOND);
    assert_eq!(actions(&done), ["restore 1: F/a.stl"]);
}

#[test]
fn reconcile_plan_restore_by_look_after_a_removal() {
    for lookalikes in [1, 2] {
        let (mut world, mut sightings) = one();
        let file = world.files["F/a.stl"].clone();
        world.delete("F/a.stl");
        let done = after(&world, &mut sightings, 61 * SECOND);
        assert_eq!(done, ["remove 1: F/a.stl"]);
        world.untag("F", "a.stl");
        let record = sightings.records.remove(&uuid(1)).unwrap();
        let copy = copy_of(record, T0 + 62 * SECOND);
        sightings.copies.insert(uuid(1), copy);
        for path in &["F/b.stl", "F/c.stl"][..lookalikes] {
            world.file(path);
            look_like(&mut world, path, &file);
        }
        step(&world, &mut sightings, T0 + 120 * SECOND);
        let done = actions(&step(&world, &mut sightings, T0 + 125 * SECOND));
        let restore = ["restore 1: F/b.stl"];
        assert_eq!(done, if lookalikes == 1 { &restore[..] } else { &[] });
    }
}

#[test]
fn reconcile_plan_no_restore_while_the_uuid_is_in_use() {
    let (mut world, sightings) = removed();
    world.file("F/a.stl");
    // In a dot folder, and in two folders at once.
    let mut cached = world.clone();
    cached.entry(".dropbox.cache", "a.stl", 1);
    assert_inert(&cached, &sightings);
    // Also when the item is found by its ID.
    let id = sightings.copies[&uuid(1)].record.file_id.unwrap().0;
    cached.rename("F/a.stl", "F/b.stl");
    cached.files.get_mut("F/b.stl").unwrap().id = id;
    assert_inert(&cached, &sightings);
    for folder in ["G", "H"] {
        world.file(&format!("{folder}/x.stl"));
        world.entry(folder, "x.stl", 1);
    }
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_no_restore_after_30_days_unless_the_item_is_back_in_place() {
    let (world, sightings) = removed();
    let id = sightings.copies[&uuid(1)].record.file_id.unwrap().0;
    let restored = |path: &str| {
        let (mut world, mut sightings) = (world.clone(), sightings.clone());
        world.file(path);
        world.files.get_mut(path).unwrap().id = id;
        step(&world, &mut sightings, T0 + 31 * DAY);
        actions(&step(&world, &mut sightings, T0 + 31 * DAY + MINUTE))
    };
    assert_eq!(restored("F/b.stl"), NOTHING);
    assert_eq!(restored("F/a.stl"), ["restore 1: F/a.stl"]);
    // Then only that item may take it, even if the ID is elsewhere.
    let (mut world, mut sightings) = (world.clone(), sightings.clone());
    world.file("F/a.stl");
    world.file("F/b.stl");
    world.files.get_mut("F/b.stl").unwrap().id = id;
    step(&world, &mut sightings, T0 + 31 * DAY);
    let done = step(&world, &mut sightings, T0 + 31 * DAY + MINUTE);
    assert_eq!(actions(&done), ["restore 1: F/a.stl"]);
}

#[test]
fn reconcile_plan_folder_at_the_old_path_gets_no_file_entry() {
    let (mut world, sightings) = removed();
    world.folder("F/a.stl");
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_folder_with_the_id_is_no_target_for_a_file() {
    let (mut world, sightings) = one();
    let id = world.files["F/a.stl"].id;
    world.delete("F/a.stl");
    world.folders.insert("F/b.stl".into(), id);
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_entry_moved_elsewhere_after_the_loss_is_left_alone() {
    let (mut world, mut sightings) = one();
    world.rename("F/a.stl", "F/b.stl");
    step(&world, &mut sightings, T0 + SECOND);
    // Another computer gave the entry a third name, which this one can't confirm.
    world.move_entry(("F", "a.stl"), ("F", "c.stl"));
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_files_moved_out_of_a_deleted_folder_are_restored() {
    let (mut world, mut sightings) = one();
    world.rename("F/a.stl", "a.stl");
    world.delete_folder("F");
    let done = after(&world, &mut sightings, 60 * SECOND);
    assert_eq!(done, ["restore 1: a.stl"]);
}

#[test]
fn reconcile_plan_restore_waits_from_the_moment_the_folder_is_gone() {
    let (mut world, mut sightings) = one();
    world.sidecars.get_mut("F").unwrap().remove(".");
    world.rename("F/a.stl", "New/a.stl");
    // The entry can't move yet: its folder is still syncing, so the scans are incomplete.
    let mut syncing = world.clone();
    syncing.blocked.insert("F".into());
    step(&syncing, &mut sightings, T0);
    world.delete_folder("F");
    let gone = T0 + 90 * SECOND;
    assert_eq!(actions(&step(&world, &mut sightings, gone)), NOTHING);
    let early = step(&world, &mut sightings, gone + 59 * SECOND);
    assert_eq!(actions(&early), NOTHING);
    let done = step(&world, &mut sightings, gone + 60 * SECOND);
    assert_eq!(actions(&done), ["restore 1: New/a.stl"]);
}

#[test]
fn reconcile_plan_restore_waits_even_if_the_target_was_known_before() {
    let (mut world, mut sightings) = one();
    world.rename("F/a.stl", "New/a.stl");
    step(&world, &mut sightings, T0);
    world.delete_folder("F");
    let gone = T0 + 30 * SECOND;
    step(&world, &mut sightings, gone);
    let early = step(&world, &mut sightings, gone + 59 * SECOND);
    assert_eq!(actions(&early), NOTHING);
    let done = step(&world, &mut sightings, gone + 60 * SECOND);
    assert_eq!(actions(&done), ["restore 1: New/a.stl"]);
}

#[test]
fn reconcile_plan_incomplete_scan_restores_only_at_the_same_path() {
    let (mut world, sightings) = removed();
    world.file("Broken/x.stl");
    world.blocked.insert("Broken".into());
    let id = sightings.copies[&uuid(1)].record.file_id.unwrap().0;
    let mut elsewhere = world.clone();
    elsewhere.file("F/b.stl");
    elsewhere.files.get_mut("F/b.stl").unwrap().id = id;
    assert_inert(&elsewhere, &sightings);

    world.file("F/a.stl");
    let done = after(&world, &mut sightings.clone(), SETTLE);
    assert_eq!(done, ["restore 1: F/a.stl"]);
    // Its own folder or sidecar must have been read.
    let mut unlisted = world.clone();
    unlisted.unlisted.insert("F".into());
    assert_inert(&unlisted, &sightings);
    world.blocked.insert("F".into());
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_same_path_restore_works_in_a_dot_folder() {
    let (mut world, mut sightings) = removed();
    let copy = sightings.copies.get_mut(&uuid(1)).unwrap();
    copy.record.folder = ".hidden".into();
    world.file(".hidden/a.stl");
    let done = after(&world, &mut sightings, 60 * SECOND);
    assert_eq!(done, ["restore 1: .hidden/a.stl"]);
}

#[test]
fn reconcile_plan_two_copies_of_one_place_are_told_apart() {
    let (mut world, mut sightings) = removed();
    let first = sightings.copies[&uuid(1)].clone();
    let mut second = first.clone();
    second.record.entry.id = uuid(5);
    second.record.file_id = Some(FileId(77));
    second.record.size_bytes = Some(77);
    second.removed_at += 1;
    sightings.copies.insert(uuid(5), second);
    // An unknown file gets the latest entry, a known one its own.
    for (id, expected) in [
        (55, "restore 5: F/a.stl"),
        (77, "restore 5: F/a.stl"),
        (first.record.file_id.unwrap().0, "restore 1: F/a.stl"),
    ] {
        world.file("F/a.stl");
        world.files.get_mut("F/a.stl").unwrap().id = id;
        let done = after(&world, &mut sightings.clone(), SETTLE);
        assert_eq!(done, [expected]);
        let mut incomplete = world.clone();
        incomplete.folder("Private");
        incomplete.unlisted.insert("Private".into());
        let done = after(&incomplete, &mut sightings.clone(), SETTLE);
        assert_eq!(done, [expected]);
    }
}

// An interrupted move.

/// The entry was written to `G`, and the app stopped before it left `F`.
fn interrupted() -> (World, Sightings) {
    let (mut world, sightings) = one();
    world.rename("F/a.stl", "G/b.stl");
    let entry = world.sidecars["F"]["a.stl"].clone();
    let sidecar = BTreeMap::from([("b.stl".to_string(), entry)]);
    world.sidecars.insert("G".into(), sidecar);
    (world, sightings)
}

#[test]
fn reconcile_plan_interrupted_move_is_finished() {
    let (mut world, mut sightings) = interrupted();
    let done = step(&world, &mut sightings.clone(), T0 + SECOND);
    assert_eq!(actions(&done), ["finish 1: F/a.stl > G/b.stl"]);
    // By look, on a drive without lasting IDs: only a move that was noted, and only to that place.
    let record = sightings.records.get_mut(&uuid(1)).unwrap();
    record.file_id = None;
    let done = step(&world, &mut sightings.clone(), T0 + SECOND);
    assert_eq!(actions(&done), NOTHING);
    let record = sightings.records.get_mut(&uuid(1)).unwrap();
    record.moving_to = Some(("H".into(), "b.stl".into()));
    let done = step(&world, &mut sightings.clone(), T0 + SECOND);
    assert_eq!(actions(&done), NOTHING);
    let record = sightings.records.get_mut(&uuid(1)).unwrap();
    record.moving_to = Some(("G".into(), "b.stl".into()));
    let done = step(&world, &mut sightings, T0 + SECOND);
    assert_eq!(actions(&done), ["finish 1: F/a.stl > G/b.stl"]);
    world.files.get_mut("G/b.stl").unwrap().size += 1;
    let done = step(&world, &mut sightings, T0 + SECOND);
    assert_eq!(actions(&done), NOTHING);
}

/// The user duplicated a folder with its sidecar, then renamed the original file.
#[test]
fn reconcile_plan_copied_folder_is_no_interrupted_move() {
    let mut world = World::new();
    world.lasting = false;
    world.tagged("F/a.stl", 1);
    let file = world.files["F/a.stl"].clone();
    world.tagged("F copy/a.stl", 1);
    look_like(&mut world, "F copy/a.stl", &file);
    let entry = world.sidecars["F"]["a.stl"].clone();
    let copied = world.sidecars.remove("F copy").unwrap();
    assert_eq!(copied["a.stl"], entry);
    let mut sightings = world.learn();
    world.sidecars.insert("F copy".into(), copied);
    step(&world, &mut sightings, T0 + SECOND);
    world.rename("F/a.stl", "F/b.stl");
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_interrupted_move_is_left_alone_when_unsure() {
    let (world, sightings) = interrupted();
    type Change = fn(&mut World);
    let changes: [(&str, Change); 5] = [
        ("destination differs", |world| {
            let entry = world.sidecars.get_mut("G").unwrap().get_mut("b.stl");
            entry.unwrap().tags.push("edited".into());
        }),
        ("destination item absent", |world| world.delete("G/b.stl")),
        ("another item at the destination", |world| {
            world.rename("G/b.stl", "G/c.stl");
            world.file("G/b.stl");
        }),
        ("source is back", |world| world.file("F/a.stl")),
        ("a third place", |world| {
            world.file("H/a.stl");
            world.entry("H", "a.stl", 1);
        }),
    ];
    for (name, change) in changes {
        let mut world = world.clone();
        change(&mut world);
        let done = step(&world, &mut sightings.clone(), T0 + SECOND);
        assert_eq!(actions(&done), NOTHING, "{name}");
    }
    // By look: another type proves nothing, and an empty file is enough only because the move was noted.
    for (path, size, expected) in [
        ("G/b.stl", 0, &["finish 1: F/a.stl > G/b.stl"][..]),
        ("G/b.obj", 0, &NOTHING[..]),
        ("G/b.obj", 50, &NOTHING[..]),
    ] {
        let (mut world, mut sightings) = (world.clone(), sightings.clone());
        let record = sightings.records.get_mut(&uuid(1)).unwrap();
        (record.file_id, record.size_bytes) = (None, Some(size));
        let key = path.strip_prefix("G/").unwrap();
        record.moving_to = Some(("G".into(), key.into()));
        world.rename("G/b.stl", path);
        world.files.get_mut(path).unwrap().size = size;
        if path != "G/b.stl" {
            world.move_entry(("G", "b.stl"), ("G", "b.obj"));
        }
        let done = step(&world, &mut sightings, T0 + SECOND);
        assert_eq!(actions(&done), expected, "{path} {size}");
        sightings.records.get_mut(&uuid(1)).unwrap().moving_to = None;
        let done = step(&world, &mut sightings, T0 + SECOND);
        assert_eq!(actions(&done), NOTHING, "not noted: {path} {size}");
    }
    let mut cached = world.clone();
    cached.rename_folder("G", ".cache");
    let done = step(&cached, &mut sightings.clone(), T0 + SECOND);
    assert_eq!(actions(&done), NOTHING, "destination in a dot folder");
    let mut third = sightings.clone();
    third.records.get_mut(&uuid(1)).unwrap().key = "z.stl".into();
    let done = step(&world, &mut third, T0 + SECOND);
    assert_eq!(actions(&done), NOTHING, "record at neither place");
    // Without a destination entry it is an ordinary move, with its waits.
    let mut undone = world.clone();
    undone.untag("G", "b.stl");
    let first = step(&undone, &mut sightings.clone(), T0 + SECOND);
    assert_eq!(actions(&first), NOTHING);
    let mut elsewhere = sightings.clone();
    elsewhere.records.clear();
    let done = step(&world, &mut elsewhere, T0 + SECOND);
    assert_eq!(actions(&done), NOTHING, "no record");
}

// Removals.

#[test]
fn reconcile_plan_removal_waits_60_seconds_with_an_id() {
    let (mut world, mut sightings) = one();
    world.delete("F/a.stl");
    let lost = T0 + SECOND;
    let first = step(&world, &mut sightings, lost);
    assert_eq!(first.next_due_ms, Some(60_000));
    let early = step(&world, &mut sightings, lost + 59 * SECOND);
    assert_eq!((actions(&early).len(), early.next_due_ms), (0, Some(1000)));
    let done = step(&world, &mut sightings, lost + 61 * SECOND);
    assert_eq!(actions(&done), ["remove 1: F/a.stl"]);
}

#[test]
fn reconcile_plan_removal_waits_7_days_without_an_id() {
    let (mut world, mut sightings) = one();
    sightings.records.get_mut(&uuid(1)).unwrap().file_id = None;
    world.delete("F/a.stl");
    let early = step(&world, &mut sightings, T0);
    assert_eq!((actions(&early).len(), early.next_due_ms), (0, None));
    let early = step(&world, &mut sightings, T0 + 6 * DAY);
    assert_eq!(actions(&early), NOTHING);
    let done = step(&world, &mut sightings, T0 + 7 * DAY);
    assert_eq!(actions(&done), ["remove 1: F/a.stl"]);
}

#[test]
fn reconcile_plan_legacy_folder_entry_is_never_removed() {
    let mut world = World::new();
    world.folder("Unticked");
    world.entry(".", "Unticked", 1);
    let sightings = world.learn();
    world.delete_folder("Unticked");
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_new_file_of_the_same_type_stops_a_removal() {
    let (mut world, mut sightings) = one();
    world.file("F/used-before.stl");
    step(&world, &mut sightings, T0);
    world.delete("F/used-before.stl");
    step(&world, &mut sightings, T0);
    world.delete("F/a.stl");
    let gone = after(&world, &mut sightings.clone(), 61 * SECOND);
    assert_eq!(gone, ["remove 1: F/a.stl"]);
    for (path, stops) in [
        ("F/new.stl", true),
        ("F/new.STL", true),
        ("F/used-before.stl", true),
        ("F/new.obj", false),
        ("Elsewhere/new.stl", false),
    ] {
        let mut world = world.clone();
        world.file(path);
        let done = after(&world, &mut sightings.clone(), 61 * SECOND);
        assert_eq!(done.is_empty(), stops, "{path}");
    }
    // One that came much later has nothing to do with it.
    step(&world, &mut sightings, T0 + SECOND);
    world.file("F/later.stl");
    let done = step(&world, &mut sightings, T0 + 12 * MINUTE);
    assert_eq!(actions(&done), ["remove 1: F/a.stl"]);
}

#[test]
fn reconcile_plan_icloud_stand_in_stops_a_removal() {
    let (mut world, sightings) = one();
    world.delete("F/a.stl");
    world.file("F/.a.stl.icloud");
    assert_inert(&world, &sightings);
}

// Swapped and renumbered names.

/// Files `1.stl` to `4.stl` in `F`; the first `tagged` of them have entries with the same numbers.
fn numbered(tagged: u8) -> (World, Sightings) {
    let mut world = World::new();
    for number in 1..=tagged {
        world.tagged(&format!("F/{number}.stl"), number);
    }
    let sightings = world.learn();
    (world, sightings)
}

/// 3 becomes 4, 2 becomes 3, 1 becomes 2.
fn shift(world: &mut World) {
    for number in (1..=3).rev() {
        world.rename(&format!("F/{number}.stl"), &format!("F/{}.stl", number + 1));
    }
}

fn swap(world: &mut World) {
    world.rename("F/1.stl", "F/x.stl");
    world.rename("F/2.stl", "F/1.stl");
    world.rename("F/x.stl", "F/2.stl");
}

const SHIFTED: &str = "group 1: F/1.stl > F/2.stl, 2: F/2.stl > F/3.stl, 3: F/3.stl > F/4.stl";

#[test]
fn reconcile_plan_swap_follows_the_files() {
    let (mut world, mut sightings) = numbered(2);
    swap(&mut world);
    assert_eq!(after(&world, &mut sightings, 4 * SECOND), NOTHING);
    let done = step(&world, &mut sightings, T0 + 6 * SECOND);
    let expected = "group 1: F/1.stl > F/2.stl, 2: F/2.stl > F/1.stl";
    assert_eq!(actions(&done), [expected]);
    assert_eq!(done.units.len(), 1);
}

#[test]
fn reconcile_plan_renumbering_follows_the_files() {
    let (mut world, sightings) = numbered(3);
    shift(&mut world);
    let done = after(&world, &mut sightings.clone(), SETTLE);
    assert_eq!(done, [SHIFTED]);
    // Also if a new file took the first name.
    world.file("F/1.stl");
    let done = after(&world, &mut sightings.clone(), SETTLE);
    assert_eq!(done, [SHIFTED]);
}

#[test]
fn reconcile_plan_circle_of_three_and_a_row_are_separate_groups() {
    let (mut world, mut sightings) = numbered(5);
    world.rename("F/3.stl", "F/x.stl");
    world.rename("F/2.stl", "F/3.stl");
    world.rename("F/1.stl", "F/2.stl");
    world.rename("F/x.stl", "F/1.stl");
    world.rename("F/5.stl", "F/6.stl");
    world.rename("F/4.stl", "F/5.stl");
    let mut done = after(&world, &mut sightings, SETTLE);
    done.sort();
    assert_eq!(
        done,
        [
            "group 1: F/1.stl > F/2.stl, 2: F/2.stl > F/3.stl, 3: F/3.stl > F/1.stl",
            "group 4: F/4.stl > F/5.stl, 5: F/5.stl > F/6.stl",
        ]
    );
}

#[test]
fn reconcile_plan_group_with_one_unsure_member_is_left_alone() {
    let (world, sightings) = numbered(3);
    type Change = fn(&mut World, &mut Sightings);
    let changes: [(&str, Change); 6] = [
        ("no trusted ID", |_, sightings| {
            sightings.records.get_mut(&uuid(2)).unwrap().file_id = None;
        }),
        ("one ID twice", |world, _| {
            let file = world.files["F/3.stl"].clone();
            world.files.insert("F/hard-link.stl".into(), file);
        }),
        ("changed extension", |world, _| {
            world.rename("F/4.stl", "F/4.obj");
        }),
        ("last one in another folder", |world, _| {
            world.rename("F/4.stl", "G/4.stl");
        }),
        ("last name has only notes", |world, _| {
            world.entry("F", "4.stl", 7);
            let entry = world.sidecars.get_mut("F").unwrap().get_mut("4.stl");
            entry.unwrap().tags.clear();
        }),
        ("last file deleted", |world, _| world.delete("F/4.stl")),
    ];
    for (name, change) in changes {
        let (mut world, mut sightings) = (world.clone(), sightings.clone());
        shift(&mut world);
        change(&mut world, &mut sightings);
        for wait in LONG {
            let done = after(&world, &mut sightings.clone(), wait);
            assert_eq!(done, NOTHING, "{name} after {wait}");
        }
    }
}

#[test]
fn reconcile_plan_group_with_two_entries_for_one_file_is_left_alone() {
    let (mut world, mut sightings) = numbered(3);
    let id = sightings.records[&uuid(1)].file_id;
    sightings.records.get_mut(&uuid(2)).unwrap().file_id = id;
    world.rename("F/3.stl", "F/4.stl");
    world.rename("F/1.stl", "F/3.stl");
    world.delete("F/2.stl");
    assert_inert(&world, &sightings);
}

#[test]
fn reconcile_plan_new_version_over_an_old_file_is_left_alone() {
    let (mut world, sightings) = numbered(2);
    world.delete("F/1.stl");
    world.rename("F/2.stl", "F/1.stl");
    assert_inert(&world, &sightings);
}

/// Another file under the name is not a loss, so the wait starts when the name goes away.
#[test]
fn reconcile_plan_time_under_another_file_is_no_time_missing() {
    let (mut world, mut sightings) = numbered(2);
    world.delete("F/1.stl");
    world.rename("F/2.stl", "F/1.stl");
    step(&world, &mut sightings, T0 + SECOND);
    world.delete("F/1.stl");
    let gone = T0 + DAY;
    let removal = "remove 1: F/1.stl".to_string();
    let done = actions(&step(&world, &mut sightings, gone));
    assert!(!done.contains(&removal), "{done:?}");
    let done = actions(&step(&world, &mut sightings, gone + REMOVE_AFTER));
    assert!(done.contains(&removal), "{done:?}");
}

#[test]
fn reconcile_plan_save_with_a_tagged_backup_keeps_tags_with_the_names() {
    let mut world = World::new();
    world.tagged("F/model.stl", 1);
    world.tagged("F/model_old.stl", 2);
    let mut sightings = world.learn();
    world.delete("F/model_old.stl");
    world.rename("F/model.stl", "F/model_old.stl");
    world.file("F/model.stl");
    assert_inert(&world, &sightings);
    step(&world, &mut sightings, T0 + SECOND);
    step(&world, &mut sightings, T0 + 2 * SECOND);
    for (number, path) in [(1, "F/model.stl"), (2, "F/model_old.stl")] {
        let id = sightings.records[&uuid(number)].file_id;
        assert_eq!(id, Some(FileId(world.files[path].id)));
    }
}

// Units.

#[test]
fn reconcile_plan_one_unit_per_sidecar_and_per_pair_of_folders() {
    let mut world = World::new();
    for (path, number) in [
        ("F/a.stl", 1),
        ("F/b.stl", 2),
        ("F/c.stl", 3),
        ("F/d.stl", 4),
        ("G/e.stl", 5),
    ] {
        world.tagged(path, number);
    }
    let mut sightings = world.learn();
    world.rename("F/a.stl", "F/a2.stl");
    world.rename("F/b.stl", "F/b2.stl");
    world.rename("F/c.stl", "G/c.stl");
    world.rename("F/d.stl", "G/d.stl");
    step(&world, &mut sightings, T0 + SECOND);
    let done = step(&world, &mut sightings, T0 + 6 * SECOND);
    let sizes: Vec<_> = done.units.iter().map(|unit| unit.actions.len()).collect();
    assert_eq!(sizes, [2, 2]);
}

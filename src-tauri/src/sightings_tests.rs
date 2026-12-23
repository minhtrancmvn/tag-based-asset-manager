use super::*;
use tempfile::{tempdir, TempDir};

const ROOT: &str = "/Volumes/Library";
const A: &str = "11111111-1111-4111-8111-111111111111";
const B: &str = "22222222-2222-4222-8222-222222222222";

fn store() -> (TempDir, SightingsStore) {
    let dir = tempdir().unwrap();
    let store = SightingsStore::new(dir.path());
    (dir, store)
}

fn record(uuid: &str, key: &str) -> Record {
    Record {
        folder: ".".into(),
        key: key.into(),
        kind: "file".into(),
        size_bytes: Some(10),
        modified_at: Some("2026-12-15T00:00:00.000Z".into()),
        file_id: Some(FileId(u64::MAX - 7)),
        entry: serde_json::from_value(serde_json::json!({
            "id": uuid,
            "tags": ["status:printed"],
            "notes": "note",
            "futureField": { "nested": [1, 2.5, null] },
        }))
        .unwrap(),
        sidecar_updated_at: "2026-12-15T00:00:00Z".into(),
        missing_since: Some(5),
        displaced_since: None,
        moving_to: None,
        seen_here: true,
        no_sidecar_since: None,
    }
}

fn copy(uuid: &str, key: &str) -> SavedCopy {
    SavedCopy {
        record: record(uuid, key),
        removed_at: 9,
        back_since: None,
    }
}

/// Applies a new scan that adds a record.
fn add(store: &SightingsStore, uuid: &str, key: &str) {
    let sequence = store.next_sequence();
    let added = store.update("lib", ROOT, Some("volume"), sequence, |sightings| {
        sightings.records.insert(uuid.into(), record(uuid, key));
    });
    assert_eq!(added, Ok(Update::Applied(())));
}

fn saved(store: &SightingsStore) -> Sightings {
    let bytes = store.read("lib").unwrap();
    bytes
        .and_then(|bytes| parse(&bytes, "lib", ROOT))
        .unwrap_or_default()
}

fn modified(store: &SightingsStore) -> std::time::SystemTime {
    let metadata = fs::metadata(store.file_for("lib")).unwrap();
    metadata.modified().unwrap()
}

#[test]
fn sightings_round_trip_keeps_unknown_fields() {
    let (dir, store) = store();
    let mut expected = Sightings::default();
    store
        .update("lib", ROOT, Some("volume"), 1, |sightings| {
            sightings.learned = true;
            sightings.records.insert(A.into(), record(A, "a.stl"));
            sightings.copies.insert(B.into(), copy(B, "b.stl"));
            sightings.first_seen.insert(path_hash("c.stl"), 0);
            expected = sightings.clone();
        })
        .unwrap();
    let reopened = SightingsStore::new(dir.path());
    assert_eq!(saved(&reopened), expected);
    let entry = &saved(&reopened).records[A].entry;
    assert_eq!(
        entry.extra["futureField"],
        serde_json::json!({ "nested": [1, 2.5, null] })
    );
    assert_eq!(saved(&reopened).volume.as_deref(), Some("volume"));
    let text = String::from_utf8(store.read("lib").unwrap().unwrap()).unwrap();
    assert!(!text.contains("c.stl"), "untagged names are not stored");
}

#[test]
fn sightings_unchanged_update_writes_nothing() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let past = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000);
    let file = fs::File::options()
        .write(true)
        .open(store.file_for("lib"))
        .unwrap();
    file.set_modified(past).unwrap();
    drop(file);
    add(&store, A, "a.stl");
    assert_eq!(modified(&store), past);
    add(&store, B, "b.stl");
    assert_ne!(modified(&store), past);
}

#[test]
fn sightings_damaged_file_is_empty() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let good = String::from_utf8(store.read("lib").unwrap().unwrap()).unwrap();
    for damaged in [
        good[..good.len() / 2].to_string(),
        good.replace("\"version\":1", "\"version\":2"),
        String::new(),
    ] {
        fs::write(store.file_for("lib"), damaged).unwrap();
        let seen = store.update("lib", ROOT, None, store.next_sequence(), |sightings| {
            sightings.clone()
        });
        assert_eq!(seen, Ok(Update::Applied(Sightings::default())));
    }
    // It works again afterwards.
    add(&store, B, "b.stl");
    assert!(saved(&store).records.contains_key(B));
}

#[test]
fn sightings_other_root_is_empty() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let sequence = store.next_sequence();
    let seen = store.update("lib", "/other", None, sequence, |s| s.records.len());
    assert_eq!(seen, Ok(Update::Applied(0)));
}

#[test]
fn sightings_volume_change_drops_ids() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let guard = store.begin_write("lib", ROOT);
    guard.save_copies(vec![copy(B, "b.stl")]).unwrap();
    drop(guard);
    assert!(saved(&store).copies[B].record.file_id.is_some());
    let sequence = store.next_sequence();
    store
        .update("lib", ROOT, Some("other"), sequence, |_| ())
        .unwrap();
    let after = saved(&store);
    assert_eq!(after.volume.as_deref(), Some("other"));
    assert_eq!(after.records[A].file_id, None);
    assert_eq!(after.copies[B].record.file_id, None);
    assert_eq!(after.records[A].entry, record(A, "a.stl").entry);
}

#[test]
fn sightings_older_sequence_is_ignored() {
    let (_dir, store) = store();
    let older = store.next_sequence();
    add(&store, A, "a.stl");
    let late = store.update("lib", ROOT, Some("volume"), older, |sightings| {
        sightings.records.clear();
    });
    assert_eq!(late, Ok(Update::Ignored));
    assert!(saved(&store).records.contains_key(A));
}

#[test]
fn sightings_scan_started_before_a_write_is_ignored() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let clear = |sequence| {
        store.update("lib", ROOT, Some("volume"), sequence, |sightings| {
            sightings.records.clear();
        })
    };
    let started = store.next_sequence();
    drop(store.begin_write("lib", ROOT));
    assert_eq!(clear(started), Ok(Update::Ignored));
    // `forget` counts as a write too.
    let started = store.next_sequence();
    store.forget("lib", ROOT, &A.to_uppercase()).unwrap();
    assert!(saved(&store).records.is_empty());
    assert_eq!(clear(started), Ok(Update::Ignored));
    assert_eq!(clear(store.next_sequence()), Ok(Update::Applied(())));
}

#[test]
fn sightings_scan_during_a_write_is_ignored() {
    let (_dir, store) = store();
    let scan = || {
        let sequence = store.next_sequence();
        store.update("lib", ROOT, None, sequence, |_| ())
    };
    let guard = store.begin_write("lib", ROOT);
    assert_eq!(scan(), Ok(Update::Ignored));
    // Another library isn't held up.
    let other = store.update("other", ROOT, None, store.next_sequence(), |_| ());
    assert_eq!(other, Ok(Update::Applied(())));
    drop(guard);
    assert_eq!(scan(), Ok(Update::Applied(())));
    // A panic ends the write as well.
    let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = store.begin_write("lib", ROOT);
        panic!("write failed");
    }));
    assert!(panicked.is_err());
    assert_eq!(scan(), Ok(Update::Applied(())));
}

#[test]
fn sightings_copies_are_saved_after_a_newer_scan() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let guard = store.begin_write("lib", ROOT);
    let sequence = store.next_sequence();
    let scan = store.update("lib", ROOT, Some("volume"), sequence, |sightings| {
        sightings.records.clear();
    });
    assert_eq!(scan, Ok(Update::Ignored));
    guard.save_copies(vec![copy(A, "a.stl")]).unwrap();
    let during = saved(&store);
    assert!(during.records.contains_key(A), "the record stays for now");
    assert_eq!(during.copies[A], copy(A, "a.stl"));
    guard
        .finish_unit(BTreeMap::from([(A.to_string(), None)]))
        .unwrap();
    let removed = saved(&store);
    assert!(removed.records.is_empty());
    assert!(removed.copies.contains_key(A));
    // Restored somewhere else: the record is back and the copy ends.
    guard
        .finish_unit(BTreeMap::from([(
            A.to_string(),
            Some(record(A, "new.stl")),
        )]))
        .unwrap();
    let restored = saved(&store);
    assert_eq!(restored.records[A].key, "new.stl");
    assert!(restored.copies.is_empty());
}

#[test]
fn sightings_save_copies_after_delete_fails() {
    let (_dir, store) = store();
    let guard = store.begin_write("lib", ROOT);
    store.delete("lib");
    assert!(guard.save_copies(vec![copy(A, "a.stl")]).is_err());
    assert!(guard.finish_unit(BTreeMap::new()).is_err());
    assert!(!store.file_for("lib").exists());
}

#[test]
fn sightings_no_save_after_delete() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    assert!(store.file_for("lib").exists());
    store.delete("lib");
    assert!(!store.file_for("lib").exists());
    let late = store.update("lib", ROOT, None, store.next_sequence(), |_| ());
    assert!(late.is_err());
    assert!(store.forget("lib", ROOT, A).is_err());
    assert!(!store.file_for("lib").exists());
}

#[cfg(unix)]
#[test]
fn sightings_failed_write_keeps_old_file() {
    use std::os::unix::fs::PermissionsExt;
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let before = store.read("lib").unwrap();
    let allow = |mode| fs::set_permissions(&store.dir, fs::Permissions::from_mode(mode)).unwrap();
    allow(0o500);
    let guard = store.begin_write("lib", ROOT);
    let copies = guard.save_copies(vec![copy(A, "a.stl")]);
    drop(guard);
    let sequence = store.next_sequence();
    let scan = store.update("lib", ROOT, Some("volume"), sequence, |sightings| {
        sightings.records.clear();
    });
    allow(0o700);
    assert!(copies.is_err());
    assert!(scan.is_err());
    assert_eq!(store.read("lib").unwrap(), before);
    assert_eq!(fs::read_dir(&store.dir).unwrap().count(), 1);

    // A file that exists but can't be read is not replaced either.
    let file = store.file_for("lib");
    fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap();
    let unread = store.forget("lib", ROOT, A);
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    assert!(unread.is_err());
    assert_eq!(store.read("lib").unwrap(), before);
}

/// Its ID can't be learned again, so nothing could tell a renamed item from a deleted one.
#[test]
fn sightings_volume_change_leaves_a_missing_item_alone() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let mut present = record(B, "b.stl");
    present.missing_since = None;
    store
        .update(
            "lib",
            ROOT,
            Some("volume"),
            store.next_sequence(),
            |sightings| {
                sightings.records.insert(B.into(), present);
            },
        )
        .unwrap();
    store
        .update("lib", ROOT, Some("other"), store.next_sequence(), |_| ())
        .unwrap();
    let records = saved(&store).records;
    assert_eq!(
        (records[A].seen_here, records[A].missing_since),
        (false, None)
    );
    assert!(records[B].seen_here);
}

#[test]
fn sightings_forget_also_drops_the_copy() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let guard = store.begin_write("lib", ROOT);
    guard
        .save_copies(vec![copy(A, "a.stl"), copy(B, "b.stl")])
        .unwrap();
    drop(guard);
    store.forget("lib", ROOT, A).unwrap();
    let left = saved(&store);
    assert!(left.records.is_empty());
    assert_eq!(left.copies.keys().collect::<Vec<_>>(), [B]);
}

#[test]
fn sightings_too_large_file_is_not_written() {
    let (_dir, mut store) = store();
    add(&store, A, "a.stl");
    let before = store.read("lib").unwrap();
    store.max_bytes = before.as_ref().unwrap().len() as u64 + 10;
    let guard = store.begin_write("lib", ROOT);
    assert!(guard.save_copies(vec![copy(B, "b.stl")]).is_err());
    drop(guard);
    assert_eq!(store.read("lib").unwrap(), before);
}

#[test]
fn sightings_sweep_deletes_only_leftovers() {
    let (_dir, store) = store();
    add(&store, A, "a.stl");
    let gone = store.file_for("gone");
    let temporary = store.dir.join(".sightings-1.tmp");
    let other = store.dir.join("notes.txt");
    for path in [&gone, &temporary, &other] {
        fs::write(path, "x").unwrap();
    }
    store.sweep(&["lib".into()]);
    assert!(!gone.exists() && !temporary.exists());
    assert!(other.exists());
    assert_eq!(saved(&store).records.len(), 1);
}

use super::tag_rename::{
    apply_tag_rename_domain, normalize_mapping, preview_tag_rename_domain, FsPreviewEnv,
    RenameMode, RenamePreviewOutcome, RenamePreviewRequest,
};
use super::*;
use crate::reconcile_apply::{
    reconcile_with, record_scan, ReconcileOutcome, SaveCopies, Tools, Write,
};
use crate::sightings::{Millis, SavedCopy, Update, WriteGuard};
use std::cell::{Cell, RefCell};
use std::time::Duration;

/// Shares `Library` and its helpers.
#[path = "asset_move_tests.rs"]
mod asset_move_tests;
#[path = "drop_add_tests.rs"]
mod drop_add_tests;
#[path = "duplicates_tests.rs"]
mod duplicates_tests;
#[path = "library_move_tests.rs"]
mod library_move_tests;
#[path = "undo_delete_tests.rs"]
mod undo_delete_tests;
#[path = "unpack_tests.rs"]
mod unpack_tests;

const T0: Millis = 1_800_000_000_000;
const SECOND: Millis = 1000;
const DAY: Millis = 24 * 60 * 60 * SECOND;
const OLD: &str = "2026-10-05T00:00:00Z";

/// A library on disk, scanned and cleaned up at times the test chooses.
struct Library {
    dir: tempfile::TempDir,
    root: PathBuf,
    state: BackendState,
    now: Cell<Millis>,
}

fn uuid(number: u8) -> String {
    format!("{number:08}-1111-4111-8111-111111111111")
}

impl Library {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap().join("library");
        fs::create_dir(&root).unwrap();
        let state = BackendState::load(dir.path().join("app/settings.json")).unwrap();
        let root_path = root.to_str().unwrap().to_string();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "library".into(),
                    name: "library".into(),
                    root_path,
                    asset_count: 0,
                    last_scan_at: None,
                });
                Ok(())
            })
            .unwrap();
        Self {
            dir,
            root,
            state,
            now: Cell::new(T0),
        }
    }

    /// Each file with its own size.
    fn file(&self, path: &str) {
        let path_on_disk = self.root.join(path);
        fs::create_dir_all(path_on_disk.parent().unwrap()).unwrap();
        fs::write(path_on_disk, format!("content of {path}")).unwrap();
    }

    fn sidecar_with(&self, folder: &str, updated_at: &str, entries: &[(&str, u8)]) {
        let items: serde_json::Map<_, _> = entries
            .iter()
            .map(|(key, number)| (key.to_string(), entry(*number)))
            .collect();
        let json = serde_json::json!({
            "schemaVersion": 1, "updatedAt": updated_at, "futureTop": true, "items": items,
        });
        fs::create_dir_all(self.root.join(folder)).unwrap();
        fs::write(self.sidecar_path(folder), json.to_string()).unwrap();
    }

    fn sidecar(&self, folder: &str, entries: &[(&str, u8)]) {
        self.sidecar_with(folder, OLD, entries);
    }

    fn sidecar_path(&self, folder: &str) -> PathBuf {
        self.root.join(folder).join(manifest::MANIFEST_NAME)
    }

    fn bytes(&self, folder: &str) -> Option<Vec<u8>> {
        fs::read(self.sidecar_path(folder)).ok()
    }

    /// Key and entry number, after checking that each entry kept everything it had.
    fn entries(&self, folder: &str) -> Vec<(String, u8)> {
        let Some(bytes) = self.bytes(folder) else {
            return Vec::new();
        };
        let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(json["futureTop"].as_bool().unwrap_or(true));
        let items = json["items"].as_object().unwrap();
        items
            .iter()
            .map(|(key, value)| {
                let number = value["id"].as_str().unwrap()[..8].parse().unwrap();
                assert_eq!(*value, entry(number), "{key}");
                (key.clone(), number)
            })
            .collect()
    }

    fn rename(&self, from: &str, to: &str) {
        let to = self.root.join(to);
        fs::create_dir_all(to.parent().unwrap()).unwrap();
        fs::rename(self.root.join(from), to).unwrap();
    }

    fn delete(&self, path: &str) {
        fs::remove_file(self.root.join(path)).unwrap();
    }

    fn scan(&self) -> Option<u64> {
        let sequence = self.state.sightings().next_sequence();
        let (result, seen) =
            scan_tree_observed(&self.root, "library", "scan", |_| {}, || false).unwrap();
        let root = self.root.to_str().unwrap();
        record_scan(&self.state, root, sequence, &result, &seen, self.now.get())
    }

    fn later(&self, time: Millis) {
        self.now.set(self.now.get() + time);
    }

    /// Two scans, 61 seconds apart: everything found by the first one is ready after the second.
    fn settle(&self) -> Option<u64> {
        self.later(SECOND);
        self.scan();
        self.later(61 * SECOND);
        self.scan()
    }

    fn run_with(&self, write: &Write, save: &SaveCopies) -> ReconcileOutcome {
        let clock = || self.now.get();
        let tools = Tools {
            clock: &clock,
            write,
            save,
        };
        reconcile_with(&self.state, "library", "run", &tools).unwrap()
    }

    fn write_with(&self, write: &Write) -> ReconcileOutcome {
        self.run_with(write, &save)
    }

    fn run(&self) -> ReconcileOutcome {
        self.write_with(&manifest::write_atomic)
    }

    /// Numbers of the saved copies on disk.
    fn copies(&self) -> Vec<u8> {
        let folder = self.dir.path().join("app/sightings");
        let file = fs::read_dir(folder).unwrap().next().unwrap().unwrap();
        let json: serde_json::Value =
            serde_json::from_slice(&fs::read(file.path()).unwrap()).unwrap();
        let copies = json["sightings"]["copies"].as_object().unwrap();
        copies.keys().map(|id| id[..8].parse().unwrap()).collect()
    }
}

fn save(guard: &WriteGuard, copies: Vec<SavedCopy>) -> Result<(), String> {
    guard.save_copies(copies)
}

fn entry(number: u8) -> serde_json::Value {
    serde_json::json!({
        "id": uuid(number), "tags": [format!("tag:{number}")], "notes": format!("note {number}"),
        "futureField": number,
    })
}

fn keys(entries: &[(&str, u8)]) -> Vec<(String, u8)> {
    entries
        .iter()
        .map(|(key, number)| (key.to_string(), *number))
        .collect()
}

/// Moved, removed, restored, failed writes, failed copies.
fn counts(outcome: &ReconcileOutcome) -> [usize; 5] {
    [
        outcome.moved.count,
        outcome.removed.count,
        outcome.restored.count,
        outcome.failed_writes.count,
        outcome.failed_copies.count,
    ]
}

const NOTHING: [usize; 5] = [0; 5];

fn paths(tally: &crate::reconcile_apply::Tally) -> (&str, Option<&str>) {
    let first = tally.first.as_ref().unwrap();
    (first.path.as_str(), first.to.as_deref())
}

/// `F/a.stl` and `F/keep.stl` with entries 1 and 2, seen once.
fn one() -> Library {
    let library = Library::new();
    library.file("F/a.stl");
    library.file("F/keep.stl");
    library.sidecar("F", &[("a.stl", 1), ("keep.stl", 2)]);
    library.scan();
    library
}

/// `one`, with `F/a.stl` moved to `G/a.stl` and a plan ready to follow it.
fn between() -> Library {
    let library = one();
    library.sidecar("G", &[]);
    library.scan();
    library.rename("F/a.stl", "G/a.stl");
    assert_eq!(library.settle(), Some(0));
    library
}

#[test]
fn reconcile_apply_move_keeps_everything_else() {
    let library = one();
    library.rename("F/a.stl", "F/b.stl");
    assert_eq!(library.settle(), Some(0));
    let outcome = library.run();
    assert_eq!(
        (outcome.status, counts(&outcome)),
        ("done", [1, 0, 0, 0, 0])
    );
    assert_eq!(paths(&outcome.moved), ("F/a.stl", Some("F/b.stl")));
    assert_eq!(library.entries("F"), keys(&[("b.stl", 1), ("keep.stl", 2)]));
    let text = String::from_utf8(library.bytes("F").unwrap()).unwrap();
    assert!(text.contains(OLD), "updatedAt stays");
    assert!(text.contains("futureTop"));
    assert_eq!(
        fs::read(library.root.join("F/b.stl")).unwrap(),
        b"content of F/a.stl"
    );
    // The plan is used up, and the next scan finds nothing to do.
    assert_eq!(library.run().status, "nothing");
    assert_eq!(library.settle(), None);
}

#[test]
fn reconcile_apply_group() {
    let library = Library::new();
    for name in ["1.stl", "2.stl", "3.stl", "keep.stl"] {
        library.file(name);
    }
    library.sidecar(
        ".",
        &[("1.stl", 1), ("2.stl", 2), ("3.stl", 3), ("keep.stl", 4)],
    );
    library.scan();
    library.rename("3.stl", "4.stl");
    library.rename("2.stl", "3.stl");
    library.rename("1.stl", "2.stl");
    library.settle();
    let writes = Cell::new(0);
    let outcome = library.write_with(&|path, expected, bytes| {
        writes.set(writes.get() + 1);
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(counts(&outcome), [3, 0, 0, 0, 0]);
    assert_eq!(writes.get(), 1);
    let expected = [("2.stl", 1), ("3.stl", 2), ("4.stl", 3), ("keep.stl", 4)];
    assert_eq!(library.entries("."), keys(&expected));
    assert_eq!(library.settle(), None);
}

#[test]
fn reconcile_apply_group_is_all_or_nothing() {
    let library = Library::new();
    library.file("1.stl");
    library.file("2.stl");
    library.sidecar(".", &[("1.stl", 1), ("2.stl", 2)]);
    library.scan();
    library.rename("1.stl", "x");
    library.rename("2.stl", "1.stl");
    library.rename("x", "2.stl");
    library.settle();
    // One of the two is replaced by another file before the write.
    library.delete("2.stl");
    library.file("other.stl");
    library.rename("other.stl", "2.stl");
    let before = library.bytes(".");
    assert_eq!(counts(&library.run()), NOTHING);
    assert_eq!(library.bytes("."), before);
}

#[test]
fn reconcile_apply_removal_and_restore() {
    let library = one();
    let away = library.dir.path().join("away.stl");
    fs::rename(library.root.join("F/a.stl"), &away).unwrap();
    library.settle();
    let outcome = library.run();
    assert_eq!(
        (outcome.status, counts(&outcome)),
        ("done", [0, 1, 0, 0, 0])
    );
    assert_eq!(paths(&outcome.removed), ("F/a.stl", None));
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
    assert_eq!(library.copies(), [1]);

    library.later(DAY);
    fs::rename(&away, library.root.join("F/a.stl")).unwrap();
    library.settle();
    let outcome = library.run();
    assert_eq!(counts(&outcome), [0, 0, 1, 0, 0]);
    assert_eq!(paths(&outcome.restored), ("F/a.stl", None));
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    assert!(library.copies().is_empty());
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn reconcile_apply_case_only_rename() {
    let library = one();
    library.rename("F/a.stl", "F/A.stl");
    library.settle();
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    assert_eq!(library.entries("F"), keys(&[("A.stl", 1), ("keep.stl", 2)]));
}

// Something changes between the scan and the write.

#[test]
fn reconcile_apply_file_is_back() {
    for (path, to) in [("F/a.stl", Some("F/b.stl")), ("F/a.stl", None)] {
        let library = one();
        match to {
            Some(to) => library.rename(path, to),
            None => library.delete(path),
        }
        assert_eq!(library.settle(), Some(0));
        library.file(path);
        let before = library.bytes("F");
        let outcome = library.run();
        assert_eq!((outcome.status, counts(&outcome)), ("nothing", NOTHING));
        assert_eq!(library.bytes("F"), before);
    }
}

#[test]
fn reconcile_apply_cloud_stand_in_arrives() {
    let library = one();
    library.delete("F/a.stl");
    assert_eq!(library.settle(), Some(0));
    library.file("F/.a.stl.icloud");
    assert_eq!(counts(&library.run()), NOTHING);
}

#[test]
fn reconcile_apply_entry_changed() {
    for removal in [false, true] {
        let library = one();
        if removal {
            library.delete("F/a.stl");
        } else {
            library.rename("F/a.stl", "F/b.stl");
        }
        assert_eq!(library.settle(), Some(0));
        // Another computer edited the entry.
        library.sidecar("F", &[("a.stl", 7), ("keep.stl", 2)]);
        assert_eq!(counts(&library.run()), NOTHING);
        assert_eq!(library.entries("F"), keys(&[("a.stl", 7), ("keep.stl", 2)]));
    }
}

#[test]
fn reconcile_apply_unrelated_entry_changed() {
    let library = one();
    library.rename("F/a.stl", "F/b.stl");
    library.settle();
    library.sidecar("F", &[("a.stl", 1), ("keep.stl", 8)]);
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    assert_eq!(library.entries("F"), keys(&[("b.stl", 1), ("keep.stl", 8)]));
}

#[test]
fn reconcile_apply_target_got_an_entry() {
    let library = one();
    library.rename("F/a.stl", "F/b.stl");
    library.settle();
    let entries = [("a.stl", 1), ("b.stl", 7), ("keep.stl", 2)];
    library.sidecar("F", &entries);
    assert_eq!(counts(&library.run()), NOTHING);
    assert_eq!(library.entries("F"), keys(&entries));
}

#[test]
fn reconcile_apply_target_was_replaced() {
    let library = one();
    library.rename("F/a.stl", "F/b.stl");
    library.settle();
    library.file("other.stl");
    library.rename("other.stl", "F/b.stl");
    assert_eq!(counts(&library.run()), NOTHING);
}

#[test]
fn reconcile_apply_targets_own_sidecar_arrived() {
    let library = Library::new();
    library.file("Dragon/a.stl");
    library.sidecar(".", &[("Dragon", 1)]);
    library.scan();
    library.rename("Dragon", "Dragons");
    assert_eq!(library.settle(), Some(0));
    library.sidecar("Dragons", &[(".", 7)]);
    assert_eq!(counts(&library.run()), NOTHING);
    fs::remove_file(library.sidecar_path("Dragons")).unwrap();
    library.settle();
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
}

#[test]
fn reconcile_apply_sidecar_changed_during_the_write() {
    let library = one();
    library.rename("F/a.stl", "F/b.stl");
    library.settle();
    let outcome = library.write_with(&|path, expected, bytes| {
        library.sidecar("F", &[("a.stl", 1), ("keep.stl", 9)]);
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(counts(&outcome), [0, 0, 0, 1, 0]);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 9)]));
}

#[cfg(unix)]
#[test]
fn reconcile_apply_symlinked_folder_is_refused() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    let outside = library.dir.path().join("outside");
    fs::rename(library.root.join("F"), &outside).unwrap();
    std::os::unix::fs::symlink(&outside, library.root.join("F")).unwrap();
    let before = library.bytes("F");
    assert_eq!(counts(&library.run()), NOTHING);
    assert_eq!(library.bytes("F"), before);
}

// Copies.

#[test]
fn reconcile_apply_failed_copy_writes_nothing() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    let before = library.bytes("F");
    let outcome = library.run_with(&|_, _, _| panic!("nothing may be written"), &|_, _| {
        Err("disk full".into())
    });
    assert_eq!(
        (outcome.status, counts(&outcome)),
        ("nothing", [0, 0, 0, 0, 1])
    );
    assert_eq!(paths(&outcome.failed_copies), ("F", None));
    assert_eq!(library.bytes("F"), before);
}

#[test]
fn reconcile_apply_two_removals_leave_both_copies() {
    let library = one();
    library.file("G/c.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.scan();
    library.delete("F/a.stl");
    library.delete("G/c.stl");
    library.settle();
    assert_eq!(counts(&library.run()), [0, 2, 0, 0, 0]);
    assert_eq!(library.copies(), [1, 3]);
}

#[test]
fn reconcile_apply_scan_during_a_removal_keeps_the_copy() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    let outcome = library.run_with(&manifest::write_atomic, &|guard, copies| {
        guard.save_copies(copies)?;
        assert_eq!(library.scan(), Some(5000), "the scan is not applied");
        Ok(())
    });
    assert_eq!(counts(&outcome), [0, 1, 0, 0, 0]);
    assert_eq!(library.copies(), [1]);
}

#[test]
fn reconcile_apply_scan_that_began_before_the_write_is_ignored() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    let sequence = library.state.sightings().next_sequence();
    let (result, seen) =
        scan_tree_observed(&library.root, "library", "scan", |_| {}, || false).unwrap();
    library.run();
    let root = library.root.to_str().unwrap();
    let due = record_scan(&library.state, root, sequence, &result, &seen, T0 + DAY);
    assert_eq!(due, Some(5000));
    assert_eq!(library.copies(), [1]);
}

#[test]
fn reconcile_apply_failed_write_is_tried_again_after_5_minutes() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    let tries = Cell::new(0);
    let failing = |_: &Path, _: Option<&[u8]>, _: &[u8]| {
        tries.set(tries.get() + 1);
        Err("read-only".to_string())
    };
    let outcome = library.write_with(&failing);
    assert_eq!(
        (outcome.status, counts(&outcome)),
        ("nothing", [0, 0, 0, 1, 0])
    );
    assert_eq!(paths(&outcome.failed_writes), ("F", None));
    // It stays reported, but isn't tried again yet.
    library.later(100 * SECOND);
    assert_eq!(library.scan(), Some(200_000));
    assert_eq!(counts(&library.write_with(&failing)), [0, 0, 0, 1, 0]);
    assert_eq!(tries.get(), 1);
    library.later(200 * SECOND);
    assert_eq!(library.scan(), Some(0));
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
    assert_eq!(library.copies(), [1]);
}

#[test]
fn reconcile_apply_failed_write_is_tried_again_when_the_sidecar_changes() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    library.write_with(&|_, _, _| Err("read-only".into()));
    library.sidecar("F", &[("a.stl", 1), ("keep.stl", 5)]);
    library.later(SECOND);
    assert_eq!(library.scan(), Some(0));
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);
}

#[test]
fn reconcile_apply_one_failing_folder_does_not_hold_up_another() {
    let library = one();
    library.file("G/c.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.scan();
    library.delete("F/a.stl");
    library.delete("G/c.stl");
    library.settle();
    let outcome = library.write_with(&|path, expected, bytes| {
        if path.starts_with(library.root.join("F")) {
            return Err("read-only".into());
        }
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(
        (outcome.status, counts(&outcome)),
        ("done", [0, 1, 0, 1, 0])
    );
    assert!(library.entries("G").is_empty());
}

// Plans.

#[test]
fn reconcile_apply_incomplete_scan_restores_at_the_same_path() {
    let library = one();
    let away = library.dir.path().join("away.stl");
    fs::rename(library.root.join("F/a.stl"), &away).unwrap();
    library.settle();
    library.run();
    fs::rename(&away, library.root.join("F/a.stl")).unwrap();
    fs::create_dir(library.root.join("Broken")).unwrap();
    fs::write(library.sidecar_path("Broken"), b"{").unwrap();
    assert_eq!(library.settle(), Some(0));
    assert_eq!(counts(&library.run()), [0, 0, 1, 0, 0]);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn reconcile_apply_old_plan_is_refused() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    library.later(60 * SECOND);
    assert_eq!(counts(&library.run()), NOTHING);
    library.scan();
    library.later(59 * SECOND);
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);
}

#[test]
fn reconcile_apply_plan_of_an_older_scan_is_refused() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    // A newer scan was applied but its plan isn't stored yet.
    let store = library.state.sightings();
    let root = library.root.to_str().unwrap();
    let volume = RootVolume::read(&library.root).identity;
    let sequence = store.next_sequence();
    let update = store.update("library", root, volume.as_deref(), sequence, |_| ());
    assert_eq!(update, Ok(Update::Applied(())));
    assert_eq!(counts(&library.run()), NOTHING);
}

// Between two folders.

#[test]
fn reconcile_apply_move_between_folders_writes_the_destination_first() {
    let library = between();
    let order = RefCell::new(Vec::new());
    let outcome = library.write_with(&|path, expected, bytes| {
        let folder = path.parent().unwrap().file_name().unwrap();
        order
            .borrow_mut()
            .push(folder.to_str().unwrap().to_string());
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(counts(&outcome), [1, 0, 0, 0, 0]);
    assert_eq!(paths(&outcome.moved), ("F/a.stl", Some("G/a.stl")));
    assert_eq!(*order.borrow(), ["G", "F"]);
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
    assert_eq!(library.entries("G"), keys(&[("a.stl", 1)]));
}

#[test]
fn reconcile_apply_many_moves_write_each_sidecar_once() {
    let library = Library::new();
    for name in ["1.stl", "2.stl", "3.stl"] {
        library.file(&format!("F/{name}"));
    }
    library.sidecar("F", &[("1.stl", 1), ("2.stl", 2), ("3.stl", 3)]);
    library.sidecar("G", &[]);
    library.scan();
    for name in ["1.stl", "2.stl", "3.stl"] {
        library.rename(&format!("F/{name}"), &format!("G/{name}"));
    }
    library.settle();
    let order = RefCell::new(Vec::new());
    let outcome = library.write_with(&|path, expected, bytes| {
        let folder = path.parent().unwrap().file_name().unwrap();
        order
            .borrow_mut()
            .push(folder.to_str().unwrap().to_string());
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(counts(&outcome), [3, 0, 0, 0, 0]);
    assert_eq!(*order.borrow(), ["G", "F"]);
    assert!(library.entries("F").is_empty());
    let expected = [("1.stl", 1), ("2.stl", 2), ("3.stl", 3)];
    assert_eq!(library.entries("G"), keys(&expected));
}

/// macOS 13 and older show an online-only sidecar under another name.
#[test]
fn reconcile_apply_online_only_sidecar_is_not_replaced() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);
    let stand_in = library.root.join("F/..asset-tags.json.icloud");
    library.file("F/a.stl");
    // Evicted before the scan.
    fs::rename(library.sidecar_path("F"), &stand_in).unwrap();
    library.settle();
    assert_eq!(counts(&library.run()), NOTHING);
    assert_eq!(library.bytes("F"), None);
    // Evicted between the scan and the write.
    fs::rename(&stand_in, library.sidecar_path("F")).unwrap();
    assert_eq!(library.settle(), Some(0));
    fs::rename(library.sidecar_path("F"), &stand_in).unwrap();
    assert_eq!(counts(&library.run()), NOTHING);
    assert_eq!(library.bytes("F"), None);
}

#[test]
fn reconcile_apply_destination_write_fails() {
    let library = between();
    let outcome = library.write_with(&|_, _, _| Err("stopped".into()));
    assert_eq!(counts(&outcome), [0, 0, 0, 1, 0]);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    assert!(library.entries("G").is_empty());
}

/// Stops after the destination was written, so the entry exists twice.
fn half_moved() -> Library {
    let library = between();
    let outcome = library.write_with(&|path, expected, bytes| {
        if path.starts_with(library.root.join("F")) {
            return Err("stopped".into());
        }
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(counts(&outcome), [0, 0, 0, 1, 0]);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    assert_eq!(library.entries("G"), keys(&[("a.stl", 1)]));
    library.later(300 * SECOND);
    library
}

#[test]
fn reconcile_apply_interrupted_move_is_finished() {
    let library = half_moved();
    assert_eq!(library.scan(), Some(0));
    let outcome = library.run();
    assert_eq!(
        (outcome.status, counts(&outcome)),
        ("done", [1, 0, 0, 0, 0])
    );
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
    assert_eq!(library.entries("G"), keys(&[("a.stl", 1)]));
    assert!(library.copies().is_empty());
    // The record moved along: another rename is followed.
    library.rename("G/a.stl", "G/b.stl");
    library.settle();
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    assert_eq!(library.entries("G"), keys(&[("b.stl", 1)]));
}

#[test]
fn reconcile_apply_destination_changed_before_the_finish() {
    for entries in [&[][..], &[("a.stl", 7)][..]] {
        let library = half_moved();
        assert_eq!(library.scan(), Some(0));
        library.sidecar("G", entries);
        assert_eq!(
            counts(&library.run()),
            [0, 0, 0, 1, 0],
            "still the old failure"
        );
        assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    }
}

#[test]
fn reconcile_apply_sightings_lost_between_the_writes() {
    let library = half_moved();
    fs::remove_dir_all(library.dir.path().join("app/sightings")).unwrap();
    library.settle();
    library.run();
    library.settle();
    library.run();
    assert_eq!(library.entries("G"), keys(&[("a.stl", 1)]));
}

#[test]
fn reconcile_apply_two_computers_write_the_same_bytes() {
    let write = || {
        let library = Library::new();
        for path in ["F/a.stl", "G/c.stl"] {
            library.file(path);
        }
        library.sidecar_with("F", "2026-12-01T00:00:00Z", &[("a.stl", 1)]);
        library.sidecar_with("G", "2026-12-02T00:00:00Z", &[("c.stl", 3)]);
        library
    };
    let (first, second) = (write(), write());
    second.later(DAY);
    for library in [&first, &second] {
        library.scan();
        library.rename("F/a.stl", "New/a.stl");
        library.rename("G/c.stl", "New/c.stl");
        library.settle();
        assert_eq!(counts(&library.run()), [2, 0, 0, 0, 0]);
        assert_eq!(library.entries("New"), keys(&[("a.stl", 1), ("c.stl", 3)]));
    }
    for folder in ["F", "G", "New"] {
        assert!(first.bytes(folder).is_some());
        assert_eq!(first.bytes(folder), second.bytes(folder), "{folder}");
    }
}

#[test]
fn reconcile_apply_new_sidecar_takes_the_latest_time() {
    let (early, late) = ("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z");
    for (first, second) in [(early, late), (late, early)] {
        let library = Library::new();
        library.file("F/a.stl");
        library.file("G/c.stl");
        library.sidecar_with("F", first, &[("a.stl", 1)]);
        library.sidecar_with("G", second, &[("c.stl", 3)]);
        library.scan();
        for folder in ["F", "G"] {
            library.rename(folder, &format!("../{folder}"));
        }
        library.settle();
        library.run();
        library.later(DAY);
        library.rename("../F/a.stl", "New/a.stl");
        library.rename("../G/c.stl", "New/c.stl");
        library.settle();
        assert_eq!(counts(&library.run()), [0, 0, 2, 0, 0]);
        let text = String::from_utf8(library.bytes("New").unwrap()).unwrap();
        assert!(text.contains(late), "{text}");
    }
}

// Around the run.

#[test]
fn reconcile_apply_renamed_back_before_the_next_scan() {
    let library = one();
    library.rename("F/a.stl", "F/b.stl");
    library.settle();
    library.run();
    library.rename("F/b.stl", "F/a.stl");
    library.settle();
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn reconcile_apply_library_removed_during_a_write() {
    let library = one();
    library.file("G/c.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.scan();
    library.delete("F/a.stl");
    library.delete("G/c.stl");
    library.settle();
    let writes = Cell::new(0);
    let outcome = library.write_with(&|path, expected, bytes| {
        writes.set(writes.get() + 1);
        library
            .state
            .mutate(|inner| {
                inner.libraries.clear();
                Ok(())
            })
            .unwrap();
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!((outcome.status, writes.get()), ("cancelled", 1));
}

#[test]
fn reconcile_apply_cancel_stops_before_the_next_unit() {
    let library = one();
    library.file("G/c.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.scan();
    library.delete("F/a.stl");
    library.delete("G/c.stl");
    library.settle();
    let outcome = library.write_with(&|path, expected, bytes| {
        assert!(cancel_scan_domain(&library.state, "library", "run").unwrap());
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(
        (outcome.status, counts(&outcome)),
        ("cancelled", [0, 1, 0, 0, 0])
    );
    assert!(library
        .state
        .inner
        .lock()
        .unwrap()
        .scan_cancellations
        .is_empty());
}

#[test]
fn reconcile_apply_an_edit_gets_in_between_two_units() {
    let library = one();
    library.file("G/c.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.scan();
    library.delete("F/a.stl");
    library.delete("G/c.stl");
    library.settle();
    let order = Arc::new(Mutex::new(Vec::new()));
    let edit = RefCell::new(None);
    library.write_with(&|path, expected, bytes| {
        order.lock().unwrap().push("unit");
        if edit.borrow().is_none() {
            let (state, order) = (library.state.clone(), order.clone());
            *edit.borrow_mut() = Some(std::thread::spawn(move || {
                let _guard = state.sidecar_write_guard();
                order.lock().unwrap().push("edit");
            }));
            std::thread::sleep(Duration::from_millis(100));
        }
        manifest::write_atomic(path, expected, bytes)
    });
    edit.take().unwrap().join().unwrap();
    assert_eq!(*order.lock().unwrap(), ["unit", "edit", "unit"]);
}

#[test]
fn reconcile_apply_holds_only_the_sidecar_lock_while_writing() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    library.write_with(&|path, expected, bytes| {
        assert!(library.state.sidecar_writes.try_lock().is_err());
        assert!(library.state.inner.try_lock().is_ok());
        manifest::write_atomic(path, expected, bytes)
    });
}

#[test]
fn reconcile_apply_voids_a_rename_preview_and_a_running_refresh() {
    let library = one();
    library.rename("F/a.stl", "F/b.stl");
    library.settle();
    let request = RenamePreviewRequest {
        library_id: "library".into(),
        scan_id: "preview".into(),
        mode: RenameMode::Prefix,
        source: "tag".into(),
        destination: "label".into(),
        normalized_mapping: normalize_mapping(RenameMode::Prefix, "tag", "label").unwrap(),
        saved_search_replacements: vec![],
    };
    let outcome =
        preview_tag_rename_domain(&library.state, request, |_| {}, &mut FsPreviewEnv).unwrap();
    let RenamePreviewOutcome::Ready { preview } = outcome else {
        panic!("expected a ready preview");
    };
    let refresh = refresh_blocking(
        &library.state,
        "library",
        "refresh",
        None,
        || {},
        || {
            assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
        },
    );
    assert_eq!(refresh.unwrap().status, "stale");
    let applied = apply_tag_rename_domain(
        &library.state,
        "library",
        &preview.preview_id,
        &mut FsPreviewEnv,
        manifest::write_atomic,
        persist,
    );
    assert!(applied.is_err());
    assert_eq!(library.entries("F"), keys(&[("b.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn reconcile_apply_reconnect_is_not_undone() {
    let library = Library::new();
    library.file("a.blend");
    library.sidecar(".", &[("a.blend", 1)]);
    library.scan();
    // The app saved over the file: the old one is now the backup.
    library.rename("a.blend", "a.blend1");
    library.scan();
    library.file("b.blend");
    let refresh =
        refresh_blocking(&library.state, "library", "refresh", None, || {}, || {}).unwrap();
    let rows = refresh.result.unwrap().assets;
    let missing = rows.iter().find(|row| row.name == "a.blend").unwrap();
    reconnect_asset_domain(
        &library.state,
        "library",
        &missing.id,
        &missing.metadata_revision,
        "path:b.blend",
    )
    .unwrap();
    library.settle();
    library.run();
    assert_eq!(library.entries("."), keys(&[("b.blend", 1)]));
    library.rename("b.blend", "c.blend");
    library.settle();
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    assert_eq!(library.entries("."), keys(&[("c.blend", 1)]));
}

impl Library {
    /// Scans and returns the row for `path`, as the Remove missing entry dialog gets it.
    fn row(&self, path: &str) -> Asset {
        let rows = self.refresh(|| {}).result.unwrap().assets;
        let mut rows = rows.into_iter();
        rows.find(|row| row.relative_path == path).unwrap()
    }

    fn remove_missing(&self, row: &Asset) {
        let revision = &row.metadata_revision;
        remove_missing_entry_domain(&self.state, "library", &row.id, revision).unwrap();
    }
}

#[test]
fn reconcile_apply_entry_removed_by_hand_stays_removed_after_a_failed_cleanup() {
    let library = one();
    library.delete("F/a.stl");
    library.scan();
    library.later(61 * SECOND);
    let row = library.row("F/a.stl");
    // The copy is saved, but the entry stays.
    let outcome = library.write_with(&|_, _, _| Err("stopped".into()));
    assert_eq!(counts(&outcome), [0, 0, 0, 1, 0]);
    assert_eq!(library.copies(), [1]);
    library.remove_missing(&row);
    assert!(library.copies().is_empty());
    library.file("F/a.stl");
    library.settle();
    library.run();
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
}

#[test]
fn reconcile_apply_entry_removed_by_hand_stays_removed_when_its_folder_goes() {
    let library = one();
    library.delete("F/a.stl");
    library.remove_missing(&library.row("F/a.stl"));
    fs::remove_dir_all(library.root.join("F")).unwrap();
    library.settle();
    assert_eq!(library.copies(), [2], "only the entry that was still there");
}

#[test]
fn reconcile_scan_that_cannot_be_remembered_asks_again() {
    let library = one();
    let folder = library.dir.path().join("app/sightings");
    fs::remove_dir_all(&folder).unwrap();
    fs::write(&folder, "in the way").unwrap();
    assert_eq!(library.scan(), Some(300_000));
}

// Real scans feed the cleanup.

impl Library {
    fn refresh(&self, after_scan: impl FnOnce()) -> RefreshOutcome {
        let clock = || self.now.get();
        refresh_blocking_at(
            &self.state,
            "library",
            "refresh",
            None,
            &clock,
            || {},
            after_scan,
        )
        .unwrap()
    }

    fn sightings_file(&self) -> Option<Vec<u8>> {
        let mut files = fs::read_dir(self.dir.path().join("app/sightings")).ok()?;
        fs::read(files.next()?.unwrap().path()).ok()
    }
}

/// `one`, seen by a refresh.
fn refreshed() -> Library {
    let library = one();
    assert_eq!(library.refresh(|| {}).reconcile_in_ms, None);
    library
}

#[test]
fn reconcile_refresh_unchanged_still_advances_the_wait() {
    let library = refreshed();
    library.delete("F/a.stl");
    library.later(SECOND);
    let first = library.refresh(|| {});
    assert_eq!(first.reconcile_in_ms, Some(60_000));
    let token = first.result.unwrap().catalog_token;
    library.later(60 * SECOND);
    let clock = || library.now.get();
    let second = refresh_blocking_at(
        &library.state,
        "library",
        "refresh",
        Some(&token),
        &clock,
        || {},
        || {},
    )
    .unwrap();
    assert_eq!(
        (second.status, second.committed, second.reconcile_in_ms),
        ("unchanged", false, Some(0))
    );
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);
}

#[test]
fn reconcile_refresh_stale_or_cancelled_records_nothing() {
    let library = refreshed();
    library.delete("F/a.stl");
    let before = library.sightings_file();
    let stale = library.refresh(|| library.state.note_sidecar_written());
    assert_eq!((stale.status, stale.reconcile_in_ms), ("stale", None));
    let cancelled = library.refresh(|| {
        cancel_scan_domain(&library.state, "library", "refresh").unwrap();
    });
    assert_eq!(
        (cancelled.status, cancelled.reconcile_in_ms),
        ("cancelled", None)
    );
    assert_eq!(library.sightings_file(), before);
    library.refresh(|| {});
    assert_ne!(library.sightings_file(), before);
}

#[test]
fn reconcile_refresh_commit_then_run_moves_the_entry() {
    let library = refreshed();
    library.rename("F/a.stl", "F/b.stl");
    library.refresh(|| {});
    library.later(5 * SECOND);
    assert_eq!(library.refresh(|| {}).reconcile_in_ms, Some(0));
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    let after = library.refresh(|| {});
    assert_eq!((after.status, after.reconcile_in_ms), ("changed", None));
    let rows = after.result.unwrap().assets;
    let row = rows.iter().find(|row| row.name == "b.stl").unwrap();
    assert_eq!(row.metadata_id, Some(uuid(1)));
}

#[test]
fn reconcile_settings_change_does_not_void_the_plan() {
    let library = refreshed();
    library.delete("F/a.stl");
    library.refresh(|| {});
    library.later(60 * SECOND);
    library.refresh(|| {});
    library
        .state
        .mutate(|inner| {
            inner.active_library_id = Some("library".into());
            Ok(())
        })
        .unwrap();
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);
}

#[test]
fn reconcile_scan_writes_no_sidecar() {
    let library = refreshed();
    library.sidecar(".", &[]);
    library.rename("F/a.stl", "New/a.stl");
    let before = (library.bytes("."), library.bytes("F"));
    for _ in 0..3 {
        library.refresh(|| {});
        library.later(DAY);
    }
    assert_eq!((library.bytes("."), library.bytes("F")), before);
    assert_eq!(library.bytes("New"), None);
}

#[test]
fn reconcile_late_return_on_day_31_is_restored() {
    let library = refreshed();
    let away = library.dir.path().join("away.stl");
    fs::rename(library.root.join("F/a.stl"), &away).unwrap();
    library.refresh(|| {});
    library.later(60 * SECOND);
    library.refresh(|| {});
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);
    // The file came back while the app was closed; the first scan is late.
    library.later(31 * DAY);
    fs::rename(&away, library.root.join("F/a.stl")).unwrap();
    library.refresh(|| {});
    library.later(60 * SECOND);
    assert_eq!(library.refresh(|| {}).reconcile_in_ms, Some(0));
    assert_eq!(counts(&library.run()), [0, 0, 1, 0, 0]);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn reconcile_refresh_reports_a_waiting_failure() {
    let library = refreshed();
    library.delete("F/a.stl");
    library.refresh(|| {});
    library.later(60 * SECOND);
    library.refresh(|| {});
    library.write_with(&|_, _, _| Err("read-only".into()));
    library.later(10 * SECOND);
    assert_eq!(library.refresh(|| {}).reconcile_in_ms, Some(290_000));
    // Something else is ready: go now.
    library.file("G/c.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.refresh(|| {});
    library.delete("G/c.stl");
    library.refresh(|| {});
    library.later(60 * SECOND);
    assert_eq!(library.refresh(|| {}).reconcile_in_ms, Some(0));
}

#[test]
fn reconcile_library_removal_deletes_sightings() {
    let library = refreshed();
    assert!(library.sightings_file().is_some());
    remove_library_domain(&library.state, "library").unwrap();
    assert!(library.sightings_file().is_none());
    assert_eq!(library.scan(), None, "a late scan saves nothing");
    assert!(library.sightings_file().is_none());
}

#[test]
fn reconcile_works_after_restart() {
    let mut library = one();
    library.file("Old/c.stl");
    library.sidecar("Old", &[("c.stl", 3)]);
    library.refresh(|| {});
    library.rename("F/a.stl", "F/b.stl");
    library.rename("Old/c.stl", "New/c.stl");
    fs::remove_dir_all(library.root.join("Old")).unwrap();
    // The app was closed meanwhile.
    library.state = BackendState::load(library.dir.path().join("app/settings.json")).unwrap();
    library.later(DAY);
    library.refresh(|| {});
    library.later(60 * SECOND);
    library.refresh(|| {});
    library.run();
    assert_eq!(library.entries("F"), keys(&[("b.stl", 1), ("keep.stl", 2)]));
    assert_eq!(library.entries("New"), keys(&[("c.stl", 3)]));
}

#[test]
fn reconcile_scan_result_adds_one_field() {
    let library = one();
    let result = scan_tree(&library.root, "library", "scan", |_| {}).unwrap();
    let plain = serde_json::to_value(&result).unwrap();
    let with = |reconcile_in_ms| {
        let result = result.clone();
        serde_json::to_value(LibraryScan {
            result,
            reconcile_in_ms,
        })
        .unwrap()
    };
    assert_eq!(with(None), plain);
    let mut expected = plain;
    expected["reconcileInMs"] = 5000.into();
    assert_eq!(with(Some(5000)), expected);
}

// Delete in the app.

impl Library {
    /// Rows as the last scan left them.
    fn targets(&self, paths: &[&str]) -> Vec<BulkTagTarget> {
        let scan = scan_tree(&self.root, "library", "rows", |_| {}).unwrap();
        record_edit_snapshot(&mut self.state.inner.lock().unwrap(), &self.root, &scan);
        let find = |path: &&str| {
            let mut rows = scan.assets.iter();
            let row = rows.find(|row| row.relative_path == **path).unwrap();
            BulkTagTarget {
                asset_id: row.id.clone(),
                expected_revision: row.metadata_revision.clone(),
            }
        };
        paths.iter().map(find).collect()
    }

    /// Stands in for the system Trash.
    fn trash(&self, path: &Path) -> Result<Option<PathBuf>, String> {
        let trash = self.dir.path().join("trash");
        fs::create_dir_all(&trash).unwrap();
        let place = trash.join(path.file_name().unwrap());
        fs::rename(path, &place).map_err(|error| error.to_string())?;
        Ok(Some(place))
    }

    fn put_back(&self, path: &str) {
        let name = Path::new(path).file_name().unwrap();
        fs::rename(
            self.dir.path().join("trash").join(name),
            self.root.join(path),
        )
        .unwrap();
    }

    fn delete_with(
        &self,
        paths: &[&str],
        write: &Write,
        save: &SaveCopies,
    ) -> asset_operations::TrashResult {
        let targets = self.targets(paths);
        let trash = |path: &Path| self.trash(path);
        asset_operations::delete_assets_with(
            &self.state,
            "library",
            &targets,
            &[],
            trash,
            write,
            save,
        )
        .unwrap()
    }

    fn delete_in_app(&self, paths: &[&str]) -> asset_operations::TrashResult {
        self.delete_with(paths, &manifest::write_atomic, &save)
    }
}

#[test]
fn trash_entry_is_dropped_and_others_stay() {
    let library = one();
    let result = library.delete_in_app(&["F/a.stl"]);
    assert_eq!(result.completed_ids, ["path:F/a.stl"]);
    assert!(result.error.is_none() && result.metadata_left.is_empty());
    assert!(!library.root.join("F/a.stl").exists());
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
    assert_eq!(library.copies(), [1]);
    let text = String::from_utf8(library.bytes("F").unwrap()).unwrap();
    assert!(text.contains("futureTop") && !text.contains(OLD));
    assert_eq!(
        library.settle(),
        None,
        "no Missing row, nothing to clean up"
    );
}

#[test]
fn trash_entry_two_files_one_write() {
    let library = one();
    let writes = Cell::new(0);
    library.delete_with(
        &["F/a.stl", "F/keep.stl"],
        &|path, expected, bytes| {
            writes.set(writes.get() + 1);
            manifest::write_atomic(path, expected, bytes)
        },
        &save,
    );
    assert_eq!(writes.get(), 1);
    assert!(library.entries("F").is_empty());
    assert_eq!(library.copies(), [1, 2]);
}

#[test]
fn trash_entry_of_a_folder() {
    let library = Library::new();
    library.file("Legacy/a.stl");
    library.file("Own/a.stl");
    library.sidecar(".", &[("Legacy", 1), ("keep", 2)]);
    library.sidecar("Own", &[(".", 3), ("a.stl", 4)]);
    library.scan();
    let before = library.bytes(".");
    library.delete_with(&["Own"], &|_, _, _| panic!("nothing to write"), &save);
    assert_eq!(library.bytes("."), before);
    library.delete_in_app(&["Legacy"]);
    assert_eq!(library.entries("."), keys(&[("keep", 2)]));
}

#[test]
fn trash_entry_partial_failure_drops_only_completed_items() {
    let library = one();
    let targets = library.targets(&["F/a.stl", "F/keep.stl"]);
    let result = asset_operations::delete_assets_with_dispatcher(
        &library.state,
        "library",
        &targets,
        |path| {
            if path.ends_with("keep.stl") {
                return Err("no".into());
            }
            library.trash(path).map(|_| ())
        },
    )
    .unwrap();
    assert_eq!(result.completed_ids, ["path:F/a.stl"]);
    assert!(result.error.is_some() && result.metadata_left.is_empty());
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
}

#[test]
fn trash_entry_left_behind_is_reported() {
    let library = one();
    let result = library.delete_with(&["F/a.stl"], &|_, _, _| Err("read-only".into()), &save);
    assert_eq!(result.completed_ids, ["path:F/a.stl"]);
    assert!(result.error.is_none());
    assert_eq!(result.metadata_left, ["path:F/a.stl"]);
    // The normal cleanup takes it later.
    library.settle();
    assert_eq!(counts(&library.run()), [0, 1, 0, 0, 0]);

    let library = one();
    let before = library.bytes("F");
    let result = library.delete_with(
        &["F/a.stl"],
        &|_, _, _| panic!("no copy, no write"),
        &|_, _| Err("disk full".into()),
    );
    assert_eq!(result.metadata_left, ["path:F/a.stl"]);
    assert_eq!(library.bytes("F"), before);
}

#[test]
fn trash_entry_library_removed_before_the_second_write() {
    let library = one();
    library.file("G/c.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.scan();
    let writes = Cell::new(0);
    let result = library.delete_with(
        &["F/a.stl", "G/c.stl"],
        &|path, expected, bytes| {
            writes.set(writes.get() + 1);
            library
                .state
                .mutate(|inner| {
                    inner.libraries.clear();
                    Ok(())
                })
                .unwrap();
            manifest::write_atomic(path, expected, bytes)
        },
        &save,
    );
    assert_eq!(writes.get(), 1);
    assert_eq!(result.metadata_left, ["path:G/c.stl"]);
}

#[test]
fn trash_entry_refresh_during_the_write_is_stale() {
    let library = one();
    let (scanned, wait_scanned) = std::sync::mpsc::channel();
    let (deleted, wait_deleted) = std::sync::mpsc::channel();
    let refresh = RefCell::new(None);
    let scanned = RefCell::new(Some((scanned, wait_deleted)));
    library.delete_with(&["F/a.stl"], &manifest::write_atomic, &|guard, copies| {
        guard.save_copies(copies)?;
        let state = library.state.clone();
        let (scanned, wait_deleted) = scanned.take().unwrap();
        *refresh.borrow_mut() = Some(std::thread::spawn(move || {
            let hold = || {
                scanned.send(()).unwrap();
                wait_deleted.recv().unwrap();
            };
            refresh_blocking(&state, "library", "refresh", None, || {}, hold).unwrap()
        }));
        wait_scanned.recv().unwrap();
        Ok(())
    });
    deleted.send(()).unwrap();
    let outcome = refresh.take().unwrap().join().unwrap();
    assert_eq!(outcome.status, "stale");
    assert_eq!(library.copies(), [1]);
}

#[test]
fn trash_entry_comes_back_with_the_file() {
    for broken_elsewhere in [false, true] {
        let library = one();
        if broken_elsewhere {
            fs::create_dir(library.root.join("Broken")).unwrap();
            fs::write(library.sidecar_path("Broken"), b"{").unwrap();
        }
        // Delete stamps its copies with the real time.
        library.now.set(Utc::now().timestamp_millis());
        library.delete_in_app(&["F/a.stl"]);
        library.settle();
        library.put_back("F/a.stl");
        library.settle();
        assert_eq!(counts(&library.run()), [0, 0, 1, 0, 0]);
        assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
        assert!(library.copies().is_empty());
    }
}

// More that can change between the scan and the write.

#[test]
fn reconcile_apply_group_whose_free_name_got_an_entry() {
    let library = Library::new();
    library.file("1.stl");
    library.file("2.stl");
    library.sidecar(".", &[("1.stl", 1), ("2.stl", 2)]);
    library.scan();
    library.rename("2.stl", "3.stl");
    library.rename("1.stl", "2.stl");
    assert_eq!(library.settle(), Some(0));
    let entries = [("1.stl", 1), ("2.stl", 2), ("3.stl", 7)];
    library.sidecar(".", &entries);
    assert_eq!(counts(&library.run()), NOTHING);
    assert_eq!(library.entries("."), keys(&entries));
}

#[test]
fn reconcile_apply_restore_checks_again() {
    let changes: [fn(&Library); 3] = [
        // The entry came back through sync, under another name.
        |library| library.sidecar("F", &[("other.stl", 1), ("keep.stl", 2)]),
        |library| library.sidecar("F", &[("a.stl", 7), ("keep.stl", 2)]),
        |library| {
            library.file("a longer name.stl");
            library.rename("a longer name.stl", "F/a.stl");
        },
    ];
    for (index, change) in changes.into_iter().enumerate() {
        let library = one();
        let away = library.dir.path().join("away.stl");
        fs::rename(library.root.join("F/a.stl"), &away).unwrap();
        library.settle();
        library.run();
        fs::rename(&away, library.root.join("F/a.stl")).unwrap();
        assert_eq!(library.settle(), Some(0));
        change(&library);
        let before = library.bytes("F");
        assert_eq!(counts(&library.run()), NOTHING, "change {index}");
        assert_eq!(library.bytes("F"), before, "change {index}");
        assert_eq!(library.copies(), [1], "change {index}");
    }
}

#[test]
fn reconcile_apply_plan_of_another_volume_or_root_is_refused() {
    let library = one();
    library.delete("F/a.stl");
    library.settle();
    let store = library.state.sightings();
    assert!(store
        .take_plan("library", "/other", library.now.get())
        .is_none());

    // Another drive was mounted at the same place after the scan.
    let scan_other_volume = || {
        let sequence = store.next_sequence();
        let (result, mut seen) =
            scan_tree_observed(&library.root, "library", "scan", |_| {}, || false).unwrap();
        seen.volume = Some("another drive".into());
        let root = library.root.to_str().unwrap();
        record_scan(
            &library.state,
            root,
            sequence,
            &result,
            &seen,
            library.now.get(),
        )
    };
    scan_other_volume();
    library.later(8 * DAY);
    // The missing file's ID meant something on the first drive only, so nothing tells whether it was renamed.
    assert_eq!(scan_other_volume(), None);
    library.delete("F/keep.stl");
    scan_other_volume();
    library.later(61 * SECOND);
    assert_eq!(scan_other_volume(), Some(0));
    assert_eq!(counts(&library.run()), NOTHING);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn reconcile_apply_existing_destination_keeps_its_time() {
    let library = one();
    library.sidecar_with("G", "2026-01-01T00:00:00Z", &[]);
    library.scan();
    library.rename("F/a.stl", "G/a.stl");
    library.settle();
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    let text = String::from_utf8(library.bytes("G").unwrap()).unwrap();
    assert!(text.contains("2026-01-01T00:00:00Z"), "{text}");
}

#[test]
fn reconcile_apply_reconnect_to_another_file_of_the_type() {
    let library = one();
    // Renamed outside, but the user picks a different file before the tags could follow.
    library.rename("F/a.stl", "F/renamed.stl");
    library.file("F/chosen.stl");
    let rows = library.refresh(|| {}).result.unwrap().assets;
    let missing = rows.iter().find(|row| row.status == "missing").unwrap();
    reconnect_asset_domain(
        &library.state,
        "library",
        &missing.id,
        &missing.metadata_revision,
        "path:F/chosen.stl",
    )
    .unwrap();
    library.settle();
    library.run();
    assert_eq!(
        library.entries("F"),
        keys(&[("chosen.stl", 1), ("keep.stl", 2)])
    );
    library.rename("F/chosen.stl", "F/later.stl");
    library.settle();
    assert_eq!(counts(&library.run()), [1, 0, 0, 0, 0]);
    assert_eq!(
        library.entries("F"),
        keys(&[("keep.stl", 2), ("later.stl", 1)])
    );
}

#[test]
fn trash_entry_of_another_uuid_stays() {
    let library = one();
    let targets = library.targets(&["F/a.stl"]);
    let result = asset_operations::delete_assets_with_dispatcher(
        &library.state,
        "library",
        &targets,
        |path| {
            library.sidecar("F", &[("a.stl", 7), ("keep.stl", 2)]);
            library.trash(path).map(|_| ())
        },
    )
    .unwrap();
    assert!(result.metadata_left.is_empty());
    assert_eq!(library.entries("F"), keys(&[("a.stl", 7), ("keep.stl", 2)]));
}

#[test]
fn trash_entry_unreadable_sidecar() {
    let library = one();
    library.file("Own/a.stl");
    library.sidecar("Own", &[(".", 3)]);
    let targets = library.targets(&["F/a.stl", "Own"]);
    fs::write(library.sidecar_path("."), b"{").unwrap();
    fs::write(library.sidecar_path("F"), b"{").unwrap();
    let result = asset_operations::delete_assets_with_dispatcher(
        &library.state,
        "library",
        &targets,
        |path| library.trash(path).map(|_| ()),
    )
    .unwrap();
    // The folder's own entry went with it, so the broken sidecar above it doesn't matter.
    assert_eq!(result.metadata_left, ["path:F/a.stl"]);
    assert_eq!(library.bytes("F").unwrap(), b"{");
}

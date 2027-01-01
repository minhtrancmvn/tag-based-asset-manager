use super::*;
use crate::backend::asset_move::{rename_new, RenameError};
use crate::backend::library_move::{
    create_move_folder_domain, list_move_folders_domain, move_to_library_domain,
    undo_library_move_domain, FoldersOutcome, LibraryMoveOutcome, LibraryMoveProgress,
    LibraryMoveResult, MoveFolder, Tools, WentItem, DISK,
};
use crate::backend::library_move_copy::WORK_PREFIX;
use std::collections::BTreeMap;

type Everything = BTreeMap<String, Vec<u8>>;

/// Two libraries in one app. `here` is the open one.
struct Pair {
    here: Library,
    there: Library,
    trash: PathBuf,
}

/// `F/a.stl` with entry 1 and `F/keep.stl` with entry 2 here; the folder `G` with `g.stl` and entry 7 there.
fn pair() -> Pair {
    let here = one();
    let base = fs::canonicalize(here.dir.path()).unwrap();
    let (root, trash) = (base.join("other"), base.join("trash"));
    fs::create_dir(&root).unwrap();
    fs::create_dir(&trash).unwrap();
    let root_path = root.to_str().unwrap().to_string();
    here.state
        .mutate(|inner| {
            inner.libraries.push(LibrarySummary {
                id: "other".into(),
                name: "other".into(),
                root_path,
                asset_count: 0,
                last_scan_at: None,
            });
            Ok(())
        })
        .unwrap();
    let there = Library {
        dir: tempfile::tempdir().unwrap(),
        root,
        state: here.state.clone(),
        now: Cell::new(T0),
    };
    there.file("G/g.stl");
    there.sidecar("G", &[("g.stl", 7)]);
    Pair { here, there, trash }
}

fn other_drive(_: &Path, _: &Path) -> bool {
    false
}

fn same_drive(_: &Path, _: &Path) -> bool {
    true
}

impl Pair {
    fn list(&self) -> CommandResult<FoldersOutcome> {
        let state = &self.here.state;
        list_move_folders_domain(state, "library", "other", "list", &same_drive, |_| {})
    }

    fn listing_id(&self) -> String {
        match self.list().unwrap() {
            FoldersOutcome::Listed { listing_id, .. } => listing_id,
            FoldersOutcome::Cancelled => panic!("cancelled"),
        }
    }

    fn move_with(
        &self,
        paths: &[&str],
        to: &str,
        tools: &Tools,
    ) -> CommandResult<LibraryMoveOutcome> {
        self.here.snapshot();
        let ids: Vec<String> = paths.iter().map(|path| format!("path:{path}")).collect();
        let listing = self.listing_id();
        let folder = format!("path:{to}");
        let state = &self.here.state;
        move_to_library_domain(
            state,
            "library",
            &ids,
            (&listing, &folder),
            "run",
            tools,
            &mut |_| {},
        )
    }

    /// What the Trash does: the item goes to a folder of its own.
    fn trash(&self, path: &Path) -> Result<(), String> {
        let place = self.trash.join(Uuid::new_v4().to_string());
        fs::rename(path, place).map_err(|error| error.to_string())
    }

    fn undo_with(&self, undo_id: &str, tools: &Tools) -> CommandResult<LibraryMoveOutcome> {
        self.here.snapshot();
        let state = &self.here.state;
        undo_library_move_domain(state, "library", undo_id, "undo", tools, &mut |_| {})
    }

    fn everything(&self) -> (Everything, Everything) {
        (self.here.everything(), self.there.everything())
    }

    fn records(&self, library_id: &str) -> Vec<String> {
        let digest = Sha256::digest(library_id.as_bytes());
        let folder = self.here.dir.path().join("app/sightings");
        let Ok(bytes) = fs::read(folder.join(format!("{digest:x}.json"))) else {
            return Vec::new();
        };
        let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let of = |kind: &str| json["sightings"][kind].as_object().unwrap().clone();
        of("records")
            .into_iter()
            .chain(of("copies"))
            .map(|(id, _)| id[..8].trim_start_matches('0').to_string())
            .collect()
    }

    fn work_notes(&self) -> String {
        let path = self.here.dir.path().join("app/library-moves.json");
        fs::read_to_string(path).unwrap_or_else(|_| "[]".into())
    }

    /// No hidden working folder is left, on disk or in the notes.
    fn is_tidy(&self) {
        let (here, there) = self.everything();
        assert!(here
            .keys()
            .chain(there.keys())
            .all(|path| !path.contains(WORK_PREFIX)));
        assert_eq!(self.work_notes(), "[]");
    }
}

fn done(outcome: CommandResult<LibraryMoveOutcome>) -> LibraryMoveResult {
    match outcome.unwrap() {
        LibraryMoveOutcome::Done { result } => result,
        LibraryMoveOutcome::Cancelled => panic!("cancelled"),
    }
}

fn all_went(result: &LibraryMoveResult) -> Vec<(&str, &str)> {
    assert!(result.error.is_none(), "{result:?}");
    assert!(result.not_moved.is_empty() && result.in_both.is_empty());
    assert!(result.tags_left_there.is_empty() && !result.old_entries_left);
    let paths = |item: &'_ WentItem| (item.from.clone(), item.to.clone());
    for item in &result.moved {
        assert_eq!(item.asset_id, format!("path:{}", paths(item).0));
    }
    let moved = result.moved.iter();
    moved
        .map(|item| (item.from.as_str(), item.to.as_str()))
        .collect()
}

/// Runs with a real rename and a Trash of the test, once per kind of drive.
fn on_both_drives(check: impl Fn(&Pair, &Tools)) {
    for same_drive in [same_drive as fn(&Path, &Path) -> bool, other_drive] {
        let pair = pair();
        let trash = |path: &Path| pair.trash(path);
        let tools = Tools {
            same_drive: &same_drive,
            trash: &trash,
            ..DISK
        };
        check(&pair, &tools);
        pair.is_tidy();
    }
}

#[test]
fn library_move_takes_files_and_tags_along_and_back() {
    on_both_drives(|pair, tools| {
        let before = fs::metadata(pair.here.root.join("F/a.stl")).unwrap();
        let result = done(pair.move_with(&["F/a.stl"], "G", tools));
        assert_eq!(all_went(&result), [("F/a.stl", "G/a.stl")]);
        assert_eq!(pair.here.entries("F"), keys(&[("keep.stl", 2)]));
        assert_eq!(pair.there.entries("G"), keys(&[("a.stl", 1), ("g.stl", 7)]));
        assert!(!pair.here.root.join("F/a.stl").exists());
        let moved = pair.there.root.join("G/a.stl");
        assert_eq!(fs::read(&moved).unwrap(), b"content of F/a.stl");
        let after = fs::metadata(&moved).unwrap();
        assert_eq!(after.modified().unwrap(), before.modified().unwrap());
        // The old library forgets the item, and the new one knows it.
        assert_eq!(pair.records("library"), ["2"]);
        assert_eq!(pair.records("other"), ["1"]);

        let undo_id = result.undo_id.unwrap();
        let back = done(pair.undo_with(&undo_id, tools));
        assert_eq!(all_went(&back), [("G/a.stl", "F/a.stl")]);
        assert_eq!(back.undo_id, None);
        assert_eq!(
            pair.here.entries("F"),
            keys(&[("a.stl", 1), ("keep.stl", 2)])
        );
        assert_eq!(pair.there.entries("G"), keys(&[("g.stl", 7)]));
        let returned = pair.here.root.join("F/a.stl");
        assert_eq!(fs::read(returned).unwrap(), b"content of F/a.stl");
        let again = pair.undo_with(&undo_id, tools).unwrap_err();
        assert!(again.message.contains("no longer be undone"));
    });
}

#[test]
fn library_move_takes_folders_with_everything_in_them() {
    on_both_drives(|pair, tools| {
        pair.here.file("D/in/deep.stl");
        pair.here.file("D/top.stl");
        fs::create_dir(pair.here.root.join("D/empty")).unwrap();
        // One folder keeps its entry inside, the other in its parent's tag file.
        pair.here.sidecar("D", &[(".", 3), ("top.stl", 4)]);
        pair.here.sidecar("D/in", &[("deep.stl", 5)]);
        pair.here.file("P/x.stl");
        pair.here.sidecar(".", &[("P", 6)]);
        let result = done(pair.move_with(&["D", "P"], ".", tools));
        assert_eq!(all_went(&result), [("D", "D"), ("P", "P")]);
        assert_eq!(pair.there.entries("."), keys(&[("P", 6)]));
        assert_eq!(pair.there.entries("D"), keys(&[(".", 3), ("top.stl", 4)]));
        assert_eq!(pair.there.entries("D/in"), keys(&[("deep.stl", 5)]));
        assert!(pair.there.root.join("D/empty").is_dir());
        assert_eq!(pair.here.entries("."), []);
        assert!(!pair.here.root.join("D").exists() && !pair.here.root.join("P").exists());

        let back = done(pair.undo_with(&result.undo_id.unwrap(), tools));
        assert_eq!(all_went(&back), [("D", "D"), ("P", "P")]);
        assert_eq!(pair.here.entries("."), keys(&[("P", 6)]));
        assert_eq!(pair.here.entries("D/in"), keys(&[("deep.stl", 5)]));
    });
}

#[test]
fn library_move_undo_returns_items_to_several_folders() {
    on_both_drives(|pair, tools| {
        pair.here.file("E/e.stl");
        pair.here.file("E/plain.stl");
        pair.here.sidecar("E", &[("e.stl", 3)]);
        let paths = ["F/a.stl", "E/plain.stl", "F/keep.stl", "E/e.stl"];
        let before = pair.here.everything();
        let result = done(pair.move_with(&paths, "G", tools));
        assert_eq!(result.moved.len(), 4);
        assert_eq!(pair.here.entries("E"), []);
        let back = done(pair.undo_with(&result.undo_id.unwrap(), tools));
        assert_eq!(all_went(&back).len(), 4);
        assert_eq!(pair.here.entries("E"), keys(&[("e.stl", 3)]));
        assert_eq!(
            pair.here.entries("F"),
            keys(&[("a.stl", 1), ("keep.stl", 2)])
        );
        let names = |found: Everything| found.into_keys().collect::<Vec<_>>();
        assert_eq!(names(pair.here.everything()), names(before));
    });
}

fn refuses(pair: &Pair, tools: &Tools, paths: &[&str], to: &str, why: &str) {
    let before = pair.everything();
    let error = pair.move_with(paths, to, tools).unwrap_err();
    assert!(error.message.contains(why), "{error:?}");
    assert_eq!(pair.everything(), before, "nothing changes: {why}");
}

#[test]
fn library_move_checks_change_nothing() {
    on_both_drives(|pair, tools| {
        pair.there.file("G/A.stl");
        refuses(pair, tools, &["F/a.stl"], "G", "already used");
        pair.there.delete("G/A.stl");

        pair.there.sidecar("G", &[("A.stl", 8), ("g.stl", 7)]);
        refuses(pair, tools, &["F/a.stl"], "G", "missing item");

        // The same item under another name, as after importing a backup of the other library.
        pair.there.file("H/copy.stl");
        pair.there.sidecar("G", &[("g.stl", 7)]);
        pair.there.sidecar("H", &[("copy.stl", 1)]);
        refuses(pair, tools, &["F/a.stl"], "G", "same metadata ID");
        refuses(pair, tools, &["F"], "G", "same metadata ID");
        pair.there.delete("H/copy.stl");
        fs::remove_file(pair.there.sidecar_path("H")).unwrap();

        refuses(pair, tools, &["F", "F/a.stl"], "G", "not both");
        refuses(pair, tools, &["."], "G", "library folder itself");
        fs::write(pair.there.sidecar_path("G"), b"{").unwrap();
        refuses(pair, tools, &["F/a.stl"], "G", "can't be read");
    });
}

#[test]
fn library_move_refuses_what_is_only_in_the_cloud_or_does_not_fit() {
    on_both_drives(|pair, tools| {
        let online = |found: &fs::Metadata| found.len() == b"content of F/keep.stl".len() as u64;
        let tools = Tools {
            downloads: &online,
            ..*tools
        };
        refuses(pair, &tools, &["F"], "G", "only in the cloud");
        assert_eq!(
            done(pair.move_with(&["F/a.stl"], "G", &tools)).moved.len(),
            1
        );
    });
    let pair = pair();
    let full = Tools {
        same_drive: &other_drive,
        free_space: &|_| Some(3),
        ..DISK
    };
    refuses(&pair, &full, &["F/a.stl"], "G", "not enough free space");
    pair.is_tidy();
}

#[test]
fn library_move_needs_two_separate_libraries_and_a_listed_folder() {
    let pair = pair();
    let state = &pair.here.state;
    let list = |to: &str| list_move_folders_domain(state, "library", to, "x", &same_drive, |_| {});
    assert!(list("library").unwrap_err().message.contains("another"));
    assert!(list("nobody").is_err());
    pair.here.file("inner/x.stl");
    let inner = pair.here.root.join("inner").to_str().unwrap().to_string();
    state
        .mutate(|all| {
            all.libraries[1].root_path = inner;
            Ok(())
        })
        .unwrap();
    assert!(list("other").unwrap_err().message.contains("inside"));

    let pair = self::pair();
    pair.here.snapshot();
    let listing = pair.listing_id();
    let ids = ["path:F/a.stl".to_string()];
    for target in [("old", "path:G"), (listing.as_str(), "path:nowhere")] {
        let answer = move_to_library_domain(
            &pair.here.state,
            "library",
            &ids,
            target,
            "run",
            &DISK,
            &mut |_| {},
        );
        assert!(answer.unwrap_err().message.contains("again"));
    }
}

#[test]
fn library_move_lists_the_folders_of_a_library_that_is_not_open() {
    let pair = pair();
    let settings = pair.here.dir.path().join("app/settings.json");
    let before = fs::read(&settings).unwrap();
    let FoldersOutcome::Listed {
        folders,
        other_drive,
        ..
    } = pair.list().unwrap()
    else {
        panic!("cancelled")
    };
    let paths: Vec<_> = folders
        .iter()
        .map(|folder| folder.relative_path.as_str())
        .collect();
    assert_eq!(paths, [".", "G"]);
    assert!(!other_drive);
    assert_eq!(fs::read(&settings).unwrap(), before);
    let inner = pair.here.state.inner.lock().unwrap();
    assert!(!inner.scan_snapshots.contains_key("other"));
    assert!(inner.scan_cancellations.is_empty());
}

#[test]
fn library_move_goes_to_a_folder_made_for_it_without_another_scan() {
    on_both_drives(|pair, tools| {
        let state = &pair.here.state;
        pair.here.snapshot();
        let listing = pair.listing_id();
        let before = pair.everything();
        let make = |parent: &str, name: &str| {
            create_move_folder_domain(state, "library", &listing, parent, name).unwrap()
        };
        assert_eq!(make("path:.", "Rồng").id, "path:Rồng");
        assert_eq!(make("path:G", "In").relative_path, "G/In");
        // Inside one that was made just now.
        let deep = make("path:G/In", "Deep");
        assert_eq!(
            (deep.id.as_str(), deep.name.as_str()),
            ("path:G/In/Deep", "Deep")
        );
        let mut after = pair.everything();
        for path in ["Rồng", "G/In", "G/In/Deep"] {
            assert_eq!(after.1.remove(path), Some(Vec::new()));
        }
        assert_eq!(after, before);

        let ids = ["path:F/a.stl".to_string()];
        let to = (listing.as_str(), deep.id.as_str());
        let moved = move_to_library_domain(state, "library", &ids, to, "run", tools, &mut |_| {});
        let result = done(moved);
        assert_eq!(all_went(&result), [("F/a.stl", "G/In/Deep/a.stl")]);
        assert_eq!(pair.there.entries("G/In/Deep"), keys(&[("a.stl", 1)]));
        let back = done(pair.undo_with(&result.undo_id.unwrap(), tools));
        assert_eq!(all_went(&back), [("G/In/Deep/a.stl", "F/a.stl")]);
        assert!(pair.there.root.join("G/In/Deep").is_dir());
    });
}

#[test]
fn library_move_refusals_make_no_folder() {
    let pair = pair();
    let state = &pair.here.state;
    pair.there.file("G/Đèn/x.stl");
    pair.there.file("Gone/x.stl");
    pair.there.file("Broken/x.stl");
    pair.there.sidecar("G", &[("g.stl", 7), ("Lost.stl", 8)]);
    fs::write(pair.there.sidecar_path("Broken"), b"{").unwrap();
    let old = pair.listing_id();
    let listing = pair.listing_id();
    fs::remove_dir_all(pair.there.root.join("Gone")).unwrap();
    let before = pair.everything();
    let refuses = |listing: &str, parent: &str, name: &str, why: &str| {
        let error = create_move_folder_domain(state, "library", listing, parent, name).unwrap_err();
        assert!(error.message.contains(why), "{error:?}");
        assert_eq!(pair.everything(), before, "nothing changes: {why}");
    };
    refuses(&listing, "path:G", "../x", "can't contain");
    refuses(&listing, "path:G", "", "Enter a name");
    refuses(&listing, "path:.", "g", "already used");
    refuses(&listing, "path:G", "G.STL", "already used");
    refuses(
        &listing,
        "path:G",
        &"đèn".nfd().collect::<String>(),
        "already used",
    );
    refuses(&listing, "path:G", "lost.stl", "tags of a missing item");
    refuses(&listing, "path:Broken", "x", "metadata can't be read");
    refuses(&listing, "path:Gone", "x", "Asset changed since scan");
    for parent in ["path:G/g.stl", "path:..", "path:nowhere"] {
        refuses(&listing, parent, "x", "Choose the other library again");
    }
    refuses(&old, "path:G", "x", "Choose the other library again");

    // The other library is somewhere else by now, and then it is gone from the app.
    let moved = pair.trash.to_str().unwrap().to_string();
    state
        .mutate(|all| {
            all.libraries[1].root_path = moved;
            Ok(())
        })
        .unwrap();
    refuses(&listing, "path:G", "x", "Choose the other library again");
    state
        .mutate(|all| {
            all.libraries.truncate(1);
            Ok(())
        })
        .unwrap();
    refuses(&listing, "path:G", "x", "");
    assert_eq!(fs::read_dir(&pair.trash).unwrap().count(), 0);
}

#[cfg(unix)]
#[test]
fn library_move_makes_no_folder_behind_a_link() {
    let pair = pair();
    let listing = pair.listing_id();
    fs::remove_dir_all(pair.there.root.join("G")).unwrap();
    std::os::unix::fs::symlink(&pair.trash, pair.there.root.join("G")).unwrap();
    let state = &pair.here.state;
    assert!(create_move_folder_domain(state, "library", &listing, "path:G", "x").is_err());
    assert_eq!(fs::read_dir(&pair.trash).unwrap().count(), 0);
}

#[test]
fn library_move_stops_while_copying_and_changes_nothing() {
    let pair = pair();
    pair.here.snapshot();
    let listing = pair.listing_id();
    let before = pair.everything();
    let state = &pair.here.state;
    let mut seen = Vec::new();
    let tools = Tools {
        same_drive: &other_drive,
        trash: &|_| panic!("nothing goes to the Trash"),
        ..DISK
    };
    let answer = move_to_library_domain(
        state,
        "library",
        &["path:F".into()],
        (&listing, "path:G"),
        "run",
        &tools,
        &mut |progress| {
            assert!(cancel_scan_domain(state, "library", "run").unwrap());
            seen.push(progress);
        },
    );
    assert_eq!(answer.unwrap(), LibraryMoveOutcome::Cancelled);
    assert_eq!(seen[0].total_bytes % 2, 0);
    assert_eq!(pair.everything(), before);
    pair.is_tidy();
}

/// Fails the write of one sidecar, or every write there when `always`.
fn failing<'t>(
    folder: PathBuf,
    always: bool,
    count: &'t Cell<u32>,
) -> impl Fn(&Path, Option<&[u8]>, &[u8]) -> Result<(), String> + 't {
    move |path, before, after| {
        if path.parent() == Some(&folder) {
            count.set(count.get() + 1);
            if always || count.get() == 1 {
                return Err("disk full".into());
            }
        }
        manifest::write_atomic(path, before, after)
    }
}

#[test]
fn library_move_a_failed_first_write_moves_nothing() {
    on_both_drives(|pair, tools| {
        let count = Cell::new(0);
        let write = failing(pair.there.root.join("G"), true, &count);
        let before = pair.everything();
        let tools = Tools {
            write: &write,
            ..*tools
        };
        let result = done(pair.move_with(&["F/a.stl"], "G", &tools));
        assert_eq!(result.not_moved, ["path:F/a.stl"]);
        assert_eq!(result.error.unwrap().details.unwrap(), "disk full");
        assert_eq!(result.undo_id, None);
        assert!(result.moved.is_empty());
        assert_eq!(pair.everything(), before);
    });
}

#[test]
fn library_move_a_failed_item_ends_the_run_and_keeps_its_tags() {
    on_both_drives(|pair, tools| {
        let rename = |from: &Path, to: &Path| {
            if to.ends_with("G/keep.stl") {
                return Err(RenameError::Other("busy".into()));
            }
            rename_new(from, to)
        };
        pair.here.file("E/later.stl");
        let tools = Tools {
            rename: &rename,
            ..*tools
        };
        let paths = ["F/a.stl", "F/keep.stl", "E/later.stl"];
        // `E` is handled before `F`.
        let result = done(pair.move_with(&paths, "G", &tools));
        let moved: Vec<_> = result.moved.iter().map(|item| item.to.as_str()).collect();
        assert_eq!(moved, ["G/later.stl", "G/a.stl"]);
        assert_eq!(result.not_moved, ["path:F/keep.stl"]);
        assert_eq!(result.error.unwrap().details.unwrap(), "busy");
        assert_eq!(pair.here.entries("F"), keys(&[("keep.stl", 2)]));
        assert_eq!(pair.there.entries("G"), keys(&[("a.stl", 1), ("g.stl", 7)]));
        assert!(pair.here.root.join("F/keep.stl").exists());
        assert!(result.undo_id.is_some());
    });
}

#[test]
fn library_move_names_tags_it_could_not_take_back() {
    on_both_drives(|pair, tools| {
        let rename = |_: &Path, _: &Path| Err(RenameError::Other("busy".into()));
        let count = Cell::new(0);
        let folder = pair.there.root.join("G");
        let write = |path: &Path, before: Option<&[u8]>, after: &[u8]| {
            count.set(count.get() + u32::from(path.parent() == Some(&folder)));
            if count.get() > 1 {
                return Err("disk full".to_string());
            }
            manifest::write_atomic(path, before, after)
        };
        let failing = Tools {
            rename: &rename,
            write: &write,
            ..*tools
        };
        let result = done(pair.move_with(&["F/a.stl"], "G", &failing));
        assert_eq!(result.not_moved, ["path:F/a.stl"]);
        assert_eq!(result.tags_left_there, ["G/a.stl"]);
        assert_eq!(
            pair.here.entries("F"),
            keys(&[("a.stl", 1), ("keep.stl", 2)])
        );
        // The next try uses the entry that is there already.
        let result = done(pair.move_with(&["F/a.stl"], "G", tools));
        assert_eq!(all_went(&result), [("F/a.stl", "G/a.stl")]);
        assert_eq!(pair.there.entries("G"), keys(&[("a.stl", 1), ("g.stl", 7)]));
    });
}

#[test]
fn library_move_a_failed_last_write_leaves_the_old_entry() {
    on_both_drives(|pair, tools| {
        let folder = pair.here.root.join("F");
        // One failure gets a second try.
        let count = Cell::new(0);
        let write = failing(folder.clone(), false, &count);
        let once = Tools {
            write: &write,
            ..*tools
        };
        let result = done(pair.move_with(&["F/keep.stl"], "G", &once));
        assert_eq!(all_went(&result), [("F/keep.stl", "G/keep.stl")]);

        let write = failing(folder, true, &count);
        let always = Tools {
            write: &write,
            ..*tools
        };
        let result = done(pair.move_with(&["F/a.stl"], "G", &always));
        assert!(result.old_entries_left && result.error.is_some());
        assert_eq!(result.moved.len(), 1);
        assert_eq!(result.undo_id, None);
        assert_eq!(pair.here.entries("F"), keys(&[("a.stl", 1)]));
        assert_eq!(pair.there.entries("G").len(), 3);
        // Automatic cleanup removes the old entry later, as after any loss.
        assert_eq!(pair.here.settle(), Some(0));
        assert_eq!(counts(&pair.here.run()), [0, 1, 0, 0, 0]);
        assert_eq!(pair.here.entries("F"), []);
    });
}

#[test]
fn library_move_takes_the_copy_back_when_the_trash_refuses() {
    let pair = pair();
    let before = pair.everything();
    let tools = Tools {
        same_drive: &other_drive,
        trash: &|_| Err("no Trash on this drive".into()),
        ..DISK
    };
    let result = done(pair.move_with(&["F/a.stl"], "G", &tools));
    assert_eq!(result.not_moved, ["path:F/a.stl"]);
    assert!(result.error.unwrap().message.contains("Trash"));
    assert!(result.in_both.is_empty());
    assert_eq!(pair.here.everything(), before.0);
    assert_eq!(pair.there.entries("G"), keys(&[("g.stl", 7)]));
    assert!(!pair.there.root.join("G/a.stl").exists());
    pair.is_tidy();

    // The copy can't be taken back either: both keep their tags.
    let count = Cell::new(0);
    let rename = |from: &Path, to: &Path| {
        count.set(count.get() + 1);
        if count.get() > 1 {
            return Err(RenameError::Other("busy".into()));
        }
        rename_new(from, to)
    };
    let tools = Tools {
        rename: &rename,
        ..tools
    };
    let result = done(pair.move_with(&["F/a.stl"], "G", &tools));
    assert_eq!(result.in_both[0].to, "G/a.stl");
    assert!(result.moved.is_empty() && result.not_moved.is_empty());
    assert_eq!(result.undo_id, None);
    assert_eq!(
        pair.here.entries("F"),
        keys(&[("a.stl", 1), ("keep.stl", 2)])
    );
    assert_eq!(pair.there.entries("G"), keys(&[("a.stl", 1), ("g.stl", 7)]));
    pair.is_tidy();
}

#[test]
fn library_move_believes_the_disk_when_the_trash_reports_an_error_for_an_item_it_took() {
    let pair = pair();
    let trash = |path: &Path| {
        pair.trash(path)?;
        Err("odd".into())
    };
    let tools = Tools {
        same_drive: &other_drive,
        trash: &trash,
        ..DISK
    };
    let result = done(pair.move_with(&["F/a.stl"], "G", &tools));
    assert_eq!(all_went(&result), [("F/a.stl", "G/a.stl")]);
}

/// A file that appears in a folder after it was copied must not go to the Trash uncopied.
#[test]
fn library_move_never_trashes_what_was_not_copied() {
    let pair = pair();
    let trash = |path: &Path| pair.trash(path);
    let late = pair.here.root.join("F/late.stl");
    let write = |path: &Path, before: Option<&[u8]>, after: &[u8]| {
        fs::write(&late, b"late").unwrap();
        manifest::write_atomic(path, before, after)
    };
    pair.here.sidecar(".", &[("F", 9)]);
    let tools = Tools {
        same_drive: &other_drive,
        trash: &trash,
        write: &write,
        ..DISK
    };
    let result = done(pair.move_with(&["F"], "G", &tools));
    assert_eq!(result.not_moved, ["path:F"]);
    assert_eq!(fs::read(&late).unwrap(), b"late");
    assert_eq!(pair.here.entries("."), keys(&[("F", 9)]));
    assert_eq!(pair.there.entries("G"), keys(&[("g.stl", 7)]));
    pair.is_tidy();
}

/// The app dies at each step. Afterwards the item is with its tags in at least one library, and nothing is lost.
#[test]
fn library_move_a_stop_at_any_step_loses_nothing() {
    for same_drive in [same_drive as fn(&Path, &Path) -> bool, other_drive] {
        for last_step in 0..8 {
            let pair = pair();
            let step = Cell::new(0);
            let alive = || {
                step.set(step.get() + 1);
                assert!(step.get() <= last_step, "the app stops here");
            };
            let rename = |from: &Path, to: &Path| {
                alive();
                rename_new(from, to)?;
                alive();
                Ok(())
            };
            let write = |path: &Path, before: Option<&[u8]>, after: &[u8]| {
                alive();
                manifest::write_atomic(path, before, after)?;
                alive();
                Ok(())
            };
            let trash = |path: &Path| {
                alive();
                pair.trash(path)
            };
            let tools = Tools {
                rename: &rename,
                write: &write,
                trash: &trash,
                same_drive: &same_drive,
                ..DISK
            };
            let run = std::panic::AssertUnwindSafe(|| pair.move_with(&["F/a.stl"], "G", &tools));
            let _ = std::panic::catch_unwind(run);
            let is_whole = |library: &Library, folder: &str| {
                fs::read(library.root.join(folder).join("a.stl"))
                    .is_ok_and(|bytes| bytes == b"content of F/a.stl")
                    && library.entries(folder).contains(&("a.stl".into(), 1))
            };
            assert!(
                is_whole(&pair.here, "F") || is_whole(&pair.there, "G"),
                "step {last_step}"
            );
        }
    }
}

#[test]
fn library_move_the_next_start_deletes_a_working_folder_that_was_left() {
    let pair = pair();
    let work = pair.there.root.join("G").join(format!("{WORK_PREFIX}x"));
    let kept = pair.there.root.join("G/mine");
    let gone = pair
        .there
        .root
        .join("unplugged")
        .join(format!("{WORK_PREFIX}y"));
    fs::create_dir_all(work.join("0")).unwrap();
    fs::write(work.join("0/copy.stl"), b"copy").unwrap();
    fs::create_dir(&kept).unwrap();
    // A scan doesn't show it, whatever is in it.
    let scan = scan_tree(&pair.there.root, "other", "scan", |_| {}).unwrap();
    assert!(scan
        .assets
        .iter()
        .all(|asset| !asset.relative_path.contains(WORK_PREFIX)));
    let notes = serde_json::json!([work, kept, gone]);
    let file = pair.here.dir.path().join("app/library-moves.json");
    fs::write(&file, notes.to_string()).unwrap();
    pair.here.state.move_work.sweep();
    assert!(!work.exists());
    assert!(kept.is_dir(), "only the app's own names are deleted");
    assert_eq!(pair.work_notes(), serde_json::json!([gone]).to_string());
}

#[cfg(unix)]
#[test]
fn library_move_a_folder_with_a_link_stays_on_its_drive() {
    let pair = pair();
    pair.here.file("D/x.stl");
    std::os::unix::fs::symlink(&pair.trash, pair.here.root.join("D/link")).unwrap();
    let tools = Tools {
        same_drive: &other_drive,
        ..DISK
    };
    refuses(&pair, &tools, &["D"], "G", "holds a link");
    let result = done(pair.move_with(&["D"], "G", &DISK));
    assert_eq!(all_went(&result), [("D", "G/D")]);
}

#[cfg(target_os = "macos")]
#[test]
fn library_move_a_copy_keeps_extended_attributes_and_rights() {
    use std::os::unix::fs::PermissionsExt;
    let pair = pair();
    let file = pair.here.root.join("F/a.stl");
    let set = |path: &Path| {
        let status = std::process::Command::new("xattr")
            .args(["-w", "com.example.mark", "red"])
            .arg(path)
            .status();
        assert!(status.unwrap().success());
    };
    set(&file);
    fs::set_permissions(&file, fs::Permissions::from_mode(0o444)).unwrap();
    let created = fs::metadata(&file).unwrap().created().unwrap();
    let trash = |path: &Path| pair.trash(path);
    let tools = Tools {
        same_drive: &other_drive,
        trash: &trash,
        ..DISK
    };
    done(pair.move_with(&["F/a.stl"], "G", &tools));
    let moved = pair.there.root.join("G/a.stl");
    let found = std::process::Command::new("xattr")
        .args(["-p", "com.example.mark"])
        .arg(&moved)
        .output()
        .unwrap();
    assert_eq!(found.stdout, b"red\n");
    let metadata = fs::metadata(&moved).unwrap();
    assert_eq!(metadata.permissions().mode() & 0o777, 0o444);
    assert_eq!(metadata.created().unwrap(), created);
}

#[test]
fn library_move_shapes_are_pinned() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/library-move.json")).unwrap();
    let went = |name: &str| WentItem {
        asset_id: format!("path:F/{name}"),
        from: format!("F/{name}"),
        to: format!("G/{name}"),
    };
    let listed = FoldersOutcome::Listed {
        listing_id: "9a3c".into(),
        folders: vec![MoveFolder {
            id: "path:.".into(),
            name: "prints".into(),
            relative_path: ".".into(),
        }],
        other_drive: true,
    };
    let done = LibraryMoveOutcome::Done {
        result: LibraryMoveResult {
            moved: vec![went("a.stl")],
            not_moved: vec!["path:F/b.stl".into()],
            in_both: vec![went("c.stl")],
            tags_left_there: vec!["G/b.stl".into()],
            old_entries_left: true,
            error: Some(AppError {
                message: "The folder's tags could not be saved".into(),
                path: Some("F/.asset-tags.json".into()),
                details: Some("disk full".into()),
            }),
            undo_id: None,
        },
    };
    let progress = LibraryMoveProgress {
        run_id: "run".into(),
        done_bytes: 5,
        total_bytes: 20,
        finishing: false,
    };
    let value = |value: serde_json::Result<serde_json::Value>| value.unwrap();
    let made = MoveFolder {
        id: "path:G/In".into(),
        name: "In".into(),
        relative_path: "G/In".into(),
    };
    assert_eq!(value(serde_json::to_value(listed)), fixture["listed"]);
    assert_eq!(value(serde_json::to_value(made)), fixture["made"]);
    assert_eq!(value(serde_json::to_value(done)), fixture["done"]);
    assert_eq!(value(serde_json::to_value(progress)), fixture["progress"]);
    for cancelled in [
        value(serde_json::to_value(FoldersOutcome::Cancelled)),
        value(serde_json::to_value(LibraryMoveOutcome::Cancelled)),
    ] {
        assert_eq!(cancelled, fixture["cancelled"]);
    }
}

/// For a real second drive: `TAM_MOVE_TEST_DIR=/Volumes/X/empty cargo test library_move_real -- --ignored`. The
/// original goes to the real Trash.
#[test]
#[ignore = "needs a folder on another drive"]
fn library_move_real_other_drive() {
    let mut pair = pair();
    let base = PathBuf::from(std::env::var_os("TAM_MOVE_TEST_DIR").unwrap());
    let root = fs::canonicalize(base).unwrap().join("other");
    fs::create_dir(&root).unwrap();
    let text = root.to_str().unwrap().to_string();
    pair.here
        .state
        .mutate(|all| {
            all.libraries[1].root_path = text;
            Ok(())
        })
        .unwrap();
    pair.there.root = root;
    pair.there.file("G/g.stl");
    pair.here.file("D/deep/x.stl");
    pair.here.sidecar("D", &[(".", 3)]);
    let result = done(pair.move_with(&["F/a.stl", "D"], "G", &DISK));
    assert_eq!(all_went(&result).len(), 2);
    assert_eq!(pair.there.entries("G"), keys(&[("a.stl", 1)]));
    assert_eq!(pair.there.entries("G/D"), keys(&[(".", 3)]));
    let back = done(pair.undo_with(&result.undo_id.unwrap(), &DISK));
    assert_eq!(all_went(&back).len(), 2);
    assert_eq!(pair.here.entries("D"), keys(&[(".", 3)]));
    pair.is_tidy();
}

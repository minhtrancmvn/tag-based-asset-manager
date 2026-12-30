use super::*;
use crate::backend::asset_move::{
    check_name, create_folder_in, move_assets_with, rename_assets_with, rename_new,
    rename_over_placeholder, MovePaths, MoveResult, MoveTools, MovedItem, RenameError, Renaming,
    DISK,
};
use std::collections::BTreeMap;
use std::io;

// Names

#[test]
fn move_name_rules_match_the_fixture() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/asset-names.json")).unwrap();
    for name in fixture["allowed"].as_array().unwrap() {
        let name = name.as_str().unwrap();
        assert_eq!(check_name(name), Ok(()), "{name:?}");
        assert!(manifest::validate_key(name).is_ok(), "{name:?}");
    }
    for (problem, names) in fixture["refused"].as_object().unwrap() {
        for name in names.as_array().unwrap() {
            let name = name.as_str().unwrap();
            let found = serde_json::to_value(check_name(name).unwrap_err()).unwrap();
            assert_eq!(found, *problem, "{name:?}");
        }
    }
    let most = usize::try_from(fixture["maxBytes"].as_u64().unwrap()).unwrap();
    assert!(check_name(&"n".repeat(most)).is_ok());
    assert!(check_name(&"n".repeat(most + 1)).is_err());
    assert!(
        check_name(&"ồ".repeat(most / 3 + 1)).is_err(),
        "bytes count"
    );
}

// The rename on disk

type Rename = fn(&Path, &Path) -> Result<(), RenameError>;

#[cfg(unix)]
fn over_placeholder(from: &Path, to: &Path) -> Result<(), RenameError> {
    rename_over_placeholder(from, to, &|from, to| fs::rename(from, to))
}

/// Every case for one way to rename, in an empty folder.
fn check_rename(dir: &Path, rename: Rename) {
    let path = |name: &str| dir.join(name);
    fs::write(path("a.stl"), b"dragon").unwrap();
    let before = fs::metadata(path("a.stl")).unwrap().modified().unwrap();
    rename(&path("a.stl"), &path("b.stl")).unwrap();
    assert!(!path("a.stl").exists());
    assert_eq!(fs::read(path("b.stl")).unwrap(), b"dragon");
    let after = fs::metadata(path("b.stl")).unwrap().modified().unwrap();
    assert_eq!(after, before);

    fs::write(path("taken.stl"), b"other").unwrap();
    fs::write(path("empty.stl"), b"").unwrap();
    fs::create_dir(path("folder")).unwrap();
    fs::write(path("folder/in.stl"), b"in").unwrap();
    fs::create_dir(path("empty folder")).unwrap();
    for (from, to) in [
        ("b.stl", "taken.stl"),
        ("b.stl", "empty.stl"),
        ("empty.stl", "taken.stl"),
        ("b.stl", "empty folder"),
        ("folder", "empty folder"),
        ("empty folder", "folder"),
        ("folder", "taken.stl"),
    ] {
        let answer = rename(&path(from), &path(to));
        assert_eq!(answer, Err(RenameError::AlreadyExists), "{from} to {to}");
    }
    assert_eq!(fs::read(path("taken.stl")).unwrap(), b"other");
    assert_eq!(fs::read(path("b.stl")).unwrap(), b"dragon");
    assert_eq!(fs::read(path("empty.stl")).unwrap(), b"");

    rename(&path("folder"), &path("renamed")).unwrap();
    assert_eq!(fs::read(path("renamed/in.stl")).unwrap(), b"in");
    rename(&path("b.stl"), &path("renamed/b.stl")).unwrap();
    assert_eq!(fs::read(path("renamed/b.stl")).unwrap(), b"dragon");

    let names = || -> Vec<String> {
        let entries = fs::read_dir(dir).unwrap();
        entries
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect()
    };
    if cfg!(any(target_os = "macos", windows)) {
        rename(&path("taken.stl"), &path("Taken.stl")).unwrap();
        rename(&path("renamed"), &path("Renamed")).unwrap();
        assert!(names().contains(&"Taken.stl".to_string()));
        assert!(names().contains(&"Renamed".to_string()));
        assert_eq!(fs::read(path("Taken.stl")).unwrap(), b"other");
    }
    assert!(matches!(
        rename(&path("gone.stl"), &path("new.stl")),
        Err(RenameError::Other(_))
    ));
    assert!(!path("new.stl").exists());
}

#[test]
fn move_disk_never_replaces() {
    check_rename(tempfile::tempdir().unwrap().path(), rename_new);
}

// Windows itself refuses an existing name, and there this way is never used.
#[cfg(unix)]
#[test]
fn move_disk_over_a_placeholder_never_replaces() {
    check_rename(tempfile::tempdir().unwrap().path(), over_placeholder);
}

/// For other drives: `TAM_MOVE_TEST_DIR=/Volumes/X/empty cargo test move_disk_other_drive -- --ignored`.
#[test]
#[ignore = "needs a folder on another drive"]
fn move_disk_other_drive() {
    let dir = PathBuf::from(std::env::var_os("TAM_MOVE_TEST_DIR").unwrap());
    check_rename(&dir, rename_new);
    let here = tempfile::tempdir().unwrap();
    fs::write(here.path().join("x.stl"), b"x").unwrap();
    let answer = rename_new(&here.path().join("x.stl"), &dir.join("x.stl"));
    assert_eq!(answer, Err(RenameError::OtherVolume));
}

#[cfg(unix)]
#[test]
fn move_disk_a_failed_rename_leaves_no_placeholder() {
    let dir = tempfile::tempdir().unwrap();
    let path = |name: &str| dir.path().join(name);
    fs::write(path("a.stl"), b"dragon").unwrap();
    fs::create_dir(path("folder")).unwrap();
    let fail = |_: &Path, _: &Path| Err(io::Error::other("disk gone"));
    for (from, to) in [("a.stl", "b.stl"), ("folder", "other")] {
        let answer = rename_over_placeholder(&path(from), &path(to), &fail);
        assert!(matches!(answer, Err(RenameError::Other(_))));
        assert!(!path(to).exists());
    }
    // Another program wrote into the placeholders: its work stays.
    let write_first = |_: &Path, to: &Path| {
        let target = if to.is_dir() { to.join("x") } else { to.into() };
        fs::write(target, b"theirs")?;
        Err(io::Error::other("disk gone"))
    };
    for (from, to) in [("a.stl", "b.stl"), ("folder", "other")] {
        assert!(rename_over_placeholder(&path(from), &path(to), &write_first).is_err());
        assert!(path(to).exists());
    }
    assert_eq!(fs::read(path("a.stl")).unwrap(), b"dragon");
}

// The commands

impl Library {
    /// Every file with its content, sidecars included, and every folder.
    pub(super) fn everything(&self) -> BTreeMap<String, Vec<u8>> {
        fn walk(dir: &Path, root: &Path, found: &mut BTreeMap<String, Vec<u8>>) {
            for item in fs::read_dir(dir).unwrap() {
                let path = item.unwrap().path();
                let name = path.strip_prefix(root).unwrap().to_str().unwrap();
                let name = name.replace('\\', "/");
                if path.is_dir() {
                    found.insert(name, Vec::new());
                    walk(&path, root, found);
                } else {
                    found.insert(name, fs::read(&path).unwrap());
                }
            }
        }
        let mut found = BTreeMap::new();
        walk(&self.root, &self.root, &mut found);
        found
    }

    /// Scans, so that the commands know the rows.
    pub(super) fn snapshot(&self) {
        let scan = scan_tree(&self.root, "library", "move", |_| {}).unwrap();
        record_edit_snapshot(&mut self.state.inner.lock().unwrap(), &self.root, &scan);
    }

    fn move_with(&self, paths: &[&str], to: &str, tools: &MoveTools) -> CommandResult<MoveResult> {
        self.snapshot();
        let ids: Vec<String> = paths.iter().map(|path| format!("path:{path}")).collect();
        move_assets_with(&self.state, "library", &ids, &format!("path:{to}"), tools)
    }

    fn move_to(&self, paths: &[&str], to: &str) -> CommandResult<MoveResult> {
        self.move_with(paths, to, &DISK)
    }

    fn rename_with(&self, path: &str, name: &str, tools: &MoveTools) -> CommandResult<MoveResult> {
        self.rename_video(path, name, &[], tools)
    }

    fn rename_video(
        &self,
        path: &str,
        name: &str,
        subtitles: &[&str],
        tools: &MoveTools,
    ) -> CommandResult<MoveResult> {
        self.rename_all(&[(path, name, subtitles)], tools)
    }

    fn rename_all(
        &self,
        renames: &[(&str, &str, &[&str])],
        tools: &MoveTools,
    ) -> CommandResult<MoveResult> {
        self.snapshot();
        let id = |path: &str| format!("path:{path}");
        let renames: Vec<Renaming> = renames
            .iter()
            .map(|(path, name, subtitles)| Renaming {
                asset_id: id(path),
                new_name: name.to_string(),
                subtitle_ids: subtitles.iter().map(|path| id(path)).collect(),
            })
            .collect();
        rename_assets_with(&self.state, "library", &renames, tools)
    }

    fn rename_in_app(&self, path: &str, name: &str) -> CommandResult<MoveResult> {
        self.rename_with(path, name, &DISK)
    }

    /// The app is started again: only what is on disk is left.
    fn restart(&mut self) {
        self.state = BackendState::load(self.dir.path().join("app/settings.json")).unwrap();
    }

    fn refuses(
        &self,
        answer: CommandResult<MoveResult>,
        before: &BTreeMap<String, Vec<u8>>,
        why: &str,
    ) {
        let error = answer.unwrap_err();
        assert!(error.message.contains(why), "{error:?}");
        assert_eq!(self.everything(), *before, "nothing changes: {why}");
    }
}

fn all_moved(result: &MoveResult) -> Vec<(&str, &str)> {
    assert!(result.error.is_none(), "{result:?}");
    assert!(result.not_moved.is_empty() && result.left_elsewhere.is_empty());
    assert!(!result.old_entries_left);
    let paths = |item: &'_ MovedItem| (item.from.clone(), item.to.clone());
    for item in &result.moved {
        let (from, to) = paths(item);
        assert_eq!(item.asset_id, format!("path:{from}"));
        assert_eq!(item.new_id, format!("path:{to}"));
    }
    result
        .moved
        .iter()
        .map(|item| (item.from.as_str(), item.to.as_str()))
        .collect()
}

/// `F` with entries 1 and 2, `G` with entry 3, all seen.
fn two() -> Library {
    let library = one();
    library.file("G/other.stl");
    library.sidecar("G", &[("other.stl", 3)]);
    library.scan();
    library
}

#[test]
fn move_apply_rename_keeps_tags_and_content_with_one_write() {
    let library = one();
    let writes = Cell::new(0);
    let result = library
        .rename_with(
            "F/a.stl",
            "Rồng nhỏ",
            &MoveTools {
                rename: &rename_new,
                write: &|path, expected, bytes| {
                    writes.set(writes.get() + 1);
                    manifest::write_atomic(path, expected, bytes)
                },
            },
        )
        .unwrap();
    assert_eq!(all_moved(&result), [("F/a.stl", "F/Rồng nhỏ.stl")]);
    assert_eq!(writes.get(), 1);
    let expected = [("Rồng nhỏ.stl", 1), ("keep.stl", 2)];
    assert_eq!(library.entries("F"), keys(&expected));
    let content = fs::read(library.root.join("F/Rồng nhỏ.stl")).unwrap();
    assert_eq!(content, b"content of F/a.stl");
    let text = String::from_utf8(library.bytes("F").unwrap()).unwrap();
    assert!(text.contains("futureTop") && !text.contains(OLD));
    assert_eq!(library.settle(), None, "nothing to clean up");
}

/// A video with two subtitle files, both files with tags, and files that don't belong to it.
fn film() -> Library {
    let library = Library::new();
    for name in ["film.mp4", "Film.srt", "film.en.VTT", "film2.srt", "a.stl"] {
        library.file(&format!("F/{name}"));
    }
    library.file("G/film.srt");
    library.sidecar("F", &[("film.mp4", 1), ("film.en.VTT", 2)]);
    library.scan();
    library
}

#[test]
fn move_subtitles_get_the_new_name_of_their_video_in_one_write() {
    let library = film();
    let writes = Cell::new(0);
    let tools = MoveTools {
        rename: &rename_new,
        write: &|path, expected, bytes| {
            writes.set(writes.get() + 1);
            manifest::write_atomic(path, expected, bytes)
        },
    };
    let subtitles = ["F/Film.srt", "F/film.en.VTT"];
    let result = library
        .rename_video("F/film.mp4", "trip", &subtitles, &tools)
        .unwrap();
    assert_eq!(
        all_moved(&result),
        [
            ("F/film.mp4", "F/trip.mp4"),
            ("F/Film.srt", "F/trip.srt"),
            ("F/film.en.VTT", "F/trip.en.VTT"),
        ]
    );
    assert_eq!(writes.get(), 1);
    let expected = [("trip.en.VTT", 2), ("trip.mp4", 1)];
    assert_eq!(library.entries("F"), keys(&expected));
    let content = fs::read(library.root.join("F/trip.en.VTT")).unwrap();
    assert_eq!(content, b"content of F/film.en.VTT");
    assert_eq!(library.settle(), None, "nothing to clean up");

    // And back, as Undo does it.
    let subtitles = ["F/trip.srt", "F/trip.en.VTT"];
    let result = library
        .rename_video("F/trip.mp4", "film", &subtitles, &DISK)
        .unwrap();
    assert_eq!(all_moved(&result).len(), 3);
    let expected = [("film.en.VTT", 2), ("film.mp4", 1)];
    assert_eq!(library.entries("F"), keys(&expected));
}

#[test]
fn move_subtitles_with_the_new_spelling_already_are_left_alone() {
    let library = film();
    let result = library
        .rename_video("F/film.mp4", "Film", &["F/Film.srt"], &DISK)
        .unwrap();
    assert_eq!(all_moved(&result), [("F/film.mp4", "F/Film.mp4")]);
}

#[test]
fn move_subtitles_that_cannot_go_stop_the_rename() {
    let library = film();
    library.file("F/trip.en.VTT");
    library.file("F/film.en.srt");
    let before = library.everything();
    let refuses = |video: &str, name: &str, subtitle: &str, why| {
        let answer = library.rename_video(video, name, &[subtitle], &DISK);
        library.refuses(answer, &before, why);
    };
    let not_its = "not a subtitle file of this video";
    refuses("F/film.mp4", "new", "F/film2.srt", not_its);
    refuses("F/film.mp4", "new", "G/film.srt", not_its);
    refuses("F/film.mp4", "new", "F/a.stl", not_its);
    refuses("F/film.mp4", "new", "F/film.mp4", not_its);
    refuses("F/film2.srt", "new", "F/film2.srt", not_its);
    refuses("F/film.mp4", "new", "F/gone.srt", "absent during scan");
    refuses("F/film.mp4", "trip", "F/film.en.VTT", "already used");
    refuses("F/film.mp4", &"n".repeat(250), "F/film.en.VTT", "too long");
    // `film.srt` would take the name of `film.en.srt`.
    let answer = library.rename_video(
        "F/film.mp4",
        "film.en",
        &["F/Film.srt", "F/film.en.srt"],
        &DISK,
    );
    library.refuses(answer, &before, "already used");
    let twice = ["F/Film.srt", "F/Film.srt"];
    let answer = library.rename_video("F/film.mp4", "new", &twice, &DISK);
    library.refuses(answer, &before, "selected twice");
}

#[test]
fn move_subtitles_that_fail_after_the_video_are_named() {
    let library = film();
    let tools = MoveTools {
        rename: &|from, to| match from.extension().unwrap().to_str() {
            Some("srt") => Err(RenameError::Other("disk gone".into())),
            _ => rename_new(from, to),
        },
        write: &manifest::write_atomic,
    };
    let subtitles = ["F/Film.srt", "F/film.en.VTT"];
    let result = library
        .rename_video("F/film.mp4", "trip", &subtitles, &tools)
        .unwrap();
    assert!(result.error.is_some());
    assert_eq!(result.moved.len(), 1);
    assert_eq!(result.moved[0].to, "F/trip.mp4");
    assert_eq!(result.not_moved, ["path:F/Film.srt", "path:F/film.en.VTT"]);
    let expected = [("film.en.VTT", 2), ("trip.mp4", 1)];
    assert_eq!(library.entries("F"), keys(&expected));
}

/// The writer of the app, with a count.
fn counted<'t>(
    writes: &'t Cell<usize>,
) -> impl Fn(&Path, Option<&[u8]>, &[u8]) -> Result<(), String> + 't {
    |path, expected, bytes| {
        writes.set(writes.get() + 1);
        manifest::write_atomic(path, expected, bytes)
    }
}

#[test]
fn rename_several_items_in_one_step_with_one_write() {
    let library = film();
    fs::create_dir(library.root.join("F/dir")).unwrap();
    fs::write(library.root.join("F/dir/in.stl"), b"in").unwrap();
    library.scan();
    let writes = Cell::new(0);
    let write = counted(&writes);
    let tools = MoveTools {
        rename: &rename_new,
        write: &write,
    };
    let result = library
        .rename_all(
            &[
                ("F/a.stl", "A", &[]),
                ("F/dir", "Models v1.2", &[]),
                ("F/film.mp4", "Trip 1", &["F/Film.srt", "F/film.en.VTT"]),
            ],
            &tools,
        )
        .unwrap();
    assert_eq!(
        all_moved(&result),
        [
            ("F/a.stl", "F/A.stl"),
            ("F/dir", "F/Models v1.2"),
            ("F/film.mp4", "F/Trip 1.mp4"),
            ("F/Film.srt", "F/Trip 1.srt"),
            ("F/film.en.VTT", "F/Trip 1.en.VTT"),
        ]
    );
    assert_eq!(writes.get(), 1);
    let expected = [("Trip 1.en.VTT", 2), ("Trip 1.mp4", 1)];
    assert_eq!(library.entries("F"), keys(&expected));
    assert_eq!(
        fs::read(library.root.join("F/Models v1.2/in.stl")).unwrap(),
        b"in"
    );
    assert_eq!(library.settle(), None, "nothing to clean up");
}

#[test]
fn rename_several_changes_nothing_when_one_name_is_a_problem() {
    let library = film();
    let before = library.everything();
    let refuses = |renames: &[(&str, &str, &[&str])], why, named: Option<&str>| {
        let answer = library.rename_all(renames, &DISK);
        if let Some(name) = named {
            let details = answer.as_ref().unwrap_err().details.clone();
            assert_eq!(details.as_deref(), Some(name));
        }
        library.refuses(answer, &before, why);
    };
    let good: (&str, &str, &[&str]) = ("F/a.stl", "b", &[]);
    let taken = "already used in the folder";
    refuses(&[], "at least one item", None);
    refuses(
        &[good, ("F/film.mp4", "x?", &[])],
        "can't contain",
        Some("“x?.mp4”"),
    );
    refuses(
        &[good, ("F/film.mp4", "film", &[])],
        "already the item's name",
        Some("“film.mp4”"),
    );
    refuses(
        &[("F/Film.srt", "x", &[]), ("F/film2.srt", "X", &[])],
        "same name as another selected item",
        None,
    );
    // Also when the item that has the name now gets another one.
    refuses(
        &[("F/film2.srt", "film3", &[]), ("F/Film.srt", "film2", &[])],
        taken,
        Some("“film2.srt”"),
    );
    refuses(
        &[
            ("F/film.mp4", "x", &["F/Film.srt"]),
            ("F/Film.srt", "y", &[]),
        ],
        "selected twice",
        None,
    );
}

#[test]
fn rename_several_keeps_what_was_done_before_a_failure() {
    let library = one();
    library.file("F/z.stl");
    library.scan();
    let fail = |from: &Path, to: &Path| {
        if from.ends_with("keep.stl") {
            return Err(RenameError::InUse("open elsewhere".into()));
        }
        rename_new(from, to)
    };
    let tools = MoveTools {
        rename: &fail,
        write: &manifest::write_atomic,
    };
    let renames: [(&str, &str, &[&str]); 3] = [
        ("F/a.stl", "1", &[]),
        ("F/keep.stl", "2", &[]),
        ("F/z.stl", "3", &[]),
    ];
    let result = library.rename_all(&renames, &tools).unwrap();
    assert!(result.error.is_some());
    assert_eq!(result.moved.len(), 1);
    assert_eq!(result.not_moved, ["path:F/keep.stl", "path:F/z.stl"]);
    assert_eq!(library.entries("F"), keys(&[("1.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn rename_several_puts_all_back_when_the_tags_cannot_be_saved() {
    let library = one();
    let before = library.everything();
    let tools = MoveTools {
        rename: &rename_new,
        write: &|_, _, _| Err("disk full".into()),
    };
    let result = library
        .rename_all(&[("F/a.stl", "1", &[]), ("F/keep.stl", "2", &[])], &tools)
        .unwrap();
    assert!(result.error.is_some() && result.moved.is_empty());
    assert_eq!(result.not_moved.len(), 2);
    assert_eq!(library.everything(), before);
}

/// `cargo test --release rename_several_time -- --ignored --nocapture`
#[test]
#[ignore = "takes a while; prints a time"]
fn rename_several_time() {
    let library = Library::new();
    let names: Vec<String> = (0..2000)
        .map(|number| format!("F/item {number}.stl"))
        .collect();
    for name in &names {
        library.file(name);
    }
    let items: serde_json::Map<_, _> = names
        .iter()
        .enumerate()
        .map(|(number, name)| {
            let id = format!("{number:08}-1111-4111-8111-111111111111");
            (
                name[2..].to_string(),
                serde_json::json!({ "id": id, "tags": ["x"] }),
            )
        })
        .collect();
    let json = serde_json::json!({ "schemaVersion": 1, "updatedAt": OLD, "items": items });
    fs::write(library.sidecar_path("F"), json.to_string()).unwrap();
    library.scan();
    let new: Vec<String> = (0..2000)
        .map(|number| format!("model {number:04}"))
        .collect();
    let renames: Vec<(&str, &str, &[&str])> = names
        .iter()
        .zip(&new)
        .map(|(from, to)| (from.as_str(), to.as_str(), &[] as &[&str]))
        .collect();
    library.snapshot();
    let start = std::time::Instant::now();
    let result = library.rename_all(&renames, &DISK).unwrap();
    println!("{} items in {:?}", result.moved.len(), start.elapsed());
    assert_eq!(result.moved.len(), 2000);
}

#[test]
fn move_apply_between_folders_writes_the_destination_first() {
    let library = two();
    let writes = RefCell::new(Vec::new());
    let result = library
        .move_with(
            &["F/a.stl", "F/keep.stl"],
            "G",
            &MoveTools {
                rename: &rename_new,
                write: &|path, expected, bytes| {
                    let folder = path.parent().unwrap().file_name().unwrap();
                    writes
                        .borrow_mut()
                        .push(folder.to_str().unwrap().to_string());
                    manifest::write_atomic(path, expected, bytes)
                },
            },
        )
        .unwrap();
    assert_eq!(
        all_moved(&result),
        [("F/a.stl", "G/a.stl"), ("F/keep.stl", "G/keep.stl")]
    );
    assert_eq!(*writes.borrow(), ["G", "F"]);
    assert!(library.entries("F").is_empty());
    let expected = [("a.stl", 1), ("keep.stl", 2), ("other.stl", 3)];
    assert_eq!(library.entries("G"), keys(&expected));
    assert_eq!(library.settle(), None);
}

#[test]
fn move_apply_to_the_library_folder_and_back() {
    let library = one();
    let result = library.move_to(&["F/a.stl"], ".").unwrap();
    assert_eq!(all_moved(&result), [("F/a.stl", "a.stl")]);
    assert_eq!(library.entries("."), keys(&[("a.stl", 1)]));
    let result = library.move_to(&["a.stl"], "F").unwrap();
    assert_eq!(all_moved(&result), [("a.stl", "F/a.stl")]);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    assert_eq!(library.settle(), None);
}

/// Windows can't hold such a name, but a library from a Mac can.
#[cfg(unix)]
#[test]
fn move_apply_rename_repairs_a_name_that_ends_with_a_dot() {
    let library = Library::new();
    library.file("F/part.");
    let result = library.rename_in_app("F/part.", "part").unwrap();
    assert_eq!(all_moved(&result), [("F/part.", "F/part")]);
}

#[test]
fn move_apply_untagged_items_write_no_sidecar() {
    let library = Library::new();
    library.file("F/a.stl");
    library.file("G/b.stl");
    let result = library.move_to(&["F/a.stl"], "G").unwrap();
    assert_eq!(all_moved(&result), [("F/a.stl", "G/a.stl")]);
    assert!(library.bytes("F").is_none() && library.bytes("G").is_none());
}

#[test]
fn move_apply_folder_with_its_own_entry() {
    let library = Library::new();
    library.file("F/in/a.stl");
    library.file("G/b.stl");
    library.sidecar("F", &[(".", 1)]);
    library.sidecar("F/in", &[("a.stl", 2)]);
    library.scan();
    let before = (library.bytes("F"), library.bytes("F/in"));
    let result = library.move_to(&["F"], "G").unwrap();
    assert_eq!(all_moved(&result), [("F", "G/F")]);
    assert_eq!((library.bytes("G/F"), library.bytes("G/F/in")), before);
    assert!(library.bytes("G").is_none(), "nothing to write");
    let result = library.rename_in_app("G/F", "v2.0 dragons").unwrap();
    assert_eq!(all_moved(&result), [("G/F", "G/v2.0 dragons")]);
    assert_eq!(library.settle(), None, "records of what is inside follow");
    assert!(library.copies().is_empty());
}

#[test]
fn move_apply_folder_with_its_entry_in_the_parent() {
    let library = Library::new();
    library.file("F/in/a.stl");
    library.file("G/b.stl");
    library.sidecar("F", &[("in", 1)]);
    library.sidecar("F/in", &[("a.stl", 2)]);
    library.scan();
    library.move_to(&["F/in"], "G").unwrap();
    assert!(library.entries("F").is_empty());
    assert_eq!(library.entries("G"), keys(&[("in", 1)]));
    library.rename_in_app("G/in", "out").unwrap();
    assert_eq!(library.entries("G"), keys(&[("out", 1)]));
    assert_eq!(library.entries("G/out"), keys(&[("a.stl", 2)]));
    assert_eq!(library.settle(), None);
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn move_apply_change_of_case() {
    let library = one();
    library.rename_in_app("F/a.stl", "A").unwrap();
    assert_eq!(library.entries("F"), keys(&[("A.stl", 1), ("keep.stl", 2)]));
    library.rename_in_app("F", "f").unwrap();
    assert!(library.everything().contains_key("f/A.stl"));
    assert_eq!(library.settle(), None);
}

#[test]
fn move_apply_checks_change_nothing() {
    let library = two();
    library.file("F/KEEP2.stl");
    library.file("G/keep2.stl");
    library.file("F/in/deep.stl");
    library.file("H/same.stl");
    library.file("F/same.stl");
    library.sidecar("H", &[("gone.stl", 4)]);
    library.file("F/gone.stl");
    library.sidecar("B", &[]);
    fs::write(library.sidecar_path("B"), b"{ broken").unwrap();
    library.file("B/b.stl");
    let before = library.everything();
    let refuses = |answer, why| library.refuses(answer, &before, why);

    refuses(library.rename_in_app("F/a.stl", ""), "Enter a name");
    refuses(library.rename_in_app("F/a.stl", "../x"), "can't contain");
    refuses(
        library.rename_in_app("F/a.stl", "a"),
        "already the item's name",
    );
    refuses(library.rename_in_app("F/a.stl", "Keep"), "already used");
    refuses(library.rename_in_app(".", "x"), "library folder itself");
    refuses(library.move_to(&[], "G"), "at least one");
    refuses(library.move_to(&["F/a.stl"], "F"), "already in this folder");
    refuses(
        library.move_to(&["F/a.stl"], "G/other.stl"),
        "Choose a folder",
    );
    refuses(library.move_to(&["F/KEEP2.stl"], "G"), "already used");
    refuses(
        library.move_to(&["F/a.stl", "F/a.stl"], "G"),
        "selected twice",
    );
    refuses(library.move_to(&["F", "F/a.stl"], "G"), "not both");
    refuses(library.move_to(&["F"], "F/in"), "into itself");
    refuses(
        library.move_to(&["F/same.stl", "H/same.stl"], "G"),
        "same name",
    );
    refuses(library.move_to(&["F/gone.stl"], "H"), "missing item named");
    refuses(library.move_to(&["H/gone.stl"], "G"), "is missing");
    refuses(library.move_to(&["F/a.stl"], "B"), "can't be read");
    refuses(library.move_to(&["B/b.stl"], "G"), "metadata");
    refuses(
        library.move_to(&["F/nothing.stl"], "G"),
        "absent during scan",
    );
    refuses(
        library.move_to(&["F/a.stl"], "nowhere"),
        "absent during scan",
    );
}

#[test]
fn move_apply_refuses_what_changed_since_the_scan() {
    let library = two();
    library.snapshot();
    fs::write(library.root.join("F/a.stl"), b"edited elsewhere, longer").unwrap();
    let before = library.everything();
    let ids = ["path:F/a.stl".to_string()];
    let answer = move_assets_with(&library.state, "library", &ids, "path:G", &DISK);
    library.refuses(answer, &before, "rescan before renaming or moving");
    let answer = move_assets_with(&library.state, "other", &ids, "path:G", &DISK);
    library.refuses(answer, &before, "Unknown library");
}

#[cfg(unix)]
#[test]
fn move_apply_refuses_links() {
    let library = two();
    library.snapshot();
    let outside = library.dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::rename(library.root.join("G"), library.dir.path().join("was G")).unwrap();
    std::os::unix::fs::symlink(&outside, library.root.join("G")).unwrap();
    let ids = ["path:F/a.stl".to_string()];
    assert!(move_assets_with(&library.state, "library", &ids, "path:G", &DISK).is_err());
    assert!(library.root.join("F/a.stl").exists());
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
}

#[test]
fn move_apply_a_name_that_appears_at_the_last_moment_is_kept() {
    let library = two();
    let result = library
        .move_with(
            &["F/a.stl", "F/keep.stl"],
            "G",
            &MoveTools {
                rename: &|from, to| {
                    if to.ends_with("keep.stl") {
                        fs::write(to, b"theirs").unwrap();
                    }
                    rename_new(from, to)
                },
                write: &manifest::write_atomic,
            },
        )
        .unwrap();
    assert_eq!(
        fs::read(library.root.join("G/keep.stl")).unwrap(),
        b"theirs"
    );
    assert_eq!(result.moved.len(), 1);
    assert_eq!(result.not_moved, ["path:F/keep.stl"]);
    assert!(result.error.unwrap().message.contains("already used"));
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
    assert_eq!(
        library.entries("G"),
        keys(&[("a.stl", 1), ("other.stl", 3)])
    );
}

fn fail_write_in(
    folder: &'static str,
) -> impl Fn(&Path, Option<&[u8]>, &[u8]) -> Result<(), String> {
    move |path, expected, bytes| {
        if path.parent().unwrap().ends_with(folder) {
            return Err("disk full".into());
        }
        manifest::write_atomic(path, expected, bytes)
    }
}

#[test]
fn move_apply_a_failed_destination_puts_the_items_back() {
    let library = two();
    let before = library.everything();
    let tools = MoveTools {
        rename: &rename_new,
        write: &fail_write_in("G"),
    };
    let result = library
        .move_with(&["F/a.stl", "F/keep.stl"], "G", &tools)
        .unwrap();
    assert_eq!(library.everything(), before);
    assert!(result.moved.is_empty() && result.left_elsewhere.is_empty());
    assert_eq!(result.not_moved, ["path:F/keep.stl", "path:F/a.stl"]);
    assert_eq!(result.error.unwrap().details.unwrap(), "disk full");
    // The notes are gone: a copied folder doesn't look like a move that stopped.
    let folder = library.dir.path().join("app/sightings");
    let file = fs::read_dir(folder).unwrap().next().unwrap().unwrap();
    let json: serde_json::Value = serde_json::from_slice(&fs::read(file.path()).unwrap()).unwrap();
    let records = json["sightings"]["records"].as_object().unwrap();
    assert_eq!(records.len(), 3);
    assert!(records.values().all(|record| record["movingTo"].is_null()));
    assert_eq!(library.settle(), None);
}

#[test]
fn move_apply_a_failed_rename_inside_a_folder_is_undone() {
    let library = one();
    let before = library.everything();
    let tools = MoveTools {
        rename: &rename_new,
        write: &fail_write_in("F"),
    };
    let result = library.rename_with("F/a.stl", "b", &tools).unwrap();
    assert_eq!(library.everything(), before);
    assert_eq!(result.not_moved, ["path:F/a.stl"]);
}

#[test]
fn move_apply_names_what_could_not_be_put_back() {
    let library = two();
    let tools = MoveTools {
        rename: &|from, to| {
            if from.starts_with(library.root.join("G")) {
                return Err(RenameError::Other("gone".into()));
            }
            rename_new(from, to)
        },
        write: &fail_write_in("G"),
    };
    let result = library.move_with(&["F/a.stl"], "G", &tools).unwrap();
    let left = MovePaths {
        from: "F/a.stl".into(),
        to: "G/a.stl".into(),
    };
    assert_eq!(result.left_elsewhere, [left]);
    assert!(result.moved.is_empty() && result.not_moved.is_empty());
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    library.settle();
    assert_eq!(
        counts(&library.run()),
        [1, 0, 0, 0, 0],
        "cleanup follows it"
    );
    assert_eq!(
        library.entries("G"),
        keys(&[("a.stl", 1), ("other.stl", 3)])
    );
}

#[test]
fn move_apply_a_failed_source_is_finished_by_cleanup() {
    let library = two();
    let tools = MoveTools {
        rename: &rename_new,
        write: &fail_write_in("F"),
    };
    let result = library.move_with(&["F/a.stl"], "G", &tools).unwrap();
    assert!(result.old_entries_left && result.error.is_some());
    assert_eq!(result.moved.len(), 1);
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    assert_eq!(
        library.entries("G"),
        keys(&[("a.stl", 1), ("other.stl", 3)])
    );
    library.settle();
    library.run();
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
    assert_eq!(
        library.entries("G"),
        keys(&[("a.stl", 1), ("other.stl", 3)])
    );
    assert_eq!(library.settle(), None);
}

/// Runs a move that dies at a chosen point, starts the app again and lets the cleanup do its work.
fn stopped(die: &dyn Fn(&str, &Path) -> bool) -> Library {
    let mut library = two();
    library.snapshot();
    let ids = ["path:F/a.stl", "path:F/keep.stl"].map(String::from);
    let died = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let rename = |from: &Path, to: &Path| {
            assert!(!die("rename", to), "the app stops here");
            rename_new(from, to)
        };
        let write = |path: &Path, expected: Option<&[u8]>, bytes: &[u8]| {
            assert!(!die("write", path), "the app stops here");
            manifest::write_atomic(path, expected, bytes)
        };
        let tools = MoveTools {
            rename: &rename,
            write: &write,
        };
        move_assets_with(&library.state, "library", &ids, "path:G", &tools)
    }));
    assert!(died.is_err());
    library.restart();
    library.settle();
    library.run();
    library.settle();
    library.run();
    library
}

#[test]
fn move_apply_a_stop_at_any_step_loses_nothing() {
    let steps: [(&str, &str); 4] = [
        ("rename", "G/a.stl"),
        ("rename", "G/keep.stl"),
        ("write", "G/.asset-tags.json"),
        ("write", "F/.asset-tags.json"),
    ];
    for (step, at) in steps {
        let library = stopped(&|kind, path| kind == step && path.ends_with(at));
        for (name, number) in [("a.stl", 1), ("keep.stl", 2)] {
            let folder = if library.root.join("G").join(name).exists() {
                "G"
            } else {
                "F"
            };
            assert!(
                library
                    .entries(folder)
                    .contains(&(name.to_string(), number)),
                "{name} after a stop at {step} {at}"
            );
            let other = if folder == "G" { "F" } else { "G" };
            assert!(!library.entries(other).iter().any(|(key, _)| key == name));
        }
        assert_eq!(library.settle(), None, "{step} {at}");
    }
}

#[test]
fn move_apply_stops_at_the_first_folder_that_fails() {
    let library = Library::new();
    for (folder, number) in [("A", 1), ("B", 2), ("C", 3)] {
        library.file(&format!("{folder}/{number}.stl"));
        library.sidecar(folder, &[(format!("{number}.stl").as_str(), number)]);
    }
    library.file("G/x.stl");
    library.scan();
    let tools = MoveTools {
        rename: &|from, to| {
            if to.ends_with("2.stl") {
                return Err(RenameError::InUse("open".into()));
            }
            rename_new(from, to)
        },
        write: &manifest::write_atomic,
    };
    let result = library
        .move_with(&["C/3.stl", "A/1.stl", "B/2.stl"], "G", &tools)
        .unwrap();
    assert_eq!(result.moved.len(), 1);
    assert_eq!(result.moved[0].to, "G/1.stl");
    assert_eq!(result.not_moved, ["path:B/2.stl", "path:C/3.stl"]);
    assert_eq!(library.entries("G"), keys(&[("1.stl", 1)]));
    assert_eq!(library.entries("B"), keys(&[("2.stl", 2)]));
    assert!(result.error.unwrap().message.contains("another program"));
}

#[test]
fn move_apply_old_rows_are_unknown_until_the_next_scan() {
    let library = two();
    library.move_to(&["F/a.stl"], "G").unwrap();
    let ids = ["path:F/a.stl".to_string()];
    let again = move_assets_with(&library.state, "library", &ids, "path:G", &DISK);
    assert!(again.unwrap_err().message.contains("absent during scan"));
}

#[test]
fn move_apply_voids_a_pending_tag_rename() {
    let library = two();
    library.snapshot();
    let before = library
        .state
        .inner
        .lock()
        .unwrap()
        .rename
        .current_generation();
    library.move_to(&["F/a.stl"], "G").unwrap();
    assert_ne!(
        library
            .state
            .inner
            .lock()
            .unwrap()
            .rename
            .current_generation(),
        before
    );
}

#[test]
fn move_apply_result_shape_is_pinned() {
    let result = MoveResult {
        moved: vec![MovedItem {
            asset_id: "path:F/a.stl".into(),
            from: "F/a.stl".into(),
            to: "G/a.stl".into(),
            new_id: "path:G/a.stl".into(),
        }],
        not_moved: vec!["path:F/b.stl".into()],
        left_elsewhere: vec![MovePaths {
            from: "F/c.stl".into(),
            to: "G/c.stl".into(),
        }],
        old_entries_left: true,
        error: Some(AppError {
            message: "The folder's tags could not be saved".into(),
            path: Some("F/.asset-tags.json".into()),
            details: Some("disk full".into()),
        }),
    };
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/asset-move-result.json")).unwrap();
    assert_eq!(serde_json::to_value(result).unwrap(), fixture);
}

// What the reviews found

/// Entry 9 of folder `D`, held by its parent `F`, and an empty file with entry 8, on a drive without lasting IDs.
fn without_look() -> Library {
    let library = Library::new();
    library.file("F/D/in.stl");
    library.file("F/empty.stl");
    fs::write(library.root.join("F/empty.stl"), b"").unwrap();
    library.sidecar("F", &[("D", 9), ("empty.stl", 8)]);
    library.file("G/other.stl");
    library
}

/// The records on disk, without what only a drive with lasting IDs has.
fn forget_ids(library: &Library) {
    let folder = library.dir.path().join("app/sightings");
    let path = fs::read_dir(folder)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let mut json: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    for record in json["sightings"]["records"]
        .as_object_mut()
        .unwrap()
        .values_mut()
    {
        record["fileId"] = serde_json::Value::Null;
    }
    fs::write(&path, json.to_string()).unwrap();
}

/// No scan had recorded the entries, and neither item can be recognized by its look.
#[test]
fn move_review_a_failed_source_is_finished_without_records_and_look() {
    for forget in [false, true] {
        let mut library = without_look();
        let tools = MoveTools {
            rename: &rename_new,
            write: &fail_write_in("F"),
        };
        let result = library
            .move_with(&["F/D", "F/empty.stl"], "G", &tools)
            .unwrap();
        assert!(result.old_entries_left);
        if forget {
            forget_ids(&library);
            library.restart();
        }
        library.settle();
        library.run();
        assert!(library.entries("F").is_empty(), "forget {forget}");
        assert_eq!(library.entries("G"), keys(&[("D", 9), ("empty.stl", 8)]));
        assert_eq!(library.settle(), None);
    }
}

/// A file that was just tagged, and an app that stops before any sidecar is written.
#[test]
fn move_review_a_stop_before_any_scan_recorded_the_entry() {
    let mut library = Library::new();
    library.file("F/a.stl");
    library.sidecar("F", &[("a.stl", 1)]);
    library.file("G/other.stl");
    let died = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let write = |_: &Path, _: Option<&[u8]>, _: &[u8]| panic!("the app stops here");
        let tools = MoveTools {
            rename: &rename_new,
            write: &write,
        };
        library.move_with(&["F/a.stl"], "G", &tools)
    }));
    assert!(died.is_err());
    library.restart();
    library.settle();
    library.run();
    library.settle();
    library.run();
    assert_eq!(library.entries("G"), keys(&[("a.stl", 1)]));
    assert!(library.entries("F").is_empty());
}

#[test]
fn move_review_a_source_that_sync_changed_gets_a_second_try() {
    let library = two();
    let tries = Cell::new(0);
    let tools = MoveTools {
        rename: &rename_new,
        write: &|path, expected, bytes| {
            if path.parent().unwrap().ends_with("F") {
                tries.set(tries.get() + 1);
                if tries.get() == 1 {
                    library.file("F/new.stl");
                    library.sidecar("F", &[("a.stl", 1), ("keep.stl", 2), ("new.stl", 7)]);
                }
            }
            manifest::write_atomic(path, expected, bytes)
        },
    };
    let result = library.move_with(&["F/a.stl"], "G", &tools).unwrap();
    assert_eq!(all_moved(&result), [("F/a.stl", "G/a.stl")]);
    assert_eq!(tries.get(), 2);
    assert_eq!(
        library.entries("F"),
        keys(&[("keep.stl", 2), ("new.stl", 7)])
    );
}

#[test]
fn move_review_names_are_compared_without_unicode_form() {
    let (composed, decomposed) = ("\u{111}\u{e8}n.stl", "\u{111}e\u{300}n.stl");
    let library = Library::new();
    library.file(&format!("F/{decomposed}"));
    library.file("G/other.stl");
    library.sidecar("G", &[(composed, 3)]);
    library.scan();
    let answer = library.move_to(&[&format!("F/{decomposed}")], "G");
    assert!(answer.unwrap_err().message.contains("missing item named"));
}

#[test]
fn move_review_tags_that_vanished_since_the_scan_stop_the_move() {
    let library = two();
    library.snapshot();
    fs::remove_file(library.sidecar_path("F")).unwrap();
    let before = library.everything();
    let ids = ["path:F/a.stl".to_string()];
    let answer = move_assets_with(&library.state, "library", &ids, "path:G", &DISK);
    library.refuses(answer, &before, "rescan before renaming or moving");
}

/// Between the first check and the group's turn, another program changes a sidecar.
#[test]
fn move_review_sidecars_are_checked_again_for_each_group() {
    for collides in [false, true] {
        let library = two();
        library.file("A/first.stl");
        let tools = MoveTools {
            rename: &|from, to| {
                if to.ends_with("first.stl") {
                    if collides {
                        library.sidecar("G", &[("other.stl", 3), ("a.stl", 5)]);
                    } else {
                        library.sidecar("F", &[("a.stl", 6), ("keep.stl", 2)]);
                    }
                }
                rename_new(from, to)
            },
            write: &manifest::write_atomic,
        };
        let result = library
            .move_with(&["A/first.stl", "F/a.stl"], "G", &tools)
            .unwrap();
        assert_eq!(result.not_moved, ["path:F/a.stl"]);
        assert!(library.root.join("F/a.stl").exists());
        let why = if collides {
            "missing item named"
        } else {
            "rescan before"
        };
        assert!(result.error.unwrap().message.contains(why));
    }
}

#[test]
fn move_review_never_puts_back_what_another_program_put_there() {
    let library = two();
    let tools = MoveTools {
        rename: &rename_new,
        write: &|path, _, _| {
            fs::write(path.with_file_name("a.stl"), b"theirs, and longer").unwrap();
            Err("disk full".into())
        },
    };
    let result = library.move_with(&["F/a.stl"], "G", &tools).unwrap();
    assert!(!library.root.join("F/a.stl").exists());
    assert_eq!(result.left_elsewhere.len(), 1);
    let error = result.error.unwrap();
    assert!(error.details.unwrap().contains("disk full. Asset changed"));
}

/// An untagged file has nothing to lose, and a folder's own tags travel inside it.
#[test]
fn move_review_only_items_that_lost_tags_are_named_as_such() {
    let library = two();
    library.file("F/plain.stl");
    library.file("F/Own/in.stl");
    library.sidecar("F/Own", &[(".", 4)]);
    let tools = MoveTools {
        rename: &|from, to| {
            if from.starts_with(library.root.join("G")) {
                return Err(RenameError::Other("gone".into()));
            }
            rename_new(from, to)
        },
        write: &fail_write_in("G"),
    };
    let result = library
        .move_with(&["F/a.stl", "F/plain.stl", "F/Own"], "G", &tools)
        .unwrap();
    assert_eq!(result.left_elsewhere.len(), 1);
    assert_eq!(result.left_elsewhere[0].from, "F/a.stl");
    assert_eq!(result.moved.len(), 2);
}

#[test]
fn move_review_a_placeholder_written_to_is_not_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let path = |name: &str| dir.path().join(name);
    fs::write(path("a.stl"), b"dragon").unwrap();
    let answer = rename_over_placeholder(&path("a.stl"), &path("b.stl"), &|_, to| {
        // The drive fails, and the empty item can't be removed any more because another program filled it.
        fs::write(to, b"theirs").unwrap();
        Err(io::Error::other("drive error"))
    });
    assert_eq!(answer, Err(RenameError::Other("drive error".into())));
    assert_eq!(fs::read(path("b.stl")).unwrap(), b"theirs");
    assert_eq!(fs::read(path("a.stl")).unwrap(), b"dragon");
}

// New folder

impl Library {
    fn new_folder(&self, parent: &str, name: &str) -> CommandResult<String> {
        self.snapshot();
        create_folder_in(&self.state, "library", &format!("path:{parent}"), name)
    }
}

#[test]
fn new_folder_is_made_empty_and_writes_no_sidecar() {
    let library = one();
    let before = library.everything();
    assert_eq!(library.new_folder(".", "Rồng").unwrap(), "path:Rồng");
    assert_eq!(library.new_folder("F", "In").unwrap(), "path:F/In");
    let mut after = library.everything();
    assert_eq!(after.remove("Rồng"), Some(Vec::new()));
    assert_eq!(after.remove("F/In"), Some(Vec::new()));
    assert_eq!(after, before);
    // The ID is the one the next scan gives the row, so the app can select it and move items there.
    assert!(library.move_to(&["F/a.stl"], "F/In").is_ok());
}

#[test]
fn new_folder_drops_a_refresh_that_overlapped_it() {
    let library = one();
    library.snapshot();
    let generation = || {
        library
            .state
            .inner
            .lock()
            .unwrap()
            .rename
            .current_generation()
    };
    let before = generation();
    create_folder_in(&library.state, "library", "path:.", "New").unwrap();
    assert_ne!(generation(), before);
}

#[test]
fn new_folder_refusals_change_nothing() {
    let library = one();
    library.delete("F/keep.stl");
    library.file("F/Đèn/x.stl");
    let before = library.everything();
    let refuses = |parent: &str, name: &str, why: &str| {
        let error = library.new_folder(parent, name).unwrap_err();
        assert!(error.message.contains(why), "{error:?}");
        assert_eq!(library.everything(), before, "nothing changes: {why}");
    };
    refuses("F", "", "Enter a name");
    refuses("F", "../x", "can't contain");
    refuses("F", ".x", "start with a dot");
    refuses("F", "A.STL", "already used");
    refuses("F", &"đèn".nfd().collect::<String>(), "already used");
    refuses("F", "Keep.stl", "tags of a missing item");
    refuses("F/a.stl", "x", "Choose a folder");
    refuses("F/keep.stl", "x", "is missing");
    refuses("Gone", "x", "rescan before renaming or moving");
}

#[test]
fn new_folder_asks_for_a_rescan_when_the_parent_is_gone() {
    let library = one();
    library.file("G/In/x.stl");
    library.snapshot();
    fs::remove_dir_all(library.root.join("G")).unwrap();
    let error = create_folder_in(&library.state, "library", "path:G/In", "x").unwrap_err();
    assert_eq!(
        error.message,
        "Asset changed since scan; rescan before renaming or moving"
    );
    assert!(!library.root.join("G").exists());
}

#[test]
fn new_folder_needs_readable_metadata() {
    let library = one();
    fs::write(library.sidecar_path("F"), b"{ broken").unwrap();
    let error = library.new_folder("F", "x").unwrap_err();
    assert!(error.message.contains("metadata can't be read"));
    assert!(!library.root.join("F/x").exists());
}

#[cfg(unix)]
#[test]
fn new_folder_never_follows_a_link() {
    let library = one();
    library.file("G/x.stl");
    library.snapshot();
    let outside = library.dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::remove_dir_all(library.root.join("G")).unwrap();
    std::os::unix::fs::symlink(&outside, library.root.join("G")).unwrap();
    assert!(create_folder_in(&library.state, "library", "path:G", "x").is_err());
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
}

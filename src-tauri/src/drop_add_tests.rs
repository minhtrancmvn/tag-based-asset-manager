use super::*;
use crate::backend::asset_move::{rename_new, RenameError};
use crate::backend::drop_add::{
    add_dropped_domain, choose_files_domain, preview_drop_domain, AddedItem, ChosenKind,
    DropOutcome, DropPreview, DropResult, DroppedItem, NotAdded, Tools, DISK,
};
use crate::backend::library_move_copy::WORK_PREFIX;
use crate::drop_in::DropState;
use std::collections::BTreeMap;

/// `F/a.stl` with tags in the library, and a folder outside it to drop from.
pub(super) struct Setup {
    pub(super) library: Library,
    pub(super) outside: PathBuf,
}

pub(super) fn setup() -> Setup {
    let library = Library::new();
    library.file("F/a.stl");
    library.sidecar("F", &[("a.stl", 1)]);
    library.scan();
    library.snapshot();
    let outside = fs::canonicalize(library.dir.path())
        .unwrap()
        .join("downloads");
    fs::create_dir(&outside).unwrap();
    Setup { library, outside }
}

pub(super) fn everything(root: &Path) -> BTreeMap<String, Option<Vec<u8>>> {
    let mut found = BTreeMap::new();
    let mut open = vec![root.to_path_buf()];
    while let Some(folder) = open.pop() {
        for item in fs::read_dir(folder).unwrap() {
            let path = item.unwrap().path();
            let name = path.strip_prefix(root).unwrap().to_str().unwrap();
            let name = name.replace('\\', "/");
            if path.is_dir() {
                found.insert(name, None);
                open.push(path);
            } else {
                found.insert(name, Some(fs::read(&path).unwrap()));
            }
        }
    }
    found
}

impl Setup {
    fn drop_file(&self, path: &str) -> PathBuf {
        let on_disk = self.outside.join(path);
        fs::create_dir_all(on_disk.parent().unwrap()).unwrap();
        fs::write(&on_disk, format!("dropped {path}")).unwrap();
        on_disk
    }

    fn preview(&self, folder: &str, paths: &[PathBuf]) -> CommandResult<Vec<DroppedItem>> {
        self.preview_both(folder, paths).map(|(items, _)| items)
    }

    /// As they are, and with ZIP files unpacked.
    pub(super) fn preview_both(
        &self,
        folder: &str,
        paths: &[PathBuf],
    ) -> CommandResult<(Vec<DroppedItem>, Option<Vec<DroppedItem>>)> {
        let drops = DropState::with_drop("drop", paths.to_vec());
        let names = ("library", folder, "drop");
        match preview_drop_domain(&self.library.state, &drops, names, "run", &DISK)? {
            DropPreview::Ready { items, unpacked } => Ok((items, unpacked)),
            DropPreview::Cancelled => panic!("cancelled"),
        }
    }

    fn add_with(
        &self,
        folder: &str,
        paths: &[PathBuf],
        tools: &Tools,
    ) -> CommandResult<DropResult> {
        self.add_choosing(folder, paths, false, tools)
    }

    pub(super) fn add_choosing(
        &self,
        folder: &str,
        paths: &[PathBuf],
        unpack: bool,
        tools: &Tools,
    ) -> CommandResult<DropResult> {
        let drops = DropState::with_drop("drop", paths.to_vec());
        let names = ("library", folder, "drop");
        let state = &self.library.state;
        match add_dropped_domain(state, &drops, names, unpack, "run", tools, &mut |_| {})? {
            DropOutcome::Done { result } => {
                assert_eq!(drops.paths("drop").is_none(), !result.added.is_empty());
                Ok(result)
            }
            DropOutcome::Cancelled => panic!("cancelled"),
        }
    }

    fn add(&self, folder: &str, paths: &[PathBuf]) -> DropResult {
        self.add_with(folder, paths, &DISK).unwrap()
    }

    fn problem(&self, path: &Path) -> String {
        let items = self.preview("path:F", &[path.to_path_buf()]).unwrap();
        let problem = items[0].problem.clone().expect("a problem");
        // Adding says the same and changes nothing.
        let before = everything(&self.library.root);
        let result = self.add("path:F", &[path.to_path_buf()]);
        assert_eq!(result.not_added[0].reason, problem);
        assert!(result.added.is_empty());
        assert_eq!(everything(&self.library.root), before);
        problem
    }
}

pub(super) fn names(result: &DropResult) -> Vec<&str> {
    result.added.iter().map(|item| item.name.as_str()).collect()
}

#[test]
fn adds_files_and_folders_and_leaves_the_originals() {
    let setup = setup();
    let file = setup.drop_file("rồng.stl");
    setup.drop_file("Set/in.stl");
    setup.drop_file("Set/Deep/x.stl");
    fs::create_dir(setup.outside.join("Set/Empty")).unwrap();
    let time = fs::metadata(&file).unwrap().modified().unwrap();
    let (originals, before) = (everything(&setup.outside), everything(&setup.library.root));

    let paths = [file, setup.outside.join("Set")];
    let shown = setup.preview("path:F", &paths).unwrap();
    assert_eq!((shown[0].files, shown[1].files), (1, 2));
    assert_eq!(everything(&setup.library.root), before);

    let result = setup.add("path:F", &paths);
    assert_eq!(names(&result), ["rồng.stl", "Set"]);
    assert_eq!(result.added[0].id, "path:F/rồng.stl");
    assert!(result.not_added.is_empty());
    assert_eq!(everything(&setup.outside), originals);
    let mut expected = before;
    for (name, content) in originals {
        expected.insert(format!("F/{name}"), content);
    }
    assert_eq!(everything(&setup.library.root), expected);
    let copied = fs::metadata(setup.library.root.join("F/rồng.stl")).unwrap();
    assert_eq!(copied.modified().unwrap(), time);
}

#[test]
fn adds_to_the_library_folder() {
    let setup = setup();
    let result = setup.add("path:.", &[setup.drop_file("new.stl")]);
    assert_eq!(result.added[0].id, "path:new.stl");
    assert!(setup.library.root.join("new.stl").is_file());
}

#[test]
fn a_taken_name_gets_a_number_and_nothing_is_replaced() {
    let setup = setup();
    setup.library.file("F/Set/old.stl");
    setup.library.file("F/a 2.stl");
    // The tags of an item that is missing: a new file must not get them.
    setup
        .library
        .sidecar("F", &[("a.stl", 1), ("waiting.stl", 2)]);
    setup.library.scan();
    setup.library.snapshot();
    let before = everything(&setup.library.root);
    let paths = [
        setup.drop_file("one/A.STL"),
        setup.drop_file("two/a.stl"),
        setup.drop_file("waiting.stl"),
        setup.drop_file("three/set/x.stl"),
    ];
    let paths = [
        paths[0].clone(),
        paths[1].clone(),
        paths[2].clone(),
        setup.outside.join("three/set"),
    ];
    let expected = ["A 3.STL", "a 4.stl", "waiting 2.stl", "set 2"];
    let shown = setup.preview("path:F", &paths).unwrap();
    let shown: Vec<_> = shown
        .iter()
        .map(|item| item.new_name.as_deref().unwrap())
        .collect();
    assert_eq!(shown, expected);
    assert_eq!(names(&setup.add("path:F", &paths)), expected);
    let after = everything(&setup.library.root);
    for (name, content) in before {
        assert_eq!(after[&name], content, "{name}");
    }
}

#[test]
fn a_name_taken_at_the_last_moment_gets_the_next_number() {
    let setup = setup();
    let file = setup.drop_file("new.stl");
    let folder = setup.library.root.join("F");
    let tools = Tools {
        rename: &|from, to| {
            let _ = fs::write(folder.join("new.stl"), "another program");
            rename_new(from, to)
        },
        ..DISK
    };
    let result = setup.add_with("path:F", &[file], &tools).unwrap();
    assert_eq!(names(&result), ["new 2.stl"]);
    assert_eq!(
        fs::read(folder.join("new.stl")).unwrap(),
        b"another program"
    );
}

#[test]
fn says_why_an_item_cannot_be_added() {
    let setup = setup();
    let library = &setup.library;
    assert!(setup
        .problem(&library.root.join("F/a.stl"))
        .contains("already in a library"));
    assert!(setup.problem(&library.root).contains("holds a library"));
    let parent = fs::canonicalize(library.dir.path()).unwrap();
    assert!(setup.problem(&parent).contains("holds a library"));
    assert!(setup
        .problem(&setup.outside.join("gone.stl"))
        .contains("can't be read"));
    let sidecar = setup.drop_file(manifest::MANIFEST_NAME);
    assert!(setup.problem(&sidecar).contains("start with a dot"));
    let hidden = setup.drop_file("Thumbs.db");
    assert!(setup.problem(&hidden).contains("never shows"));
}

#[cfg(unix)]
#[test]
fn links_are_refused_also_inside_a_folder() {
    let setup = setup();
    let file = setup.drop_file("real.stl");
    let link = setup.outside.join("link.stl");
    std::os::unix::fs::symlink(&file, &link).unwrap();
    assert!(setup.problem(&link).contains("is a link"));
    setup.drop_file("Set/in.stl");
    std::os::unix::fs::symlink(&file, setup.outside.join("Set/link.stl")).unwrap();
    assert!(setup
        .problem(&setup.outside.join("Set"))
        .contains("holds a link"));
}

#[test]
fn one_bad_item_does_not_stop_the_others() {
    let setup = setup();
    let paths = [setup.drop_file("good.stl"), setup.outside.join("gone.stl")];
    let result = setup.add("path:F", &paths);
    assert_eq!(names(&result), ["good.stl"]);
    assert_eq!(result.not_added[0].name, "gone.stl");
}

#[test]
fn tags_in_a_folder_come_along_unless_their_ids_are_used() {
    let setup = setup();
    let write = |folder: &str, number: u8| {
        setup.drop_file(&format!("{folder}/x.stl"));
        setup.library.sidecar("spare", &[("x.stl", number)]);
        let from = setup.library.sidecar_path("spare");
        fs::rename(
            from,
            setup.outside.join(folder).join(manifest::MANIFEST_NAME),
        )
        .unwrap();
        fs::remove_dir(setup.library.root.join("spare")).unwrap();
        setup.outside.join(folder)
    };
    let (used, new, again) = (write("Used", 1), write("New", 5), write("Again", 5));
    let result = setup.add("path:F", &[used, new, again]);
    assert_eq!(names(&result), ["New"]);
    assert_eq!(setup.library.entries("F/New"), [("x.stl".to_string(), 5)]);
    let refused: Vec<_> = result.not_added.iter().map(|item| &item.name).collect();
    assert_eq!(refused, ["Used", "Again"]);
    assert!(result.not_added[0].reason.contains("already belong"));
}

#[test]
fn cloud_files_and_a_full_drive_are_refused_before_anything_is_copied() {
    let setup = setup();
    let file = setup.drop_file("new.stl");
    let before = everything(&setup.library.root);
    let cloud = Tools {
        downloads: &|_| true,
        ..DISK
    };
    let result = setup
        .add_with("path:F", std::slice::from_ref(&file), &cloud)
        .unwrap();
    assert!(result.not_added[0].reason.contains("only in the cloud"));
    let full = Tools {
        free_space: &|_| Some(3),
        ..DISK
    };
    let error = setup.add_with("path:F", &[file], &full).unwrap_err();
    assert!(error.message.contains("enough free space"));
    assert_eq!(everything(&setup.library.root), before);
}

#[test]
fn a_stop_while_copying_adds_nothing() {
    let setup = setup();
    let paths = vec![setup.drop_file("one.stl"), setup.drop_file("two.stl")];
    let before = everything(&setup.library.root);
    let drops = DropState::with_drop("drop", paths);
    let state = &setup.library.state;
    let names = ("library", "path:F", "drop");
    let mut seen = Vec::new();
    let outcome = add_dropped_domain(state, &drops, names, false, "run", &DISK, &mut |progress| {
        seen.push(progress.finishing);
        cancel_scan_domain(state, "library", "run").unwrap();
    })
    .unwrap();
    assert_eq!(outcome, DropOutcome::Cancelled);
    assert_eq!(seen, [false]);
    assert_eq!(everything(&setup.library.root), before);
    // It can be tried again.
    assert!(drops.paths("drop").is_some());
}

#[test]
fn an_item_that_cannot_get_its_place_stays_out_and_leaves_no_copy() {
    let setup = setup();
    let paths = [setup.drop_file("bad.stl"), setup.drop_file("good.stl")];
    let tools = Tools {
        rename: &|from, to| {
            if to.ends_with("bad.stl") {
                return Err(RenameError::Other("disk broke".into()));
            }
            rename_new(from, to)
        },
        ..DISK
    };
    let result = setup.add_with("path:F", &paths, &tools).unwrap();
    assert_eq!(names(&result), ["good.stl"]);
    assert!(result.not_added[0].reason.contains("disk broke"));
    let left = everything(&setup.library.root);
    assert!(
        left.keys().all(|name| !name.contains(WORK_PREFIX)),
        "{left:?}"
    );
    assert!(!left.contains_key("F/bad.stl"));
}

#[test]
fn refuses_an_unknown_drop_a_file_as_target_and_a_folder_that_is_gone() {
    let setup = setup();
    let file = setup.drop_file("new.stl");
    let drops = DropState::with_drop("drop", vec![file.clone()]);
    let state = &setup.library.state;
    let unknown = ("library", "path:F", "other");
    assert!(preview_drop_domain(state, &drops, unknown, "run", &DISK).is_err());
    assert!(add_dropped_domain(state, &drops, unknown, false, "run", &DISK, &mut |_| {}).is_err());
    let paths = [file];
    assert!(setup.preview("path:F/a.stl", &paths).is_err());
    fs::remove_dir_all(setup.library.root.join("F")).unwrap();
    assert!(setup.add_with("path:F", &paths, &DISK).is_err());
}

#[test]
fn drop_shapes_are_pinned() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/drop.json")).unwrap();
    let item = |name: &str, kind: &str, new_name: Option<&str>, files, problem: Option<&str>| {
        DroppedItem {
            name: name.into(),
            kind: kind.into(),
            new_name: new_name.map(str::to_string),
            files,
            size_bytes: files as u64 * 20,
            problem: problem.map(str::to_string),
            from: None,
            note: None,
        }
    };
    let link = "It is a link or not a regular file";
    let ready = DropPreview::Ready {
        items: vec![
            item("dragon.stl", "file", Some("dragon 2.stl"), 1, None),
            item("Set", "folder", None, 3, None),
            item("link.stl", "file", None, 0, Some(link)),
        ],
        unpacked: None,
    };
    let unpacked = |name: &str, kind: &str, new_name, files| DroppedItem {
        from: Some("Dragon.zip".into()),
        ..item(name, kind, new_name, files, None)
    };
    let zips = DropPreview::Ready {
        items: vec![
            item("Dragon.zip", "file", None, 1, None),
            item("locked.zip", "file", None, 1, None),
        ],
        unpacked: Some(vec![
            unpacked("Dragon", "folder", Some("Dragon 2"), 12),
            DroppedItem {
                note: Some("it is protected with a password".into()),
                ..item("locked.zip", "file", None, 1, None)
            },
        ]),
    };
    let done = DropOutcome::Done {
        result: DropResult {
            added: vec![AddedItem {
                id: "path:F/dragon 2.stl".into(),
                name: "dragon 2.stl".into(),
                source: None,
            }],
            not_added: vec![NotAdded {
                name: "link.stl".into(),
                reason: link.into(),
            }],
        },
    };
    let value = |value: serde_json::Result<serde_json::Value>| value.unwrap();
    assert_eq!(value(serde_json::to_value(ready)), fixture["ready"]);
    assert_eq!(value(serde_json::to_value(zips)), fixture["zips"]);
    assert_eq!(value(serde_json::to_value(done)), fixture["done"]);
    for cancelled in [
        value(serde_json::to_value(DropPreview::Cancelled)),
        value(serde_json::to_value(DropOutcome::Cancelled)),
    ] {
        assert_eq!(cancelled, fixture["cancelled"]);
    }
}

#[test]
fn chosen_items_wait_like_dropped_ones_and_cancel_keeps_nothing() {
    let setup = setup();
    let state = &setup.library.state;
    let drops = DropState::default();
    let file = setup.drop_file("new.stl");
    let choose = |paths| choose_files_domain(state, &drops, "library", || Ok(paths)).unwrap();
    assert_eq!(choose(None), None);
    assert_eq!(choose(Some(vec![])), None);
    let first = choose(Some(vec![file.clone()])).unwrap();
    let second = choose(Some(vec![file])).unwrap();
    assert_ne!(first, second);
    for id in [&first, &second] {
        let chosen = ("library", "path:F", id.as_str());
        let outcome =
            add_dropped_domain(state, &drops, chosen, false, "run", &DISK, &mut |_| {}).unwrap();
        assert!(matches!(outcome, DropOutcome::Done { result } if result.added.len() == 1));
        assert_eq!(drops.paths(id), None);
    }
    assert!(setup.library.root.join("F/new 2.stl").is_file());

    let refused = choose_files_domain(state, &drops, "other", || panic!("opened a window"));
    assert!(refused.is_err());
    let broken = choose_files_domain(state, &drops, "library", || Err("no window".into()));
    assert_eq!(broken.unwrap_err().message, "no window");
}

#[test]
fn the_page_says_files_or_folders() {
    for (text, kind) in [
        ("\"files\"", ChosenKind::Files),
        ("\"folders\"", ChosenKind::Folders),
    ] {
        assert_eq!(serde_json::from_str::<ChosenKind>(text).unwrap(), kind);
    }
}

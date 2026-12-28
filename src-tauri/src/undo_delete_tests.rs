use super::*;
use crate::backend::asset_operations::TrashResult;
use crate::backend::undo_delete::{undo_delete_with, TakeBack, UndoDeleteResult};
use crate::trash_place::take_back;

impl Library {
    fn undo_with(
        &self,
        deleted: &TrashResult,
        back: &TakeBack,
        write: &Write,
    ) -> CommandResult<UndoDeleteResult> {
        let id = deleted.undo_id.as_deref().expect("an undo is offered");
        undo_delete_with(&self.state, "library", id, back, write)
    }

    fn undo(&self, deleted: &TrashResult) -> CommandResult<UndoDeleteResult> {
        self.undo_with(deleted, &take_back, &manifest::write_atomic)
    }

    fn refused(&self, deleted: &TrashResult, expected: &str) {
        let error = self.undo(deleted).unwrap_err();
        assert!(error.message.contains(expected), "{}", error.message);
    }

    fn in_trash(&self, name: &str) -> PathBuf {
        self.dir.path().join("trash").join(name)
    }
}

fn restored(paths: &[&str]) -> UndoDeleteResult {
    UndoDeleteResult {
        restored: paths.iter().map(|path| format!("path:{path}")).collect(),
        ..Default::default()
    }
}

#[test]
fn undo_delete_result_matches_the_fixture() {
    let golden: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/undo-delete-result.json")).unwrap();
    let result = UndoDeleteResult {
        restored: vec!["path:F/a.stl".into(), "path:G/b.stl".into()],
        not_restored: vec!["path:F/c.stl".into()],
        without_tags: vec!["path:G/b.stl".into()],
        error: Some(AppError {
            message: "This name is already used in the folder".into(),
            path: Some("F/c.stl".into()),
            details: None,
        }),
    };
    assert_eq!(serde_json::to_value(result).unwrap(), golden);
}

#[test]
fn undo_delete_brings_files_of_several_folders_back_with_their_entries() {
    let library = one();
    library.file("G/c.stl");
    library.file("G/plain.stl");
    library.sidecar("G", &[("c.stl", 3)]);
    library.scan();
    let all = ["F/a.stl", "G/c.stl", "G/plain.stl"];
    let deleted = library.delete_in_app(&all);
    assert_eq!(library.copies(), [1, 3]);
    let writes = Cell::new(0);
    let result = library.undo_with(&deleted, &take_back, &|path, expected, bytes| {
        writes.set(writes.get() + 1);
        manifest::write_atomic(path, expected, bytes)
    });
    assert_eq!(result.unwrap(), restored(&all));
    assert_eq!(writes.get(), 2, "once per sidecar");
    assert_eq!(
        fs::read(library.root.join("F/a.stl")).unwrap(),
        b"content of F/a.stl"
    );
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
    assert_eq!(library.entries("G"), keys(&[("c.stl", 3)]));
    let text = String::from_utf8(library.bytes("F").unwrap()).unwrap();
    assert!(text.contains("futureTop") && !text.contains(OLD));
    assert!(library.copies().is_empty(), "the saved copies are done");
    assert_eq!(library.settle(), None, "nothing to clean up");
    library.refused(&deleted, "can no longer be undone");
}

#[test]
fn undo_delete_brings_a_video_and_its_subtitles_back() {
    let library = Library::new();
    let all = ["F/film.mp4", "F/film.srt", "F/film.en.srt"];
    for path in all {
        library.file(path);
    }
    library.file("F/other.mp4");
    library.sidecar(
        "F",
        &[
            ("film.mp4", 1),
            ("film.srt", 2),
            ("film.en.srt", 3),
            ("other.mp4", 4),
        ],
    );
    library.scan();
    let before = library.entries("F");
    let writes = Cell::new(0);
    let count = |path: &Path, expected: Option<&[u8]>, bytes: &[u8]| {
        writes.set(writes.get() + 1);
        manifest::write_atomic(path, expected, bytes)
    };
    let deleted = asset_operations::delete_assets_with(
        &library.state,
        "library",
        &library.targets(&all),
        &[],
        |path: &Path| library.trash(path),
        &count,
        &save,
    )
    .unwrap();
    assert_eq!(writes.replace(0), 1, "one write for all three");
    assert_eq!(library.entries("F"), keys(&[("other.mp4", 4)]));
    let result = library.undo_with(&deleted, &take_back, &count);
    assert_eq!(result.unwrap(), restored(&all));
    assert_eq!(writes.get(), 1, "and one for the way back");
    assert_eq!(library.entries("F"), before);
    assert_eq!(library.settle(), None);
}

#[test]
fn undo_delete_brings_folders_back() {
    let library = Library::new();
    library.file("Legacy/a.stl");
    library.file("Own/a.stl");
    library.sidecar(".", &[("Legacy", 1), ("keep", 2)]);
    library.sidecar("Own", &[(".", 3), ("a.stl", 4)]);
    library.scan();
    let deleted = library.delete_in_app(&["Own", "Legacy"]);
    assert_eq!(library.entries("."), keys(&[("keep", 2)]));
    let result = library.undo(&deleted).unwrap();
    assert_eq!(result, restored(&["Own", "Legacy"]));
    assert_eq!(library.entries("."), keys(&[("Legacy", 1), ("keep", 2)]));
    assert_eq!(library.entries("Own"), keys(&[(".", 3), ("a.stl", 4)]));
    assert!(library.root.join("Legacy/a.stl").exists());
    assert_eq!(library.settle(), None);
}

type Trash = dyn Fn(&Library, &Path) -> Result<Option<PathBuf>, String>;

#[test]
fn undo_delete_is_offered_only_when_every_place_is_known() {
    let delete = |place: &Trash| {
        let library = one();
        let first = library.delete_in_app(&["F/a.stl"]);
        let targets = library.targets(&["F/keep.stl"]);
        let second = asset_operations::delete_assets_with(
            &library.state,
            "library",
            &targets,
            &[],
            |path: &Path| place(&library, path),
            &manifest::write_atomic,
            &save,
        )
        .unwrap();
        (library, first, second)
    };
    // Finder doesn't say the place, or it can't be looked at.
    let (library, first, second) = delete(&|library, path| library.trash(path).map(|_| None));
    assert_eq!(second.undo_id, None);
    library.refused(&first, "can no longer be undone");
    let (_, _, second) = delete(&|library, path| {
        library.trash(path)?;
        Ok(Some(library.in_trash("elsewhere.stl")))
    });
    assert_eq!(second.undo_id, None);
    // Reported as failed, but gone.
    let (library, first, second) = delete(&|library, path| {
        library.trash(path)?;
        Err("odd".into())
    });
    assert!(second.maybe_moved && second.undo_id.is_none());
    // That Delete completed nothing, so the one before is still there.
    assert_eq!(library.undo(&first).unwrap(), restored(&["F/a.stl"]));
    // One that moved nothing changes nothing.
    let (library, first, second) = delete(&|_, _| Err("no".into()));
    assert_eq!(second.undo_id, None);
    assert_eq!(library.undo(&first).unwrap(), restored(&["F/a.stl"]));
}

#[test]
fn undo_delete_covers_what_a_stopped_delete_moved() {
    let library = one();
    let targets = library.targets(&["F/a.stl", "F/keep.stl"]);
    let deleted = asset_operations::delete_assets_with(
        &library.state,
        "library",
        &targets,
        &[],
        |path: &Path| match path.ends_with("keep.stl") {
            true => Err("no".into()),
            false => library.trash(path),
        },
        &manifest::write_atomic,
        &save,
    )
    .unwrap();
    assert!(deleted.error.is_some());
    assert_eq!(library.undo(&deleted).unwrap(), restored(&["F/a.stl"]));
}

#[test]
fn undo_delete_is_refused_before_anything_changes() {
    type Change = fn(&Library);
    let cases: [(&str, Change); 9] = [
        ("no longer in Trash / Recycle Bin", |library| {
            fs::remove_file(library.in_trash("keep.stl")).unwrap();
        }),
        ("changed in Trash / Recycle Bin", |library| {
            fs::write(library.in_trash("keep.stl"), b"another file").unwrap();
        }),
        ("changed in Trash / Recycle Bin", |library| {
            fs::remove_file(library.in_trash("keep.stl")).unwrap();
            fs::create_dir(library.in_trash("keep.stl")).unwrap();
        }),
        ("already used in the folder", |library| {
            fs::write(library.root.join("F/keep.stl"), b"new").unwrap();
        }),
        ("already used in the folder", |library| {
            fs::write(library.root.join("F/KEEP.stl"), b"new").unwrap();
        }),
        ("tags of a missing item", |library| {
            library.sidecar("F", &[("keep.stl", 9)]);
        }),
        ("metadata can't be read", |library| {
            fs::write(library.sidecar_path("F"), b"{ broken").unwrap();
        }),
        ("“F” is no longer in the library", |library| {
            fs::rename(library.root.join("F"), library.root.join("H")).unwrap();
        }),
        ("Unknown library", |library| {
            library
                .state
                .mutate(|inner| {
                    inner.libraries.clear();
                    Ok(())
                })
                .unwrap();
        }),
    ];
    for (expected, change) in cases {
        let library = one();
        let deleted = library.delete_in_app(&["F/a.stl", "F/keep.stl"]);
        change(&library);
        let before = library.bytes("F");
        library.refused(&deleted, expected);
        assert!(library.in_trash("a.stl").exists(), "{expected}");
        assert!(!library.root.join("F/a.stl").exists(), "{expected}");
        assert_eq!(library.bytes("F"), before, "{expected}");
    }
    // A refusal isn't the end: the user can make room and try again.
    let library = one();
    let deleted = library.delete_in_app(&["F/a.stl"]);
    library.file("F/a.stl");
    library.refused(&deleted, "already used");
    library.delete("F/a.stl");
    library.undo(&deleted).unwrap();
}

#[cfg(unix)]
#[test]
fn undo_delete_never_follows_a_link() {
    let library = one();
    let deleted = library.delete_in_app(&["F/a.stl"]);
    let real = library.in_trash("real.stl");
    fs::rename(library.in_trash("a.stl"), &real).unwrap();
    std::os::unix::fs::symlink(&real, library.in_trash("a.stl")).unwrap();
    library.refused(&deleted, "changed in Trash");

    let library = one();
    let deleted = library.delete_in_app(&["F/a.stl"]);
    let outside = library.dir.path().join("outside");
    fs::rename(library.root.join("F"), &outside).unwrap();
    std::os::unix::fs::symlink(&outside, library.root.join("F")).unwrap();
    library.refused(&deleted, "“F” is no longer in the library");
    assert!(!outside.join("a.stl").exists());
}

#[test]
fn undo_delete_stopped_halfway_can_go_on() {
    let library = one();
    let deleted = library.delete_in_app(&["F/a.stl", "F/keep.stl"]);
    // Someone takes the name between the check and the rename.
    let result = library
        .undo_with(
            &deleted,
            &|from, to| {
                if to.ends_with("keep.stl") {
                    fs::write(to, b"new").unwrap();
                }
                take_back(from, to)
            },
            &manifest::write_atomic,
        )
        .unwrap();
    assert_eq!(result.restored, ["path:F/a.stl"]);
    assert_eq!(result.not_restored, ["path:F/keep.stl"]);
    assert!(result.error.unwrap().message.contains("already used"));
    assert_eq!(fs::read(library.root.join("F/keep.stl")).unwrap(), b"new");
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1)]));
    assert_eq!(library.copies(), [2]);
    library.delete("F/keep.stl");
    assert_eq!(library.undo(&deleted).unwrap(), restored(&["F/keep.stl"]));
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn undo_delete_without_a_sidecar_write_leaves_the_tags_to_cleanup() {
    let library = one();
    let deleted = library.delete_in_app(&["F/a.stl"]);
    let result = library
        .undo_with(&deleted, &take_back, &|_, _, _| Err("read-only".into()))
        .unwrap();
    assert_eq!(result.restored, ["path:F/a.stl"]);
    assert_eq!(result.without_tags, ["path:F/a.stl"]);
    assert!(result.error.is_some());
    assert_eq!(library.copies(), [1]);
    library.settle();
    library.run();
    assert_eq!(library.entries("F"), keys(&[("a.stl", 1), ("keep.stl", 2)]));
}

#[test]
fn undo_delete_keeps_an_entry_that_is_there_or_used_elsewhere() {
    // Delete could not remove the entry.
    let library = one();
    let deleted = library.delete_with(&["F/a.stl"], &|_, _, _| Err("read-only".into()), &save);
    let before = library.bytes("F");
    assert_eq!(library.undo(&deleted).unwrap(), restored(&["F/a.stl"]));
    assert_eq!(library.bytes("F"), before);

    // The same UUID came back somewhere else and the list knows it.
    let library = one();
    let deleted = library.delete_in_app(&["F/a.stl"]);
    library.file("G/a.stl");
    library.sidecar("G", &[("a.stl", 1)]);
    library.targets(&[]);
    let result = library.undo(&deleted).unwrap();
    assert_eq!(result.restored, ["path:F/a.stl"]);
    assert_eq!(result.without_tags, ["path:F/a.stl"]);
    assert_eq!(result.error, None);
    assert_eq!(library.entries("F"), keys(&[("keep.stl", 2)]));
}

#[test]
fn undo_delete_makes_an_overlapping_refresh_stale() {
    let library = one();
    let deleted = library.delete_in_app(&["F/a.stl"]);
    let generation = || {
        let inner = library.state.inner.lock().unwrap();
        inner.rename.current_generation()
    };
    let before = generation();
    library.undo(&deleted).unwrap();
    assert_ne!(generation(), before);
}

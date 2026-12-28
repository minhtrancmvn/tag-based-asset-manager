use super::*;
use crate::backend::duplicates::{
    find_duplicates_domain, DuplicateGroup, DuplicateProgress, Duplicates, DuplicatesOutcome, Left,
    Stage, BEGINNING, STEP,
};

const NEVER: &dyn Fn(&fs::Metadata) -> bool = &|_| false;

impl Library {
    fn with(files: &[(&str, &[u8])]) -> Self {
        let library = Self::new();
        for (path, bytes) in files {
            library.write(path, bytes);
        }
        library.look();
        library
    }

    fn write(&self, path: &str, bytes: &[u8]) {
        let path = self.root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    /// Scans, so that the rows are known.
    fn look(&self) {
        let (result, _) =
            scan_tree_observed(&self.root, "library", "scan", |_| {}, || false).unwrap();
        record_edit_snapshot(&mut self.state.inner.lock().unwrap(), &self.root, &result);
    }

    fn search(
        &self,
        folder: &str,
        downloads: &dyn Fn(&fs::Metadata) -> bool,
    ) -> CommandResult<DuplicatesOutcome> {
        find_duplicates_domain(
            &self.state,
            "library",
            folder,
            None,
            "search",
            downloads,
            &mut |_| {},
        )
    }

    fn found(&self, folder: &str, downloads: &dyn Fn(&fs::Metadata) -> bool) -> Duplicates {
        let outcome = self.search(folder, downloads).unwrap();
        // Nothing stays registered.
        assert!(self
            .state
            .inner
            .lock()
            .unwrap()
            .scan_cancellations
            .is_empty());
        match outcome {
            DuplicatesOutcome::Found { result } => result,
            DuplicatesOutcome::Cancelled => panic!("stopped"),
        }
    }
}

/// Searches the copies of one file. `at` runs at every check of a file, with the number of the check.
fn copies(library: &Library, path: &str, at: &dyn Fn(usize)) -> (Duplicates, usize) {
    let checks = Cell::new(0);
    let id = format!("path:{path}");
    let outcome = find_duplicates_domain(
        &library.state,
        "library",
        "path:.",
        Some(&id),
        "search",
        &|metadata| {
            checks.set(checks.get() + 1);
            at(checks.get());
            metadata.permissions().readonly()
        },
        &mut |_| {},
    );
    match outcome.unwrap() {
        DuplicatesOutcome::Found { result } => (result, checks.get()),
        DuplicatesOutcome::Cancelled => panic!("stopped"),
    }
}

fn paths_of(found: &Duplicates) -> Vec<Vec<&str>> {
    found
        .groups
        .iter()
        .map(|group| {
            let paths = group.asset_ids.iter();
            paths.map(|id| id.strip_prefix("path:").unwrap()).collect()
        })
        .collect()
}

fn big(last: u8) -> Vec<u8> {
    let mut bytes = vec![7; 2 * STEP + 10];
    *bytes.last_mut().unwrap() = last;
    bytes
}

#[test]
fn duplicates_result_matches_the_fixture() {
    let golden: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/duplicates-result.json")).unwrap();
    let group = |size_bytes, ids: &[&str]| DuplicateGroup {
        size_bytes,
        asset_ids: ids.iter().map(|id| format!("path:{id}")).collect(),
    };
    let result = Duplicates {
        groups: vec![
            group(2048, &["A/dragon.stl", "B/dragon copy.stl", "Old/wyrm.stl"]),
            group(512, &["A/gear.stl", "gear.stl"]),
        ],
        groups_left_out: 0,
        online_only: 3,
        changed: 1,
        unreadable: 2,
        chosen_left_out: None,
    };
    let found = serde_json::to_value(DuplicatesOutcome::Found { result }).unwrap();
    assert_eq!(found, golden);
    assert_eq!(
        serde_json::to_value(DuplicatesOutcome::Cancelled).unwrap(),
        serde_json::json!({ "status": "cancelled" })
    );
}

#[test]
fn duplicates_are_found_by_contents_whatever_their_names() {
    let library = Library::with(&[
        ("A/dragon.stl", b"same model"),
        ("B/C/wyrm.obj", b"same model"),
        ("top.stl", b"same model"),
        ("A/other.stl", b"same modem"),
        ("A/longer.stl", b"another model"),
        ("empty one.stl", b""),
        ("empty two.stl", b""),
    ]);
    let found = library.found("path:.", NEVER);
    assert_eq!(
        paths_of(&found),
        [["A/dragon.stl", "B/C/wyrm.obj", "top.stl"]]
    );
    assert_eq!(found.groups[0].size_bytes, 10);
    assert_eq!([found.online_only, found.changed, found.unreadable], [0; 3]);
}

#[test]
fn duplicates_differ_wherever_the_difference_is() {
    let mut first = big(1);
    first[0] = 9;
    let mut after_the_beginning = big(1);
    after_the_beginning[BEGINNING as usize] = 9;
    let library = Library::with(&[
        ("a.bin", &big(1)),
        ("b.bin", &big(1)),
        ("last byte.bin", &big(2)),
        ("last byte too.bin", &big(2)),
        ("first byte.bin", &first),
        ("after the beginning.bin", &after_the_beginning),
    ]);
    let found = library.found("path:.", NEVER);
    // Two pairs and two single files of one size.
    assert_eq!(
        paths_of(&found),
        [["a.bin", "b.bin"], ["last byte too.bin", "last byte.bin"]]
    );
}

#[test]
fn duplicates_that_waste_most_come_first() {
    let library = Library::with(&[
        ("pair 1.bin", &[1; 30]),
        ("pair 2.bin", &[1; 30]),
        ("three 1.bin", &[2; 20]),
        ("three 2.bin", &[2; 20]),
        ("three 3.bin", &[2; 20]),
    ]);
    let found = library.found("path:.", NEVER);
    let sizes: Vec<u64> = found.groups.iter().map(|group| group.size_bytes).collect();
    assert_eq!(sizes, [20, 30]);
}

#[test]
fn duplicates_stay_inside_the_chosen_folder() {
    let library = Library::with(&[
        ("A/one.stl", b"same"),
        ("A/B/two.stl", b"same"),
        ("AB/three.stl", b"same"),
        ("four.stl", b"same"),
    ]);
    let found = library.found("path:A", NEVER);
    assert_eq!(paths_of(&found), [["A/B/two.stl", "A/one.stl"]]);
    assert!(library.search("path:gone", NEVER).is_err());
    assert!(library.search("path:four.stl", NEVER).is_err());
}

#[test]
fn duplicates_never_open_a_file_that_is_only_in_the_cloud() {
    let library = Library::with(&[
        ("here.stl", b"same"),
        ("here too.stl", b"same"),
        ("cloud.stl", b"same"),
    ]);
    // Read-only stands for the flag of the system. On macOS the file can't be opened either, so an attempt would
    // count it as unreadable.
    let cloud = library.root.join("cloud.stl");
    let before = fs::metadata(&cloud).unwrap().permissions();
    let mut closed = before.clone();
    #[cfg(unix)]
    std::os::unix::fs::PermissionsExt::set_mode(&mut closed, 0o000);
    closed.set_readonly(true);
    fs::set_permissions(&cloud, closed).unwrap();
    let found = library.found("path:.", &|metadata| metadata.permissions().readonly());
    fs::set_permissions(&cloud, before).unwrap();
    assert_eq!(paths_of(&found), [["here too.stl", "here.stl"]]);
    assert_eq!(
        [found.online_only, found.changed, found.unreadable],
        [1, 0, 0]
    );
}

#[test]
fn duplicates_leave_out_a_file_that_changed_since_the_scan() {
    let library = Library::with(&[
        ("a", b"same"),
        ("b", b"same"),
        ("c", b"same"),
        ("d", b"same"),
    ]);
    library.write("b", b"grown now");
    library.delete("c");
    let found = library.found("path:.", NEVER);
    assert_eq!(paths_of(&found), [["a", "d"]]);
    assert_eq!(found.changed, 2);
}

/// Each check of a file asks whether reading it downloads something, which lets a test act between two steps.
#[test]
fn duplicates_leave_out_a_file_that_changes_while_it_is_compared() {
    // Which file changes, and which ones are still a group.
    for (victim, expected) in [("a", ["b", "c"]), ("b", ["a", "c"]), ("c", ["a", "b"])] {
        let library = Library::with(&[("a", &big(1)), ("b", &big(1)), ("c", &big(1))]);
        let checks = Cell::new(0);
        let act = |_: &fs::Metadata| {
            checks.set(checks.get() + 1);
            // The beginnings of three files take six checks; then `a` and `b` are opened.
            if checks.get() == 8 {
                library.write(victim, b"something else");
            }
            false
        };
        let found = library.found("path:.", &act);
        assert_eq!(paths_of(&found), [expected], "{victim}");
        assert_eq!(found.changed, 1, "{victim}");
    }
}

#[test]
fn duplicates_search_can_be_stopped() {
    let library = Library::with(&[("a", &big(1)), ("b", &big(1))]);
    let checks = Cell::new(0);
    let stop = |_: &fs::Metadata| {
        checks.set(checks.get() + 1);
        if checks.get() == 6 {
            assert!(cancel_scan_domain(&library.state, "library", "search").unwrap());
        }
        false
    };
    assert_eq!(
        library.search("path:.", &stop).unwrap(),
        DuplicatesOutcome::Cancelled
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
fn duplicates_report_how_much_is_read() {
    let size = 6 * STEP;
    let library = Library::with(&[
        ("a", &vec![1; size]),
        ("b", &vec![1; size]),
        ("c", &vec![1; size]),
    ]);
    let mut seen: Vec<DuplicateProgress> = Vec::new();
    find_duplicates_domain(
        &library.state,
        "library",
        "path:.",
        None,
        "search",
        NEVER,
        &mut |progress| seen.push(progress),
    )
    .unwrap();
    assert_eq!(seen[0].stage, Stage::Beginnings);
    assert_eq!(seen[0].total_bytes, 3 * BEGINNING);
    let contents: Vec<_> = seen
        .iter()
        .filter(|progress| progress.stage == Stage::Contents)
        .collect();
    assert!(contents.len() > 2);
    assert!(contents
        .windows(2)
        .all(|pair| pair[0].done_bytes < pair[1].done_bytes));
    assert!(contents.iter().all(|progress| {
        progress.total_bytes == 4 * size as u64 && progress.done_bytes <= progress.total_bytes
    }));
    assert_eq!(contents.last().unwrap().done_bytes, 4 * size as u64);
}

#[test]
fn duplicates_count_two_names_of_one_file_once() {
    let library = Library::with(&[("a.stl", b"same")]);
    fs::hard_link(library.root.join("a.stl"), library.root.join("b.stl")).unwrap();
    library.look();
    assert!(library.found("path:.", NEVER).groups.is_empty());
    library.write("c.stl", b"same");
    library.look();
    let found = library.found("path:.", NEVER);
    assert_eq!(paths_of(&found), [["a.stl", "c.stl"]]);
}

#[test]
fn duplicates_change_nothing_in_the_library() {
    let library = Library::with(&[("F/a", b"same"), ("F/b", b"same")]);
    library.sidecar("F", &[("a", 1)]);
    library.look();
    let before = library.bytes("F");
    library.found("path:.", NEVER);
    assert_eq!(library.bytes("F"), before);
    assert_eq!(fs::read_dir(library.root.join("F")).unwrap().count(), 3);
}

fn delete_keeping(
    library: &Library,
    delete: &[&str],
    keep: &[&str],
) -> CommandResult<asset_operations::TrashResult> {
    let keep: Vec<String> = keep.iter().map(|path| format!("path:{path}")).collect();
    asset_operations::delete_assets_with(
        &library.state,
        "library",
        &library.targets(delete),
        &keep,
        |path: &Path| library.trash(path),
        &manifest::write_atomic,
        &save,
    )
}

#[test]
fn deleting_copies_needs_the_staying_ones() {
    let files: &[(&str, &[u8])] = &[("a", b"same"), ("b", b"same"), ("c", b"same")];
    for spoil in ["gone", "changed"] {
        let library = Library::with(files);
        let targets = library.targets(&["a", "b"]);
        assert_eq!(targets.len(), 2);
        match spoil {
            "gone" => library.delete("c"),
            _ => library.write("c", b"other contents"),
        }
        let keep = ["path:c".to_string()];
        let moved = Cell::new(0);
        let error = asset_operations::delete_assets_with(
            &library.state,
            "library",
            &targets,
            &keep,
            |_: &Path| {
                moved.set(moved.get() + 1);
                Ok(None)
            },
            &manifest::write_atomic,
            &save,
        )
        .unwrap_err();
        assert!(error.message.contains("rescan before deleting"), "{spoil}");
        assert_eq!(moved.get(), 0);
    }
}

#[test]
fn deleting_copies_works_when_one_stays() {
    let library = Library::with(&[("a", b"same"), ("b", b"same"), ("c", b"same")]);
    let result = delete_keeping(&library, &["a", "b"], &["c"]).unwrap();
    assert_eq!(result.completed_ids, ["path:a", "path:b"]);
    assert!(result.undo_id.is_some());
    assert!(library.root.join("c").exists());
    assert!(delete_keeping(&library, &["c"], &["c"]).is_err());
}

#[test]
fn copies_of_one_file_come_after_it_and_leave_other_groups_out() {
    let library = Library::with(&[
        ("a.stl", b"same"),
        ("m.stl", b"same"),
        ("Z/z.stl", b"same"),
        ("other 1.stl", b"sane"),
        ("other 2.stl", b"sane"),
        ("longer 1.stl", b"longer"),
        ("longer 2.stl", b"longer"),
    ]);
    let (found, _) = copies(&library, "m.stl", &|_| {});
    assert_eq!(paths_of(&found), [["m.stl", "Z/z.stl", "a.stl"]]);
    assert_eq!(found.chosen_left_out, None);

    let library = Library::with(&[
        ("a", &big(2)),
        ("b", &big(2)),
        ("m", &big(1)),
        ("z", &big(1)),
    ]);
    let (found, _) = copies(&library, "m", &|_| {});
    assert_eq!(paths_of(&found), [["m", "z"]]);
    library.write("z", &big(3));
    library.look();
    let (found, _) = copies(&library, "m", &|_| {});
    assert!(found.groups.is_empty());
    assert_eq!(found.chosen_left_out, None);
}

#[test]
fn copies_of_a_file_with_a_size_of_its_own_read_nothing() {
    let library = Library::with(&[("a", b"one"), ("b", b"other"), ("c", b"other")]);
    let (found, checks) = copies(&library, "a", &|_| {});
    assert_eq!((found, checks), (Duplicates::default(), 0));
}

#[test]
fn copies_say_why_the_chosen_file_was_not_compared() {
    let library = Library::with(&[("a", b"same"), ("b", b"same")]);
    library.write("b", b"grown now");
    let (found, _) = copies(&library, "b", &|_| {});
    assert_eq!(found.chosen_left_out, Some(Left::Changed));
    assert!(found.groups.is_empty());
    assert_eq!(found.changed, 0);
    library.delete("b");
    let (found, _) = copies(&library, "b", &|_| {});
    assert_eq!(found.chosen_left_out, Some(Left::Changed));

    let library = Library::with(&[("a", b"same"), ("b", b"same")]);
    let path = library.root.join("b");
    let before = fs::metadata(&path).unwrap().permissions();
    let mut closed = before.clone();
    closed.set_readonly(true);
    fs::set_permissions(&path, closed).unwrap();
    let (chosen, _) = copies(&library, "b", &|_| {});
    let (other, _) = copies(&library, "a", &|_| {});
    fs::set_permissions(&path, before).unwrap();
    assert_eq!(chosen.chosen_left_out, Some(Left::OnlineOnly));
    assert_eq!((other.chosen_left_out, other.online_only), (None, 1));

    let names = [Left::OnlineOnly, Left::Changed, Left::Unreadable];
    assert_eq!(
        serde_json::to_value(names).unwrap(),
        serde_json::json!(["onlineOnly", "changed", "unreadable"])
    );
}

#[test]
fn copies_notice_a_file_that_changes_while_it_is_compared() {
    // `b` is chosen, so it is compared with `a` first.
    for (victim, expected) in [
        ("b", None),
        ("a", Some(["b", "c"])),
        ("c", Some(["b", "a"])),
    ] {
        let library = Library::with(&[("a", &big(1)), ("b", &big(1)), ("c", &big(1))]);
        let (found, _) = copies(&library, "b", &|check| {
            if check == 8 {
                library.write(victim, b"something else");
            }
        });
        assert_eq!(
            paths_of(&found).first(),
            expected.map(|e| e.to_vec()).as_ref(),
            "{victim}"
        );
        let left = (victim == "b").then_some(Left::Changed);
        assert_eq!(found.chosen_left_out, left, "{victim}");
        assert_eq!(found.changed, usize::from(victim != "b"), "{victim}");
    }
}

#[test]
fn copies_show_the_chosen_name_of_a_file_with_two_names() {
    let library = Library::with(&[("a.stl", b"same"), ("c.stl", b"same")]);
    fs::hard_link(library.root.join("a.stl"), library.root.join("b.stl")).unwrap();
    library.look();
    let (found, _) = copies(&library, "b.stl", &|_| {});
    assert_eq!(paths_of(&found), [["b.stl", "c.stl"]]);
    library.delete("c.stl");
    library.look();
    assert!(copies(&library, "b.stl", &|_| {}).0.groups.is_empty());
}

#[test]
fn copies_need_a_file_that_can_be_compared() {
    let library = Library::with(&[("F/a", b"same"), ("b", b"same"), ("empty", b"")]);
    for id in ["path:F", "path:gone", "path:empty", "path:../b"] {
        let outcome = find_duplicates_domain(
            &library.state,
            "library",
            "path:.",
            Some(id),
            "search",
            NEVER,
            &mut |_| {},
        );
        assert!(outcome.is_err(), "{id}");
    }
}

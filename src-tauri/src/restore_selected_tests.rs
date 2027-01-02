//! Restoring only chosen items from a backup. Uses the libraries of `backup_import_tests`.
use super::*;

impl Library {
    fn choose_outcome(
        &self,
        imports: &ImportState,
        path: &Path,
        chosen: &[&str],
    ) -> CommandResult<Option<ImportPreviewOutcome>> {
        let ids: Vec<String> = chosen.iter().map(|path| format!("path:{path}")).collect();
        preview_backup_import_domain(
            &self.state,
            imports,
            "library",
            "restore",
            Some(&ids),
            || Ok(Some(path.to_path_buf())),
            |_| {},
        )
    }

    fn choose(&self, imports: &ImportState, path: &Path, chosen: &[&str]) -> ImportPreview {
        match self.choose_outcome(imports, path, chosen).unwrap().unwrap() {
            ImportPreviewOutcome::Ready { preview } => *preview,
            other => panic!("{other:?}"),
        }
    }

    /// Restores with Replace and returns the written paths, with what is needed to undo it.
    fn restore(&self, path: &Path, chosen: &[&str]) -> (Vec<String>, ImportState, Option<String>) {
        let imports = ImportState::default();
        let preview = self.choose(&imports, path, chosen);
        let result = self.apply(&imports, &preview.replace.preview_id).unwrap();
        assert_eq!(result.error, None);
        let written = result.written.into_iter().map(|item| item.path).collect();
        (written, imports, result.undo_id)
    }
}

const ITEMS: [&str; 7] = [
    ".",
    "a.stl",
    "b.stl",
    "sub",
    "sub/c.stl",
    "sub/deep",
    "sub/deep/d.stl",
];

/// A filled library in which every item got the tag "wrong" after the backup.
fn spoiled() -> (Library, PathBuf, Vec<BTreeMap<String, manifest::Entry>>) {
    let library = filled();
    let backup = library.export();
    let good = library.all_items();
    for path in ITEMS {
        library.tag(path, "wrong");
    }
    (library, backup, good)
}

#[test]
fn restore_selected_changes_one_file_and_no_other_entry_beside_it() {
    let (library, backup, good) = spoiled();
    let before = library.all_items();
    let assets = library.assets();
    let (written, imports, undo_id) = library.restore(&backup, &["a.stl"]);
    assert_eq!(written, ["a.stl"]);
    let now = library.all_items();
    assert_eq!(now[0]["a.stl"], good[0]["a.stl"]);
    let mut expected = before.clone();
    expected[0].insert("a.stl".into(), good[0]["a.stl"].clone());
    assert_eq!(now, expected);
    assert_eq!(library.assets(), assets);

    library.undo(&imports, &undo_id.unwrap()).unwrap();
    assert_eq!(library.all_items(), before);
}

#[test]
fn restore_selected_folder_takes_its_own_tags_and_everything_in_it() {
    let (library, backup, good) = spoiled();
    let before = library.all_items();
    // The tags of "sub" are held by its parent.
    let (mut written, ..) = library.restore(&backup, &["sub"]);
    written.sort();
    assert_eq!(written, ["sub", "sub/c.stl", "sub/deep", "sub/deep/d.stl"]);
    let now = library.all_items();
    assert_eq!(now[1..], good[1..]);
    assert_eq!(now[0]["sub"], good[0]["sub"]);
    for untouched in [".", "a.stl", "b.stl"] {
        assert_eq!(now[0][untouched], before[0][untouched]);
    }
}

#[test]
fn restore_selected_of_a_mix_and_of_an_item_in_a_chosen_folder_writes_each_once() {
    let (library, backup, _) = spoiled();
    let (mut written, ..) = library.restore(&backup, &["sub/deep", "b.stl", "sub/deep/d.stl"]);
    written.sort();
    assert_eq!(written, ["b.stl", "sub/deep", "sub/deep/d.stl"]);
}

#[test]
fn restore_selected_does_not_take_a_folder_with_a_longer_name() {
    let library = library(&["A/x.stl", "A2/x.stl"]);
    library.write("A", &[("x.stl", entry(1, &["one"], None))]);
    library.write("A2", &[("x.stl", entry(2, &["two"], None))]);
    let backup = library.export();
    library.tag("A/x.stl", "wrong");
    library.tag("A2/x.stl", "wrong");
    assert_eq!(library.restore(&backup, &["A"]).0, ["A/x.stl"]);
    assert_eq!(library.items("A2")["x.stl"].tags, ["two", "wrong"]);
}

#[test]
fn restore_selected_goes_by_where_an_item_is_now() {
    let library = library(&["in/x.stl", "out/y.stl"]);
    library.write("in", &[("x.stl", entry(1, &["x"], None))]);
    library.write("out", &[("y.stl", entry(2, &["y"], None))]);
    let backup = library.export();
    // Both files change folders, with their entries.
    fs::rename(
        library.root.join("in/x.stl"),
        library.root.join("out/x.stl"),
    )
    .unwrap();
    fs::rename(
        library.root.join("out/y.stl"),
        library.root.join("in/y.stl"),
    )
    .unwrap();
    library.write("out", &[("x.stl", entry(1, &["wrong"], None))]);
    library.write("in", &[("y.stl", entry(2, &["wrong"], None))]);
    assert_eq!(library.restore(&backup, &["in"]).0, ["in/y.stl"]);
    assert_eq!(library.items("in")["y.stl"].tags, ["y"]);
    assert_eq!(library.items("out")["x.stl"].tags, ["wrong"]);
}

#[test]
fn restore_selected_never_gives_a_chosen_item_the_entry_of_another_one() {
    let library = library(&["a.stl"]);
    library.write(".", &[("a.stl", entry(1, &["first"], None))]);
    let backup = library.export();
    // The file moved away and a new one took its name.
    fs::rename(library.root.join("a.stl"), library.root.join("old.stl")).unwrap();
    fs::write(library.root.join("a.stl"), "new").unwrap();
    library.write(".", &[("old.stl", entry(1, &["wrong"], None))]);
    let preview = library.choose(&ImportState::default(), &backup, &["a.stl"]);
    assert_eq!(preview.new_items, []);
    assert_eq!(preview.replace.changed, []);
    assert_eq!(preview.not_in_backup, ["a.stl"]);
}

#[test]
fn restore_selected_names_what_the_backup_does_not_have() {
    let library = filled();
    let backup = library.export();
    fs::create_dir(library.root.join("empty")).unwrap();
    fs::write(library.root.join("empty/new.stl"), "new").unwrap();
    fs::write(library.root.join("new.stl"), "new").unwrap();
    library.write("empty", &[("new.stl", entry(50, &["mine"], None))]);
    let chosen = ["new.stl", "empty", "a.stl", "sub"];
    let preview = library.choose(&ImportState::default(), &backup, &chosen);
    assert_eq!(preview.not_in_backup, ["empty", "new.stl"]);
    assert_eq!(preview.replace.changed, []);
    assert_eq!(preview.replace.up_to_date, 5);
    library.restore(&backup, &["empty"]);
    assert_eq!(library.items("empty")["new.stl"].tags, ["mine"]);
}

#[test]
fn restore_selected_lists_only_skipped_entries_of_the_choice() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.root.join("b.stl")).unwrap();
    fs::remove_file(library.root.join("sub/c.stl")).unwrap();
    let skipped = |chosen: &[&str]| {
        let preview = library.choose(&ImportState::default(), &backup, chosen);
        let paths = preview.skipped.into_iter().map(|entry| entry.path);
        (paths.collect::<Vec<_>>(), preview.not_in_backup)
    };
    assert_eq!(skipped(&["sub"]), (vec!["sub/c.stl".into()], vec![]));
    assert_eq!(skipped(&["a.stl"]), (vec![], vec![]));
    // A missing row is skipped with a reason, not called unknown to the backup.
    assert_eq!(skipped(&["b.stl"]), (vec!["b.stl".into()], vec![]));
}

#[test]
fn restore_selected_says_when_the_backup_could_not_read_the_item_s_metadata() {
    let library = filled();
    let mut json = backup_json(json!([]));
    json["manifests"] = json!([
        {"path": "sub/.asset-tags.json", "state": "blocked", "metadata": null, "rawBytes": null, "error": "broken"},
    ]);
    let backup = library.file(&json.to_string());
    for (chosen, listed) in [
        ("sub/c.stl", 1),
        ("sub", 1),
        ("a.stl", 0),
        ("sub/deep", 1),
        ("sub/deep/d.stl", 0),
    ] {
        let preview = library.choose(&ImportState::default(), &backup, &[chosen]);
        assert_eq!(preview.skipped.len(), listed, "{chosen}");
        assert_eq!(preview.not_in_backup.len(), 1 - listed, "{chosen}");
    }
}

#[test]
fn restore_selected_leaves_settings_and_the_fields_of_a_lost_sidecar_out() {
    let library = filled();
    let filters = json!({"query": "red", "view": "all", "matchMode": "all", "kind": "all"});
    upsert_saved_search_domain(
        &library.state,
        "library",
        "Red",
        serde_json::from_value(filters).unwrap(),
        None,
    )
    .unwrap();
    let backup = library.export();
    let mut with_looks: serde_json::Value =
        serde_json::from_slice(&fs::read(&backup).unwrap()).unwrap();
    with_looks["tagColors"] = json!({"red": "red"});
    with_looks["favoriteFolders"] = json!(["sub"]);
    fs::write(&backup, with_looks.to_string()).unwrap();
    library
        .state
        .mutate(|inner| {
            inner.saved_searches.clear();
            Ok(())
        })
        .unwrap();
    fs::remove_file(library.sidecar("sub")).unwrap();
    let preview = library.choose(&ImportState::default(), &backup, &["sub/c.stl"]);
    assert_eq!(preview.settings.new_searches, []);
    assert_eq!(preview.looks, Default::default());
    library.restore(&backup, &["sub/c.stl"]);
    assert_eq!(library.state.current_state().unwrap().saved_searches, []);
    let manifest::ReadManifest::Valid { manifest, .. } = manifest::read(&library.root.join("sub"))
    else {
        panic!()
    };
    assert_eq!(manifest.items["c.stl"].tags, ["green"]);
    assert_eq!(manifest.extra, BTreeMap::new());
}

#[test]
fn restore_selected_stops_when_a_chosen_row_is_gone() {
    let (library, backup, _) = spoiled();
    let imports = ImportState::default();
    let outcome = library.choose_outcome(&imports, &backup, &["a.stl", "gone.stl"]);
    assert_eq!(outcome.unwrap(), Some(ImportPreviewOutcome::Discarded));
}

#[test]
fn restore_selected_refuses_no_choice_and_the_library_folder() {
    let (library, backup, _) = spoiled();
    for chosen in [&[][..], &["."]] {
        let refused = library.choose_outcome(&ImportState::default(), &backup, chosen);
        assert!(refused.unwrap_err().message.contains("Choose the files"));
    }
}

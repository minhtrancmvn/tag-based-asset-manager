use super::*;
use tempfile::tempdir;

fn fixture() -> (tempfile::TempDir, PathBuf, BackendState) {
    let dir = tempdir().unwrap();
    let root = dir.path().join("library");
    fs::create_dir(&root).unwrap();
    let root = fs::canonicalize(root).unwrap();
    let state = BackendState::load(dir.path().join("settings.json")).unwrap();
    state
        .mutate(|inner| {
            inner.libraries.push(LibrarySummary {
                id: "library".into(),
                name: "Library".into(),
                root_path: root.to_str().unwrap().into(),
                asset_count: 0,
                last_scan_at: None,
            });
            inner.active_library_id = Some("library".into());
            Ok(())
        })
        .unwrap();
    (dir, root, state)
}

fn scan(root: &Path, state: &BackendState) -> ScanResult {
    let result = scan_tree(root, "library", "scan", |_| {}).unwrap();
    record_edit_snapshot(&mut state.inner.lock().unwrap(), root, &result);
    result
}

fn targets(result: &ScanResult, paths: &[&str]) -> Vec<BulkTagTarget> {
    paths
        .iter()
        .map(|path| {
            let asset = result
                .assets
                .iter()
                .find(|asset| asset.relative_path == *path)
                .unwrap();
            BulkTagTarget {
                asset_id: asset.id.clone(),
                expected_revision: asset.metadata_revision.clone(),
            }
        })
        .collect()
}

#[test]
fn folder_self_and_child_share_one_atomic_write() {
    let (_dir, root, state) = fixture();
    fs::create_dir(root.join("Folder")).unwrap();
    fs::write(root.join("Folder/model.stl"), b"model").unwrap();
    let before = scan(&root, &state);
    let targets = targets(&before, &["Folder", "Folder/model.stl"]);
    let mut writes = 0;
    let result = bulk_edit_tags_with_writer(
        &state,
        "library",
        &targets,
        &[" Favorite ".into()],
        &[],
        |path, expected, bytes| {
            writes += 1;
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    assert_eq!(writes, 1);
    assert!(result.error.is_none());
    assert_eq!(result.assets.len(), 2);
    assert!(!root.join(manifest::MANIFEST_NAME).exists());
    let metadata = match manifest::read(&root.join("Folder")) {
        manifest::ReadManifest::Valid { manifest, .. } => manifest,
        other => panic!("{other:?}"),
    };
    assert_eq!(metadata.items["."].tags, vec!["favorite"]);
    assert_eq!(metadata.items["model.stl"].tags, vec!["favorite"]);
    assert_ne!(metadata.items["."].id, metadata.items["model.stl"].id);
    assert_eq!(fs::read(root.join("Folder/model.stl")).unwrap(), b"model");
}

#[test]
fn later_failure_preserves_existing_sidecar_and_reports_exact_completed_count() {
    let (_dir, root, state) = fixture();
    for folder in ["a", "b"] {
        fs::create_dir(root.join(folder)).unwrap();
        fs::write(root.join(folder).join("model.stl"), folder.as_bytes()).unwrap();
    }
    let mut original = manifest::Manifest::empty();
    original.items.insert(
        "model.stl".into(),
        manifest::Entry {
            id: "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e".into(),
            tags: vec!["old".into()],
            notes: Some("keep".into()),
            extra: Default::default(),
        },
    );
    let bytes = original.serialize().unwrap();
    fs::write(root.join("b").join(manifest::MANIFEST_NAME), &bytes).unwrap();
    let before = scan(&root, &state);
    let targets = targets(&before, &["a/model.stl", "b/model.stl"]);
    let mut attempt = 0;
    let result = bulk_edit_tags_with_writer(
        &state,
        "library",
        &targets,
        &["new".into()],
        &[],
        |path, expected, replacement| {
            attempt += 1;
            if attempt == 1 {
                manifest::write_atomic(path, expected, replacement)
            } else {
                manifest::write_atomic_with_replace(path, expected, replacement, |_, _| {
                    Err("replace denied".into())
                })
            }
        },
    )
    .unwrap();
    assert_eq!(result.assets.len(), 1);
    assert_eq!(result.assets[0].relative_path, "a/model.stl");
    assert!(result.error.as_ref().unwrap().message.contains("1 of 2"));
    assert_eq!(
        result.error.unwrap().details.as_deref(),
        Some("replace denied")
    );
    assert_eq!(
        fs::read(root.join("b").join(manifest::MANIFEST_NAME)).unwrap(),
        bytes
    );
    assert_eq!(fs::read_dir(root.join("b")).unwrap().count(), 2);
    assert_eq!(fs::read(root.join("a/model.stl")).unwrap(), b"a");
    assert_eq!(fs::read(root.join("b/model.stl")).unwrap(), b"b");
}

#[test]
fn preferences_rollback_on_closure_error_and_survive_scan_summary_persistence() {
    let (dir, root, state) = fixture();
    let filters = SearchFilters {
        query: "favorite -status:printed".into(),
        view: SearchView::Untagged,
        match_mode: MatchMode::Any,
        kind: SearchKind::Folder,
    };
    let saved =
        upsert_saved_search_domain(&state, "library", "Favorites", filters.clone(), None).unwrap();
    let before = fs::read(dir.path().join("settings.json")).unwrap();
    let failed = state.mutate(|inner| {
        inner.saved_searches.clear();
        inner.libraries.clear();
        inner.active_library_id = None;
        Err::<(), String>("cancelled".into())
    });
    assert!(failed.is_err());
    assert_eq!(state.snapshot().unwrap(), saved);
    assert_eq!(fs::read(dir.path().join("settings.json")).unwrap(), before);
    let result = scan(&root, &state);
    state
        .mutate(|inner| {
            inner.libraries[0].asset_count = result.assets.len();
            inner.libraries[0].last_scan_at = Some(result.scanned_at.clone());
            Ok(())
        })
        .unwrap();
    let loaded = BackendState::load(dir.path().join("settings.json"))
        .unwrap()
        .snapshot()
        .unwrap();
    assert_eq!(loaded.active_library_id.as_deref(), Some("library"));
    assert_eq!(loaded.libraries[0].root_path, root.to_str().unwrap());
    assert_eq!(loaded.saved_searches, saved.saved_searches);
    assert_eq!(loaded.saved_searches[0].filters, filters);
    assert_eq!(loaded.libraries[0].last_scan_at, Some(result.scanned_at));
}

fn change(result: &ScanResult, path: &str, add: &[&str], remove: &[&str]) -> TagChange {
    let target = targets(result, &[path]).remove(0);
    let list = |tags: &[&str]| tags.iter().map(|tag| tag.to_string()).collect();
    TagChange {
        asset_id: target.asset_id,
        expected_revision: target.expected_revision,
        add_tags: list(add),
        remove_tags: list(remove),
    }
}

fn tags_of(root: &Path, path: &str) -> Vec<String> {
    scan_tree(root, "library", "look", |_| {})
        .unwrap()
        .assets
        .into_iter()
        .find(|asset| asset.relative_path == path)
        .unwrap()
        .tags
}

/// Adds `flexi` to a and b, of which b already had it, with notes and unknown fields in the sidecar.
fn after_bulk_edit(root: &Path, state: &BackendState) -> ScanResult {
    for name in ["a.stl", "b.stl"] {
        fs::write(root.join(name), name).unwrap();
    }
    fs::write(
        root.join(manifest::MANIFEST_NAME),
        r#"{"schemaVersion":1,"updatedAt":"2026-01-01T00:00:00Z","future":7,"items":{
            "a.stl":{"id":"76bfd01c-2055-43b1-996a-c3f9f4ab8f7e","tags":["old"],"notes":"keep"},
            "b.stl":{"id":"bb4e208d-7415-4ba7-9d7d-92192611f6f8","tags":["flexi","old"],"custom":true}}}"#,
    )
    .unwrap();
    let before = scan(root, state);
    let edited = bulk_edit_tags_domain(
        state,
        "library",
        &targets(&before, &["a.stl", "b.stl"]),
        &["flexi".into()],
        &["old".into()],
    )
    .unwrap();
    assert!(edited.error.is_none());
    scan(root, state)
}

#[test]
fn change_tags_gives_each_item_its_own_lists_in_one_write() {
    let (_dir, root, state) = fixture();
    let after = after_bulk_edit(&root, &state);
    let mut writes = 0;
    let result = change_tags_with_writer(
        &state,
        "library",
        &[
            change(&after, "a.stl", &["old"], &["flexi"]),
            change(&after, "b.stl", &["old"], &[]),
        ],
        |path, expected, bytes| {
            writes += 1;
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    assert_eq!(writes, 1);
    assert!(result.error.is_none());
    assert_eq!(tags_of(&root, "a.stl"), ["old"]);
    assert_eq!(tags_of(&root, "b.stl"), ["flexi", "old"]);
    let saved: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join(manifest::MANIFEST_NAME)).unwrap()).unwrap();
    assert_eq!(saved["future"], 7);
    assert_eq!(saved["items"]["a.stl"]["notes"], "keep");
    assert_eq!(saved["items"]["b.stl"]["custom"], true);
    // The rows it returns can be edited again without a scan.
    let again = scan(&root, &state);
    for asset in &result.assets {
        let fresh = again.assets.iter().find(|row| row.id == asset.id).unwrap();
        assert_eq!(fresh.metadata_revision, asset.metadata_revision);
    }
}

#[test]
fn change_tags_writes_nothing_when_one_item_is_stale_or_nothing_changes() {
    let (_dir, root, state) = fixture();
    let after = after_bulk_edit(&root, &state);
    let bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
    let mut stale = change(&after, "b.stl", &["old"], &[]);
    stale.expected_revision = "stale".into();
    let never = |_: &Path, _: Option<&[u8]>, _: &[u8]| -> Result<(), String> { panic!("wrote") };
    let first = change(&after, "a.stl", &["old"], &["flexi"]);
    let error =
        change_tags_with_writer(&state, "library", &[first.clone(), stale], never).unwrap_err();
    assert!(error.message.contains("rescan before editing"));
    assert!(
        change_tags_with_writer(&state, "library", &[first.clone(), first], never).is_err(),
        "one item twice"
    );
    assert!(change_tags_with_writer(&state, "library", &[], never).is_err());
    assert!(change_tags_with_writer(
        &state,
        "library",
        &[change(&after, "a.stl", &[" "], &[])],
        never
    )
    .is_err());
    let same = change_tags_with_writer(
        &state,
        "library",
        &[change(&after, "a.stl", &["flexi"], &["gone"])],
        never,
    )
    .unwrap();
    assert!(same.error.is_none());
    assert_eq!(same.assets.len(), 1);
    assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
}

/// The message makes the app read the list again, so a second try can leave the item out.
#[test]
fn edits_of_an_item_deleted_since_the_scan_ask_for_a_rescan() {
    const GONE: &str = "Asset changed since scan; rescan before editing";
    let (_dir, root, state) = fixture();
    let after = after_bulk_edit(&root, &state);
    let bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
    let never = |_: &Path, _: Option<&[u8]>, _: &[u8]| -> Result<(), String> { panic!("wrote") };
    fs::remove_file(root.join("b.stl")).unwrap();
    let changes = [
        change(&after, "a.stl", &["old"], &["flexi"]),
        change(&after, "b.stl", &["old"], &[]),
    ];
    let error = change_tags_with_writer(&state, "library", &changes, never).unwrap_err();
    assert_eq!(error.message, GONE);
    assert_eq!(error.path.as_deref(), root.join("b.stl").to_str());
    let gone = change(&after, "b.stl", &[], &[]);
    let error = edit_notes_domain(
        &state,
        "library",
        &gone.asset_id,
        &gone.expected_revision,
        "new",
    )
    .unwrap_err();
    assert_eq!(error.message, GONE);
    assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
}

#[test]
fn change_tags_reports_the_first_folder_when_the_second_fails() {
    let (_dir, root, state) = fixture();
    for folder in ["A", "B"] {
        fs::create_dir(root.join(folder)).unwrap();
        fs::write(root.join(folder).join("x.stl"), b"x").unwrap();
    }
    let before = scan(&root, &state);
    let mut writes = 0;
    let result = change_tags_with_writer(
        &state,
        "library",
        &[
            change(&before, "B/x.stl", &["two"], &[]),
            change(&before, "A/x.stl", &["one"], &[]),
        ],
        |path, expected, bytes| {
            writes += 1;
            if writes == 2 {
                return Err("disk full".into());
            }
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    assert_eq!(result.assets.len(), 1);
    assert_eq!(result.assets[0].relative_path, "A/x.stl");
    assert_eq!(result.error.unwrap().details.as_deref(), Some("disk full"));
    assert_eq!(tags_of(&root, "A/x.stl"), ["one"]);
    assert!(tags_of(&root, "B/x.stl").is_empty());
}

#[test]
fn tag_edits_read_each_sidecar_once_however_many_items_it_has() {
    let (_dir, root, state) = fixture();
    // The folder's tags are still in the library folder's sidecar, so its own and its parent's are both looked at.
    let mut paths = vec!["Legacy".to_string()];
    for folder in ["A", "B", "Legacy"] {
        fs::create_dir(root.join(folder)).unwrap();
        for index in 0..20 {
            let path = format!("{folder}/{index}.stl");
            fs::write(root.join(&path), b"x").unwrap();
            paths.push(path);
        }
    }
    fs::write(
        root.join(manifest::MANIFEST_NAME),
        r#"{"schemaVersion":1,"updatedAt":"2026-01-01T00:00:00Z","items":{
            "Legacy":{"id":"76bfd01c-2055-43b1-996a-c3f9f4ab8f7e","tags":["old"]}}}"#,
    )
    .unwrap();
    let before = scan(&root, &state);
    let paths: Vec<_> = paths.iter().map(String::as_str).collect();
    let mut writes = 0;
    SIDECAR_READS.with(|reads| reads.set(0));
    let result = bulk_edit_tags_with_writer(
        &state,
        "library",
        &targets(&before, &paths),
        &["new".into()],
        &[],
        |path, expected, bytes| {
            writes += 1;
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    assert!(result.error.is_none());
    assert_eq!(result.assets.len(), 61);
    assert_eq!(writes, 4);
    assert_eq!(SIDECAR_READS.with(|reads| reads.get()), 4);
    let after = scan(&root, &state);
    for row in &result.assets {
        let fresh = after
            .assets
            .iter()
            .find(|asset| asset.id == row.id)
            .unwrap();
        assert_eq!(fresh.metadata_revision, row.metadata_revision);
        assert_eq!(fresh.tags, row.tags);
    }
}

#[test]
fn a_sidecar_that_changed_after_it_was_read_is_noticed() {
    let dir = tempdir().unwrap();
    let path = dir.path().join(manifest::MANIFEST_NAME);
    assert!(still_holds(&path, None));
    assert!(!still_holds(&path, Some(b"old")));
    fs::write(&path, b"new").unwrap();
    assert!(!still_holds(&path, None));
    assert!(!still_holds(&path, Some(b"old")));
    assert!(still_holds(&path, Some(b"new")));
}

fn note(result: &ScanResult, path: &str, notes: &str) -> NotesChange {
    let target = targets(result, &[path]).remove(0);
    NotesChange {
        asset_id: target.asset_id,
        expected_revision: target.expected_revision,
        notes: notes.into(),
    }
}

fn saved_items(directory: &Path) -> serde_json::Value {
    let bytes = fs::read(directory.join(manifest::MANIFEST_NAME)).unwrap();
    serde_json::from_slice::<serde_json::Value>(&bytes).unwrap()["items"].clone()
}

#[test]
fn change_notes_gives_each_item_its_own_text_in_one_write_per_sidecar() {
    let (_dir, root, state) = fixture();
    fs::create_dir(root.join("Folder")).unwrap();
    for name in ["bare.stl", "Folder/model.stl"] {
        fs::write(root.join(name), name).unwrap();
    }
    let before = after_bulk_edit(&root, &state);
    let mut writes = Vec::new();
    let result = change_notes_with_writer(
        &state,
        "library",
        &[
            note(&before, "a.stl", "keep\r\nDòng một"),
            note(&before, "Folder/model.stl", "inside"),
            note(&before, "b.stl", ""),
            note(&before, "bare.stl", "first"),
            note(&before, "Folder", "the folder"),
        ],
        |path, expected, bytes| {
            writes.push(path.to_path_buf());
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    assert_eq!(writes.len(), 2);
    assert!(result.error.is_none());
    assert_eq!(result.assets.len(), 5);
    let items = saved_items(&root);
    assert_eq!(items["a.stl"]["notes"], "keep\r\nDòng một");
    assert_eq!(items["a.stl"]["tags"], serde_json::json!(["flexi"]));
    assert_eq!(items["b.stl"]["custom"], true);
    assert_eq!(items["b.stl"]["notes"], serde_json::Value::Null);
    assert_eq!(items["bare.stl"]["notes"], "first");
    let inside = saved_items(&root.join("Folder"));
    assert_eq!(inside["."]["notes"], "the folder");
    assert_eq!(inside["model.stl"]["notes"], "inside");
    assert_ne!(inside["."]["id"], inside["model.stl"]["id"]);
    // The rows it returns can be edited again without a scan, and taking the text back keeps the entry.
    let back = change_notes_domain(
        &state,
        "library",
        &result
            .assets
            .iter()
            .map(|asset| NotesChange {
                asset_id: asset.id.clone(),
                expected_revision: asset.metadata_revision.clone(),
                notes: if asset.name == "a.stl" { "keep" } else { "" }.into(),
            })
            .collect::<Vec<_>>(),
    )
    .unwrap();
    assert!(back.error.is_none());
    let restored = saved_items(&root);
    assert_eq!(restored["a.stl"]["notes"], "keep");
    assert_eq!(restored["bare.stl"]["id"], items["bare.stl"]["id"]);
    assert_eq!(restored["bare.stl"]["notes"], serde_json::Value::Null);
    let again = scan(&root, &state);
    for asset in &back.assets {
        let fresh = again.assets.iter().find(|row| row.id == asset.id).unwrap();
        assert_eq!(fresh.metadata_revision, asset.metadata_revision);
    }
}

#[test]
fn change_notes_writes_nothing_when_one_item_is_refused_or_nothing_changes() {
    let (_dir, root, state) = fixture();
    for folder in ["blocked", "open"] {
        fs::create_dir(root.join(folder)).unwrap();
        fs::write(root.join(folder).join("x.stl"), b"x").unwrap();
    }
    let after = after_bulk_edit(&root, &state);
    let bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
    let never = |_: &Path, _: Option<&[u8]>, _: &[u8]| -> Result<(), String> { panic!("wrote") };
    let first = note(&after, "a.stl", "new");
    let refused = |other: NotesChange| {
        change_notes_with_writer(&state, "library", &[first.clone(), other], never).unwrap_err()
    };
    let stale = NotesChange {
        expected_revision: "old".into(),
        ..note(&after, "b.stl", "new")
    };
    assert_eq!(
        refused(stale).message,
        "Metadata changed since scan; rescan before editing"
    );
    let long = refused(note(&after, "b.stl", &"é".repeat(32 * 1024 + 1)));
    assert_eq!(long.message, "Notes exceed the 64 KiB UTF-8 limit");
    assert_eq!(long.path.as_deref(), Some("b.stl"));
    assert_eq!(
        refused(first.clone()).message,
        "Duplicate bulk target asset ID"
    );
    fs::write(root.join("blocked").join(manifest::MANIFEST_NAME), "{").unwrap();
    assert!(refused(note(&after, "blocked/x.stl", "new"))
        .message
        .contains("blocked"));
    assert!(change_notes_with_writer(&state, "library", &[], never).is_err());
    let same = [
        note(&after, "a.stl", "keep"),
        note(&after, "open/x.stl", ""),
    ];
    let same = change_notes_with_writer(&state, "library", &same, never).unwrap();
    assert!(same.error.is_none());
    assert_eq!(same.assets.len(), 2);
    assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
    // Exactly the limit is fine.
    let longest = note(&after, "a.stl", &"é".repeat(32 * 1024));
    assert!(change_notes_domain(&state, "library", &[longest]).is_ok());
}

#[test]
fn change_notes_reports_the_first_folder_when_the_second_fails() {
    let (_dir, root, state) = fixture();
    for folder in ["A", "B"] {
        fs::create_dir(root.join(folder)).unwrap();
        fs::write(root.join(folder).join("x.stl"), b"x").unwrap();
    }
    let before = scan(&root, &state);
    let result = change_notes_with_writer(
        &state,
        "library",
        &[
            note(&before, "B/x.stl", "two"),
            note(&before, "A/x.stl", "one"),
        ],
        |path, expected, bytes| {
            if path.starts_with(root.join("B")) {
                return Err("disk full".into());
            }
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    assert_eq!(result.assets.len(), 1);
    assert_eq!(result.assets[0].notes.as_deref(), Some("one"));
    let error = result.error.unwrap();
    assert!(error
        .message
        .starts_with("Bulk notes edit partially applied: 1 of 2"));
    assert_eq!(error.details.as_deref(), Some("disk full"));
    assert!(!root.join("B").join(manifest::MANIFEST_NAME).exists());
}

#[test]
fn first_notes_of_one_item_follow_the_rules_of_a_first_tag() {
    let (_dir, root, state) = fixture();
    for folder in ["Own", "Legacy"] {
        fs::create_dir(root.join(folder)).unwrap();
    }
    for name in ["one.stl", "Own/two.stl"] {
        fs::write(root.join(name), name).unwrap();
    }
    let sidecar = serde_json::json!({
        "schemaVersion": 1,
        "updatedAt": "2026-01-01T00:00:00Z",
        "custom": "kept",
        "items": {
            "Legacy": { "id": "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e", "tags": ["old"], "extra": 1 },
        },
    });
    fs::write(root.join(manifest::MANIFEST_NAME), sidecar.to_string()).unwrap();
    let before = scan(&root, &state);
    let write = |path: &str, text: &str| {
        let change = note(&before, path, text);
        edit_notes_domain(
            &state,
            "library",
            &change.asset_id,
            &change.expected_revision,
            text,
        )
    };
    // An empty text on an item without an entry changes nothing.
    let bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
    assert_eq!(write("one.stl", "").unwrap().metadata_id, None);
    assert_eq!(write("Own", "").unwrap().metadata_id, None);
    assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
    assert!(!root.join("Own").join(manifest::MANIFEST_NAME).exists());

    let saved = ["one.stl", "Own/two.stl", "Own", "Legacy"]
        .map(|path| write(path, &format!("notes of {path}")).unwrap());
    for asset in &saved {
        assert!(asset.metadata_id.is_some());
        assert_eq!(asset.metadata_state, "valid");
    }
    let whole: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join(manifest::MANIFEST_NAME)).unwrap()).unwrap();
    assert_eq!(whole["custom"], "kept");
    let items = &whole["items"];
    assert_eq!(items["one.stl"]["notes"], "notes of one.stl");
    assert_eq!(items["one.stl"]["tags"], serde_json::json!([]));
    assert_eq!(items["Legacy"]["notes"], "notes of Legacy");
    assert_eq!(items["Legacy"]["extra"], 1);
    assert!(items.get("Own").is_none());
    let own = saved_items(&root.join("Own"));
    assert_eq!(own["."]["notes"], "notes of Own");
    assert_eq!(own["two.stl"]["notes"], "notes of Own/two.stl");
    assert!(!root.join("Legacy").join(manifest::MANIFEST_NAME).exists());

    // The returned row equals a fresh scan and can be edited at once, as Undo does.
    let after = scan(&root, &state);
    for asset in &saved {
        let fresh = after.assets.iter().find(|row| row.id == asset.id).unwrap();
        assert_eq!(fresh.metadata_id, asset.metadata_id);
        assert_eq!(fresh.metadata_revision, asset.metadata_revision);
        assert_eq!(fresh.notes, asset.notes);
        assert_eq!(fresh.tags, asset.tags);
    }
    let undone = edit_notes_domain(
        &state,
        "library",
        &saved[0].id,
        &saved[0].metadata_revision,
        "",
    )
    .unwrap();
    assert_eq!(undone.notes, None);
    assert_eq!(undone.metadata_id, saved[0].metadata_id);
}

#[test]
fn first_notes_are_refused_when_the_item_got_a_tag_after_the_scan() {
    let (_dir, root, state) = fixture();
    fs::write(root.join("one.stl"), b"one").unwrap();
    let before = scan(&root, &state);
    let none = manifest::revision(&(None::<manifest::Entry>, "one.stl"));
    manifest::edit_entry(&root, "one.stl", &none, &["outside".into()], &[]).unwrap();
    let bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
    let change = note(&before, "one.stl", "first");
    assert!(edit_notes_domain(
        &state,
        "library",
        &change.asset_id,
        &change.expected_revision,
        "first"
    )
    .is_err());
    assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
}

use super::*;
use tempfile::tempdir;

/// A backend whose settings hold two registered libraries, "one" and "two".
fn state_with_libraries() -> (tempfile::TempDir, PathBuf, BackendState) {
    let dir = tempdir().unwrap();
    let path = dir.path().join("settings.json");
    let state = BackendState::load(path.clone()).unwrap();
    state
        .mutate(|inner| {
            for id in ["one", "two"] {
                inner.libraries.push(LibrarySummary {
                    id: id.into(),
                    name: id.into(),
                    root_path: dir.path().join(id).to_string_lossy().into_owned(),
                    asset_count: 0,
                    last_scan_at: None,
                });
            }
            inner.active_library_id = Some("one".into());
            Ok(())
        })
        .unwrap();
    (dir, path, state)
}

fn pin(library_id: &str, name: &str) -> PinnedCategory {
    PinnedCategory {
        library_id: library_id.into(),
        name: name.into(),
    }
}

#[test]
fn a_fresh_state_has_no_pins_and_serializes_the_field() {
    let dir = tempdir().unwrap();
    let state = BackendState::load(dir.path().join("settings.json")).unwrap();
    let snapshot = state.snapshot().unwrap();
    assert!(snapshot.pinned_categories.is_empty());
    assert_eq!(
        serde_json::to_value(&snapshot).unwrap()["pinnedCategories"],
        serde_json::json!([])
    );
}

#[test]
fn settings_from_before_pins_load_unchanged_and_keep_their_bytes() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("settings.json");
    let bytes = br#"{"version":1,"libraries":[],"activeLibraryId":null,"custom":{"keep":true}}"#;
    fs::write(&path, bytes).unwrap();
    let state = BackendState::load(path.clone()).unwrap();
    assert!(state.snapshot().unwrap().pinned_categories.is_empty());
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn pins_persist_per_library_in_settings_and_reload() {
    let (_dir, path, state) = state_with_libraries();
    set_category_pinned_domain(&state, "one", "category", true).unwrap();
    let returned = set_category_pinned_domain(&state, "two", "category", true).unwrap();
    assert_eq!(
        returned.pinned_categories,
        vec![pin("one", "category"), pin("two", "category")]
    );
    let persisted: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(
        persisted["pinnedCategories"],
        serde_json::json!([
            { "libraryId": "one", "name": "category" },
            { "libraryId": "two", "name": "category" }
        ])
    );
    let reloaded = BackendState::load(path).unwrap().snapshot().unwrap();
    assert_eq!(reloaded.pinned_categories, returned.pinned_categories);
}

#[test]
fn pin_and_unpin_are_idempotent_and_leave_other_pins_alone() {
    let (_dir, _path, state) = state_with_libraries();
    set_category_pinned_domain(&state, "one", "style", true).unwrap();
    set_category_pinned_domain(&state, "one", "category", true).unwrap();
    let again = set_category_pinned_domain(&state, "one", "category", true).unwrap();
    assert_eq!(
        again.pinned_categories,
        vec![pin("one", "style"), pin("one", "category")]
    );
    set_category_pinned_domain(&state, "two", "category", true).unwrap();
    let removed = set_category_pinned_domain(&state, "one", "category", false).unwrap();
    assert_eq!(
        removed.pinned_categories,
        vec![pin("one", "style"), pin("two", "category")]
    );
    let none = set_category_pinned_domain(&state, "one", "category", false).unwrap();
    assert_eq!(none.pinned_categories, removed.pinned_categories);
}

#[test]
fn names_are_normalized_like_tags_and_bad_ones_are_refused_without_a_write() {
    let (_dir, path, state) = state_with_libraries();
    let pinned = set_category_pinned_domain(&state, "one", "  Category ", true).unwrap();
    assert_eq!(pinned.pinned_categories, vec![pin("one", "category")]);
    // The same category in another case is the same pin, and unpinning finds it too.
    let same = set_category_pinned_domain(&state, "one", "CATEGORY", true).unwrap();
    assert_eq!(same.pinned_categories.len(), 1);
    let before = fs::read(&path).unwrap();
    for bad in ["", "   ", "category:animal", "a:", ":a"] {
        assert!(
            set_category_pinned_domain(&state, "one", bad, true).is_err(),
            "{bad:?}"
        );
    }
    let too_long = "x".repeat(MAX_CATEGORY_BYTES + 1);
    assert!(set_category_pinned_domain(&state, "one", &too_long, true).is_err());
    assert!(set_category_pinned_domain(&state, "missing", "category", true).is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(state.snapshot().unwrap().pinned_categories.len(), 1);
    let unpinned = set_category_pinned_domain(&state, "one", " Category", false).unwrap();
    assert!(unpinned.pinned_categories.is_empty());
}

#[test]
fn a_failed_settings_write_rolls_the_pin_back() {
    let (_dir, path, state) = state_with_libraries();
    set_category_pinned_domain(&state, "one", "style", true).unwrap();
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(set_category_pinned_domain(&state, "one", "category", true).is_err());
    assert!(set_category_pinned_domain(&state, "one", "style", false).is_err());
    assert_eq!(
        state.snapshot().unwrap().pinned_categories,
        vec![pin("one", "style")]
    );
}

#[test]
fn a_rename_moves_the_pin_and_merges_into_a_pinned_destination() {
    let (_dir, _path, state) = state_with_libraries();
    set_category_pinned_domain(&state, "one", "category", true).unwrap();
    set_category_pinned_domain(&state, "one", "style", true).unwrap();
    set_category_pinned_domain(&state, "two", "category", true).unwrap();
    let moved = rename_pinned_category_domain(&state, "one", "Category", "kind").unwrap();
    assert_eq!(
        moved.pinned_categories,
        vec![
            pin("one", "kind"),
            pin("one", "style"),
            pin("two", "category")
        ]
    );
    // The destination is already pinned: the source pin goes away and nothing is duplicated.
    let merged = rename_pinned_category_domain(&state, "one", "style", "kind").unwrap();
    assert_eq!(
        merged.pinned_categories,
        vec![pin("one", "kind"), pin("two", "category")]
    );
    // An unpinned source, an unchanged name and a missing library change nothing or fail.
    let untouched = rename_pinned_category_domain(&state, "one", "other", "thing").unwrap();
    assert_eq!(untouched.pinned_categories, merged.pinned_categories);
    let same = rename_pinned_category_domain(&state, "one", "kind", "kind").unwrap();
    assert_eq!(same.pinned_categories, merged.pinned_categories);
    assert!(rename_pinned_category_domain(&state, "missing", "kind", "x").is_err());
    assert!(rename_pinned_category_domain(&state, "one", "kind", "a:b").is_err());
    assert_eq!(
        state.snapshot().unwrap().pinned_categories,
        merged.pinned_categories
    );
}

#[test]
fn removing_a_library_drops_only_its_pins() {
    let (_dir, _path, state) = state_with_libraries();
    set_category_pinned_domain(&state, "one", "category", true).unwrap();
    set_category_pinned_domain(&state, "two", "category", true).unwrap();
    let removed = remove_library_domain(&state, "one").unwrap();
    assert_eq!(removed.pinned_categories, vec![pin("two", "category")]);
}

#[test]
fn every_other_settings_change_keeps_the_pins() {
    let (_dir, path, state) = state_with_libraries();
    set_category_pinned_domain(&state, "one", "category", true).unwrap();
    let themed = set_app_theme_domain(&state, AppTheme::Coral).unwrap();
    assert_eq!(themed.pinned_categories, vec![pin("one", "category")]);
    let activated = activate_library_domain(&state, "two".into()).unwrap();
    assert_eq!(activated.pinned_categories, vec![pin("one", "category")]);
    let reloaded = BackendState::load(path).unwrap().snapshot().unwrap();
    assert_eq!(reloaded.pinned_categories, vec![pin("one", "category")]);
}

#[test]
fn a_pin_change_invalidates_pending_rename_previews() {
    let (_dir, _path, state) = state_with_libraries();
    let before = state.inner.lock().unwrap().rename.current_generation();
    set_category_pinned_domain(&state, "one", "category", true).unwrap();
    let after = state.inner.lock().unwrap().rename.current_generation();
    assert!(after != before, "a settings write must call note_mutation");
}

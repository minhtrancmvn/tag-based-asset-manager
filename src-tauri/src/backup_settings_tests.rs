//! Saved searches and pinned categories in a backup. Uses the libraries of `backup_import_tests`.
use super::*;

fn filters(query: &str) -> SearchFilters {
    SearchFilters {
        query: query.into(),
        view: SearchView::All,
        match_mode: MatchMode::All,
        kind: SearchKind::All,
    }
}

impl Library {
    /// Puts a saved search into any library's settings and returns its ID.
    fn save(&self, library_id: &str, name: &str, query: &str) -> String {
        let id = Uuid::new_v4().to_string();
        self.state
            .mutate(|inner| {
                inner.saved_searches.push(SavedSearch {
                    id: id.clone(),
                    library_id: library_id.into(),
                    name: name.into(),
                    filters: filters(query),
                });
                Ok(())
            })
            .unwrap();
        id
    }

    fn pin(&self, name: &str) {
        self.settings(|inner| {
            inner.pinned_categories.push(PinnedCategory {
                library_id: "library".into(),
                name: name.into(),
            })
        });
    }

    fn settings(&self, change: impl FnOnce(&mut Inner)) {
        self.state
            .mutate(|inner| {
                change(inner);
                Ok(())
            })
            .unwrap();
    }

    /// Name and query of this library's searches, then its pins, as a new start of the app reads them.
    fn stored(&self) -> (Vec<(String, String)>, Vec<String>) {
        let state = BackendState::load(self.temporary.path().join("settings.json")).unwrap();
        let state = state.current_state().unwrap();
        let searches = state.saved_searches.into_iter();
        let pins = state.pinned_categories.into_iter();
        (
            searches
                .filter(|search| search.library_id == "library")
                .map(|search| (search.name, search.filters.query))
                .collect(),
            pins.filter(|pin| pin.library_id == "library")
                .map(|pin| pin.name)
                .collect(),
        )
    }

    fn clear(&self) {
        self.settings(|inner| {
            inner.saved_searches.clear();
            inner.pinned_categories.clear();
        });
    }

    /// Makes every settings write fail, or work again.
    fn break_settings(&self, broken: bool) {
        let folder = if broken { "a-file/x" } else { "." };
        fs::write(self.temporary.path().join("a-file"), "").unwrap();
        self.state.inner.lock().unwrap().settings_path =
            self.temporary.path().join(folder).join("settings.json");
    }
}

fn named(entries: &[(&str, &str)]) -> Vec<(String, String)> {
    let pair = |(name, query): &(&str, &str)| (name.to_string(), query.to_string());
    entries.iter().map(pair).collect()
}

fn done(searches: usize, categories: usize) -> SettingsDone {
    SettingsDone {
        searches,
        categories,
        left: false,
    }
}

const LEFT: SettingsDone = SettingsDone {
    searches: 0,
    categories: 0,
    left: true,
};

/// A library with two searches and a pin, and its backup.
fn with_settings() -> (Library, PathBuf) {
    let library = filled();
    library.save("library", "To print", "status:todo");
    library.save("library", "Red", "red");
    library.pin("status");
    let backup = library.export();
    (library, backup)
}

#[test]
fn backup_settings_export_holds_only_this_library_and_no_ids() {
    let library = filled();
    let own = library.save("library", "To print", "status:todo");
    library.save("other", "Secret", "elsewhere");
    library.pin("status");
    library.settings(|inner| {
        inner.pinned_categories.push(PinnedCategory {
            library_id: "other".into(),
            name: "hidden".into(),
        });
        inner
            .unreadable_searches
            .push(json!({"libraryId": "library", "name": "From later"}));
    });
    let text = fs::read_to_string(library.export()).unwrap();
    let backup: serde_json::Value = serde_json::from_str(&text).unwrap();
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/backup-settings.json")).unwrap();
    assert_eq!(backup["backupVersion"], 1);
    assert_eq!(backup["savedSearches"], expected["savedSearches"]);
    assert_eq!(backup["pinnedCategories"], expected["pinnedCategories"]);
    for absent in [own.as_str(), "Secret", "hidden", "From later", "theme"] {
        assert!(!text.contains(absent), "{absent}");
    }
}

#[test]
fn backup_settings_come_back_on_a_computer_that_has_none() {
    let (library, backup) = with_settings();
    let before = library.stored();
    library.clear();
    library.save("other", "Red", "stays");
    let files = library.files();
    for mode in [ImportMode::Keep, ImportMode::Replace] {
        let (imports, result) = library.import_to_undo(&backup, mode);
        assert_eq!(result.settings, done(2, 1));
        assert_eq!(result.written, []);
        assert_eq!(library.stored(), before);
        let state = result.library_state.unwrap();
        assert_eq!(state, library.state.current_state().unwrap());
        // Nothing in the library folder is written for this.
        assert_eq!(library.files(), files);

        let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
        assert_eq!(undone.settings, done(2, 1));
        assert_eq!(undone.kept_searches, Vec::<String>::new());
        assert_eq!(library.stored(), (Vec::new(), Vec::new()));
    }
    let state = library.state.current_state().unwrap();
    assert_eq!(state.saved_searches.len(), 1);
}

#[test]
fn backup_settings_modes_differ_only_for_a_search_with_the_same_name() {
    let (library, backup) = with_settings();
    library.clear();
    let own = library.save("library", "TO PRINT", "mine");
    library.save("library", "Not in the backup", "x");
    library.pin("mine");

    let preview = library.preview(&ImportState::default(), &backup).settings;
    assert_eq!(preview.new_searches.len(), 1);
    assert_eq!(preview.new_searches[0].name, "Red");
    assert_eq!(preview.differing.len(), 1);
    assert_eq!(preview.differing[0].name, "TO PRINT");
    assert_eq!(preview.differing[0].before, filters("mine"));
    assert_eq!(preview.differing[0].after, filters("status:todo"));
    assert_eq!(preview.new_categories, ["status"]);

    let kept = named(&[
        ("TO PRINT", "mine"),
        ("Not in the backup", "x"),
        ("Red", "red"),
    ]);
    let pins = vec!["mine".to_string(), "status".into()];
    let result = library.import(&backup, ImportMode::Keep);
    assert_eq!(result.settings, done(1, 1));
    assert_eq!(library.stored(), (kept.clone(), pins.clone()));

    // A second time there is nothing left to add, and only Replace still has something to do.
    let again = library.import(&backup, ImportMode::Keep);
    assert_eq!(again.settings, done(0, 0));
    assert_eq!((again.undo_id, again.library_state), (None, None));
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    assert_eq!(result.settings, done(1, 0));
    let state = result.library_state.unwrap();
    let replaced = &state.saved_searches[0];
    assert_eq!((&replaced.id, &*replaced.name), (&own, "TO PRINT"));
    assert_eq!(replaced.filters, filters("status:todo"));
    library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(library.stored(), (kept, pins));
}

#[test]
fn backup_settings_from_an_older_backup_are_none() {
    let (library, _) = with_settings();
    let before = library.stored();
    let old = library.file(&backup_json(json!([])).to_string());
    let preview = library.preview(&ImportState::default(), &old).settings;
    assert_eq!(
        serde_json::to_value(&preview).unwrap(),
        json!({"newSearches": [], "differing": [], "newCategories": [], "upToDate": 0, "skipped": []})
    );
    library.import(&old, ImportMode::Replace);
    assert_eq!(library.stored(), before);
}

#[test]
fn backup_settings_skip_only_what_is_invalid_or_repeated() {
    let library = filled();
    let good = serde_json::to_value(filters("red")).unwrap();
    let mut backup = backup_json(json!([]));
    backup["savedSearches"] = json!([
        {"name": " One ", "filters": good, "later": true},
        {"name": "ONE", "filters": good},
        {"name": "Bad filters", "filters": {"query": "x"}},
        {"name": "  ", "filters": good},
        7,
    ]);
    backup["pinnedCategories"] = json!([" Status", "status", "a:b", "", 7]);
    let file = library.file(&backup.to_string());
    let preview = library.preview(&ImportState::default(), &file).settings;
    let skipped: Vec<_> = preview
        .skipped
        .iter()
        .map(|skip| (skip.name.as_deref(), skip.reason))
        .collect();
    use SettingSkipReason::{Invalid, Repeated};
    assert_eq!(
        skipped,
        [
            (Some("ONE"), Repeated),
            (Some("Bad filters"), Invalid),
            (None, Invalid),
            (None, Invalid),
            (Some("status"), Repeated),
            (Some("a:b"), Invalid),
            (Some(""), Invalid),
            (None, Invalid),
        ]
    );
    library.import(&file, ImportMode::Keep);
    let expected = (named(&[("One", "red")]), vec!["status".to_string()]);
    assert_eq!(library.stored(), expected);

    backup["savedSearches"] = json!("text");
    let file = library.file(&backup.to_string());
    let preview = library.preview(&ImportState::default(), &file).settings;
    assert_eq!(preview.skipped[0].kind, SettingKind::Search);
    assert_eq!(preview.skipped[0].name, None);
}

#[test]
fn backup_settings_wait_when_a_sidecar_fails_and_a_second_import_adds_them() {
    let (library, backup) = with_settings();
    let expected = library.stored();
    library.clear();
    library.tag("a.stl", "mine");
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    let result = apply_backup_import_domain(
        &library.state,
        &imports,
        "library",
        &preview.replace.preview_id,
        |_, _, _| Err("full".into()),
    )
    .unwrap();
    assert_eq!(result.settings, LEFT);
    assert!(result.failing_sidecar.is_some());
    assert_eq!((result.undo_id, result.library_state), (None, None));
    assert_eq!(library.stored(), (Vec::new(), Vec::new()));

    let result = library.import(&backup, ImportMode::Replace);
    assert_eq!(result.settings, done(2, 1));
    assert_eq!(library.stored(), expected);
}

#[test]
fn backup_settings_that_cannot_be_saved_leave_the_entries_imported() {
    let (library, backup) = with_settings();
    let expected = library.stored();
    library.clear();
    library.tag("a.stl", "mine");
    library.break_settings(true);
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    assert_eq!(paths(&result.written), ["a.stl"]);
    assert_eq!(result.settings, LEFT);
    assert_eq!(result.failing_sidecar, None);
    let error = result.error.unwrap();
    assert!(error.message.contains("could not be saved"), "{error:?}");
    assert!(error.details.is_some());
    assert_eq!(library.state.current_state().unwrap().saved_searches, []);

    // Undo covers what was imported.
    library.break_settings(false);
    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(undone.undone.len(), 1);
    assert_eq!(undone.settings, done(0, 0));
    library.import(&backup, ImportMode::Replace);
    assert_eq!(library.stored(), expected);
}

#[test]
fn backup_settings_undo_leaves_what_changed_since() {
    let (library, backup) = with_settings();
    library.clear();
    library.save("library", "Red", "old red");
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    assert_eq!(result.settings, done(2, 1));
    library.settings(|inner| {
        for search in &mut inner.saved_searches {
            search.filters = filters("edited");
        }
        inner.pinned_categories.clear();
    });
    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    // The pin is already gone, which is what Undo is for.
    assert_eq!(undone.settings, done(0, 1));
    assert_eq!(undone.kept_searches, ["To print", "Red"]);
    let kept = named(&[("Red", "edited"), ("To print", "edited")]);
    assert_eq!(library.stored(), (kept, Vec::new()));
}

#[test]
fn backup_settings_undo_follows_a_renamed_search_and_ignores_deleted_ones() {
    let (library, backup) = with_settings();
    library.clear();
    library.save("library", "Red", "old red");
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    library.settings(|inner| {
        inner
            .saved_searches
            .retain(|search| search.name != "To print");
        inner.saved_searches[0].name = "Crimson".into();
    });
    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(undone.kept_searches, Vec::<String>::new());
    let expected = (named(&[("Crimson", "old red")]), Vec::new());
    assert_eq!(library.stored(), expected);
}

#[test]
fn backup_settings_undo_stays_when_every_search_changed_since() {
    let (library, _) = with_settings();
    let mut backup = backup_json(json!([]));
    backup["savedSearches"] = json!([{"name": "New", "filters": filters("x")}]);
    let file = library.file(&backup.to_string());
    let (imports, result) = library.import_to_undo(&file, ImportMode::Keep);
    let undo_id = result.undo_id.unwrap();
    library.settings(|inner| inner.saved_searches[2].name = "Mine now".into());
    for _ in 0..2 {
        let undone = library.undo(&imports, &undo_id).unwrap();
        assert_eq!(undone.settings, done(0, 0));
        assert_eq!(undone.kept_searches, ["Mine now"]);
    }
}

#[test]
fn backup_settings_undo_continues_after_each_kind_of_failure() {
    let (library, backup) = with_settings();
    library.clear();
    library.tag("a.stl", "mine");
    let before = (library.all_items(), library.stored());
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    let undo_id = result.undo_id.unwrap();
    let undo_failing = || {
        undo_backup_import_domain(&library.state, &imports, "library", &undo_id, |_, _, _| {
            Err("full".into())
        })
        .unwrap()
    };
    let stopped = undo_failing();
    assert_eq!(stopped.settings, LEFT);
    assert_eq!(stopped.not_undone.len(), 1);
    assert_eq!(library.stored().0.len(), 2);

    library.break_settings(true);
    let stopped = library.undo(&imports, &undo_id).unwrap();
    assert_eq!(stopped.settings, LEFT);
    assert_eq!((stopped.undone.len(), stopped.not_undone.len()), (1, 0));
    assert!(stopped.error.is_some());

    library.break_settings(false);
    let finished = library.undo(&imports, &undo_id).unwrap();
    assert_eq!(finished.settings, done(2, 1));
    assert_eq!(finished.error, None);
    assert_eq!((library.all_items(), library.stored()), before);
    assert!(library.undo(&imports, &undo_id).is_err());
}

#[test]
fn backup_settings_refuse_a_preview_from_before_a_new_search() {
    let (library, backup) = with_settings();
    library.clear();
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    library.save("library", "Red", "just now");
    let error = library
        .apply(&imports, &preview.keep.preview_id)
        .unwrap_err();
    assert!(error.message.contains("changed since the preview"));
    assert_eq!(library.stored().0, named(&[("Red", "just now")]));
}

#[test]
fn backup_settings_import_keeps_a_search_this_version_cannot_read() {
    let (library, backup) = with_settings();
    library.clear();
    let later = json!({"libraryId": "library", "name": "From later"});
    library.settings(|inner| inner.unreadable_searches.push(later.clone()));
    library.import(&backup, ImportMode::Replace);
    let text = fs::read_to_string(library.temporary.path().join("settings.json")).unwrap();
    let settings: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert!(settings["savedSearches"]
        .as_array()
        .unwrap()
        .contains(&later));
}

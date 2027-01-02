//! Tag colors, favorite folders and groups with one tag per item in a backup: `docs/design/backup-looks.md`.
use super::super::backup_looks::*;
use super::*;
use crate::{
    favorite_folders::FavoriteStore, single_groups::SingleGroupStore, tag_colors::TagColorStore,
};

/// What the page compares with; `backupLooks.test.ts` reads the same file.
const SAMPLE: &str = include_str!("../../fixtures/backup-looks.json");

fn stores(data: &Path) -> (TagColorStore, FavoriteStore, SingleGroupStore) {
    (
        TagColorStore::new(data),
        FavoriteStore::new(data),
        SingleGroupStore::new(data),
    )
}

fn export(library: &Library, data: &Path) -> (ExportResult, PathBuf) {
    let (colors, favorites, groups) = stores(data);
    let folder = fs::canonicalize(library.temporary.path()).unwrap();
    let path = folder.join(format!("backup-{}.json", Uuid::new_v4()));
    let looks = || ExportedLooks::of(&colors, &favorites, &groups, "library");
    let result = export_with_picker(&library.state, "library", looks, || Ok(Some(path.clone())));
    (result.unwrap().unwrap(), path)
}

#[test]
fn backup_looks_hold_only_this_library_and_reach_the_preview_unchanged() {
    let library = library(&["a.stl", "sub/"]);
    let data = tempdir().unwrap();
    let sample: serde_json::Value = serde_json::from_str(SAMPLE).unwrap();
    for (file, field, own, other) in [
        (
            "tag-colors.json",
            "colors",
            &sample["tagColors"],
            json!({"hidden": "red"}),
        ),
        (
            "favorites.json",
            "folders",
            &sample["favoriteFolders"],
            json!(["hidden"]),
        ),
        (
            "single-groups.json",
            "groups",
            &sample["singleGroups"],
            json!(["hidden:"]),
        ),
    ] {
        let content = json!({"version": 1, field: {"library": own, "other": other}});
        fs::write(data.path().join(file), content.to_string()).unwrap();
    }
    let (result, path) = export(&library, data.path());
    assert_eq!(result.not_included, Vec::<String>::new());
    let text = fs::read_to_string(&path).unwrap();
    assert!(!text.contains("hidden"));
    let backup: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(backup["backupVersion"], 1);
    for field in ["tagColors", "favoriteFolders", "singleGroups"] {
        assert_eq!(backup[field], sample[field]);
    }
    let preview = library.preview(&ImportState::default(), &path);
    assert_eq!(serde_json::to_value(preview.looks).unwrap(), sample);
}

#[test]
fn backup_looks_that_cannot_be_read_are_named_and_the_backup_is_made() {
    let library = library(&["a.stl"]);
    let data = tempdir().unwrap();
    fs::write(data.path().join("tag-colors.json"), "{").unwrap();
    let (result, path) = export(&library, data.path());
    assert_eq!(result.not_included, ["tag colors"]);
    assert!(read(&path).is_ok());
    fs::write(data.path().join("favorites.json"), "{").unwrap();
    fs::write(data.path().join("single-groups.json"), "{").unwrap();
    let (result, _) = export(&library, data.path());
    assert_eq!(
        result.not_included,
        [
            "tag colors",
            "favorite folders",
            "groups with one tag per item"
        ]
    );
}

#[test]
fn backup_looks_of_another_type_or_an_older_backup_count_as_none() {
    let library = library(&["a.stl"]);
    let mut backup = backup_json(json!([]));
    let looks =
        |backup: &serde_json::Value| read(&library.file(&backup.to_string())).unwrap().looks;
    assert_eq!(looks(&backup), BackupLooks::default());
    backup["tagColors"] = json!(["red"]);
    backup["favoriteFolders"] = json!({"a": 1});
    backup["singleGroups"] = json!("status:");
    assert_eq!(looks(&backup), BackupLooks::default());
    backup["tagColors"] = json!({"a": "red", "b": 4});
    backup["favoriteFolders"] = json!(["Models", null]);
    backup["singleGroups"] = json!(["status:", 1]);
    assert_eq!(
        looks(&backup),
        BackupLooks {
            tag_colors: BTreeMap::from([("a".to_string(), "red".to_string())]),
            favorite_folders: vec!["Models".into()],
            single_groups: vec!["status:".into()],
        }
    );
}

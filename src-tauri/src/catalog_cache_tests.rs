use super::*;
use tempfile::tempdir;

fn row(path: &str) -> Asset {
    Asset {
        id: format!("path:{path}"),
        name: path.rsplit('/').next().unwrap().into(),
        relative_path: path.into(),
        kind: "file".into(),
        extension: Some("stl".into()),
        modified_at: Some("2026-12-15T00:00:00.000Z".into()),
        size_bytes: Some(10),
        tags: vec!["status:printed".into()],
        status: "ready".into(),
        notes: Some("note".into()),
        metadata_id: None,
        metadata_state: "none".into(),
        metadata_revision: "rev".into(),
    }
}

fn result(library: &str, paths: &[&str]) -> ScanResult {
    ScanResult {
        library_id: library.into(),
        scan_id: "scan".into(),
        assets: paths.iter().map(|path| row(path)).collect(),
        issues: vec![ScanIssue {
            message: "Could not read directory".into(),
            path: "Private".into(),
            details: "denied".into(),
        }],
        scanned_at: "2026-12-15T09:00:00.000Z".into(),
        catalog_token: "token".into(),
    }
}

#[test]
fn a_saved_catalog_comes_back_with_its_rows_issues_and_time() {
    let dir = tempdir().unwrap();
    let cache = CatalogCache::new(dir.path());
    let saved = result("lib", &["a.stl", "Folder/b.stl"]);
    cache.save(1, "/Volumes/Library", &saved);
    let loaded = cache.load("lib", "/Volumes/Library").unwrap();
    assert_eq!(loaded.library_id, "lib");
    assert_eq!(loaded.scanned_at, saved.scanned_at);
    assert_eq!(loaded.assets, saved.assets);
    assert_eq!(loaded.issues, saved.issues);
}

#[test]
fn nothing_is_shown_for_another_library_another_root_or_no_file() {
    let dir = tempdir().unwrap();
    let cache = CatalogCache::new(dir.path());
    assert!(cache.load("lib", "/root").is_none());
    cache.save(1, "/root", &result("lib", &["a.stl"]));
    assert!(cache.load("lib", "/other-root").is_none());
    assert!(cache.load("other", "/root").is_none());
    assert!(cache.load("lib", "/root").is_some());
}

#[test]
fn a_damaged_file_or_another_version_counts_as_none() {
    let dir = tempdir().unwrap();
    let cache = CatalogCache::new(dir.path());
    cache.save(1, "/root", &result("lib", &["a.stl"]));
    let file = cache.file_for("lib");
    fs::write(&file, b"{ not json").unwrap();
    assert!(cache.load("lib", "/root").is_none());
    let mut value: serde_json::Value = serde_json::to_value(SavedFile {
        version: VERSION + 1,
        library_id: "lib".into(),
        root_path: "/root".into(),
        scanned_at: "t".into(),
        assets: Vec::new(),
        issues: Vec::new(),
    })
    .unwrap();
    fs::write(&file, serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(cache.load("lib", "/root").is_none());
    // A file claiming another library is not trusted even under this library's name.
    value["version"] = VERSION.into();
    value["libraryId"] = "intruder".into();
    fs::write(&file, serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(cache.load("lib", "/root").is_none());
}

#[test]
fn an_older_save_never_replaces_a_newer_one() {
    let dir = tempdir().unwrap();
    let cache = CatalogCache::new(dir.path());
    cache.save(2, "/root", &result("lib", &["new.stl"]));
    cache.save(1, "/root", &result("lib", &["old.stl"]));
    let loaded = cache.load("lib", "/root").unwrap();
    assert_eq!(loaded.assets[0].relative_path, "new.stl");
    cache.save(3, "/root", &result("lib", &["newest.stl"]));
    assert_eq!(
        cache.load("lib", "/root").unwrap().assets[0].relative_path,
        "newest.stl"
    );
}

#[test]
fn removing_a_library_deletes_its_file_and_refuses_a_late_save() {
    let dir = tempdir().unwrap();
    let cache = CatalogCache::new(dir.path());
    cache.save(1, "/root", &result("lib", &["a.stl"]));
    cache.save(1, "/root", &result("keep", &["a.stl"]));
    cache.remove("lib");
    assert!(!cache.file_for("lib").exists());
    assert!(cache.load("lib", "/root").is_none());
    cache.save(9, "/root", &result("lib", &["late.stl"]));
    assert!(cache.load("lib", "/root").is_none());
    assert!(cache.load("keep", "/root").is_some());
}

#[test]
fn files_live_in_the_catalogs_folder_named_by_a_hash_and_leave_no_temporary_file() {
    let dir = tempdir().unwrap();
    let cache = CatalogCache::new(dir.path());
    cache.save(1, "/root", &result("../../escape", &["a.stl"]));
    let names: Vec<String> = fs::read_dir(dir.path().join(FOLDER))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(names.len(), 1);
    let name = &names[0];
    assert!(name.ends_with(".json") && name.len() == 64 + 5, "{name}");
    assert!(name[..64].chars().all(|c| c.is_ascii_hexdigit()));
    assert!(cache.load("../../escape", "/root").is_some());
}

#[test]
fn a_save_that_cannot_be_written_keeps_the_previous_file() {
    let dir = tempdir().unwrap();
    let cache = CatalogCache::new(dir.path());
    cache.save(1, "/root", &result("lib", &["a.stl"]));
    // A folder where the next temporary file would go makes the write fail.
    let blocked = CatalogCache {
        dir: dir.path().join("missing-parent").join(FOLDER),
        writes: Arc::clone(&cache.writes),
    };
    fs::write(dir.path().join("missing-parent"), b"a file, not a folder").unwrap();
    blocked.save(2, "/root", &result("lib", &["b.stl"]));
    assert_eq!(
        cache.load("lib", "/root").unwrap().assets[0].relative_path,
        "a.stl"
    );
    // The failed sequence was not recorded, so the same sequence can still be written.
    cache.save(2, "/root", &result("lib", &["b.stl"]));
    assert_eq!(
        cache.load("lib", "/root").unwrap().assets[0].relative_path,
        "b.stl"
    );
}

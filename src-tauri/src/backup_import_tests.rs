use super::backup_import::*;
use super::backup_settings::*;
use super::milestone5::export_with_picker;
use super::*;
use serde_json::json;
use tempfile::{tempdir, TempDir};

#[path = "backup_looks_tests.rs"]
mod looks_tests;

#[path = "backup_settings_tests.rs"]
mod settings_tests;

#[path = "restore_selected_tests.rs"]
mod restore_tests;

const LIMIT: u64 = 1024 * 1024;

struct Library {
    temporary: TempDir,
    root: PathBuf,
    state: BackendState,
}

/// Creates files and folders (a path ending in `/`), then a registered library around them.
fn library(items: &[&str]) -> Library {
    let temporary = tempdir().unwrap();
    let root = temporary.path().join("library");
    library_at(temporary, root, items)
}

fn library_at(temporary: TempDir, root: PathBuf, items: &[&str]) -> Library {
    fs::create_dir(&root).unwrap();
    let root = fs::canonicalize(root).unwrap();
    for item in items {
        let path = root.join(item);
        if item.ends_with('/') {
            fs::create_dir_all(path).unwrap();
        } else {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, item.as_bytes()).unwrap();
        }
    }
    let state = BackendState::load(temporary.path().join("settings.json")).unwrap();
    state
        .mutate(|inner| {
            inner.libraries.push(LibrarySummary {
                id: "library".into(),
                name: "Models".into(),
                root_path: root.to_str().unwrap().into(),
                asset_count: 0,
                last_scan_at: None,
            });
            inner.active_library_id = Some("library".into());
            Ok(())
        })
        .unwrap();
    Library {
        temporary,
        root,
        state,
    }
}

fn id(number: u32) -> String {
    format!("00000000-0000-4000-8000-{number:012}")
}

fn entry(number: u32, tags: &[&str], notes: Option<&str>) -> manifest::Entry {
    manifest::Entry {
        id: id(number),
        tags: tags.iter().map(|tag| tag.to_string()).collect(),
        notes: notes.map(str::to_string),
        extra: BTreeMap::new(),
    }
}

fn with_extra(mut entry: manifest::Entry, fields: &[(&str, i64)]) -> manifest::Entry {
    entry.extra = fields
        .iter()
        .map(|(key, value)| (key.to_string(), json!(value)))
        .collect();
    entry
}

impl Library {
    fn sidecar(&self, folder: &str) -> PathBuf {
        self.root.join(folder).join(manifest::MANIFEST_NAME)
    }

    fn write(&self, folder: &str, items: &[(&str, manifest::Entry)]) {
        let mut metadata = manifest::Manifest::empty();
        metadata.updated_at = "2026-01-01T00:00:00.000Z".into();
        metadata.extra.insert("unknown".into(), json!(42));
        metadata.items = items
            .iter()
            .map(|(key, entry)| (key.to_string(), entry.clone()))
            .collect();
        fs::write(self.sidecar(folder), metadata.serialize().unwrap()).unwrap();
    }

    fn items(&self, folder: &str) -> BTreeMap<String, manifest::Entry> {
        match manifest::read(&self.root.join(folder)) {
            manifest::ReadManifest::Valid { manifest, .. } => manifest.items,
            manifest::ReadManifest::Missing => BTreeMap::new(),
            blocked => panic!("{blocked:?}"),
        }
    }

    fn export(&self) -> PathBuf {
        let folder = fs::canonicalize(self.temporary.path()).unwrap();
        let path = folder.join(format!("backup-{}.json", Uuid::new_v4()));
        export_with_picker(&self.state, "library", Default::default, || {
            Ok(Some(path.clone()))
        })
        .unwrap()
        .unwrap();
        path
    }

    fn file(&self, content: &str) -> PathBuf {
        let path = self
            .temporary
            .path()
            .join(format!("file-{}.json", Uuid::new_v4()));
        fs::write(&path, content).unwrap();
        path
    }
}

fn read(path: &Path) -> CommandResult<BackupFile> {
    read_backup(path, LIMIT, &|| false)
}

fn backup_json(manifests: serde_json::Value) -> serde_json::Value {
    json!({
        "backupVersion": 1, "exportedAt": "2026-12-23T10:00:00.000Z",
        "library": {"id": "library", "name": "Models", "rootPath": "/models", "assetCount": 0, "lastScanAt": null},
        "assets": [], "issues": [], "manifests": manifests,
    })
}

fn valid_manifest(path: &str, items: serde_json::Value) -> serde_json::Value {
    json!({
        "path": path, "state": "valid", "rawBytes": [1, 2, 3], "error": null,
        "metadata": {"schemaVersion": 1, "updatedAt": "2026-12-23T10:00:00.000Z", "items": items},
    })
}

#[test]
fn backup_read_returns_a_real_export() {
    let library = library(&["a.stl", "sub/b.stl", "sub/deep/"]);
    library.write(
        ".",
        &[
            (".", entry(1, &["root"], None)),
            (
                "a.stl",
                with_extra(entry(2, &["red"], Some("note")), &[("future", 7)]),
            ),
            ("gone.stl", entry(3, &["old"], None)),
            ("sub", entry(4, &["held by parent"], None)),
        ],
    );
    library.write("sub", &[("b.stl", entry(5, &["blue"], None))]);
    fs::write(library.sidecar("sub/deep"), b"{broken").unwrap();
    let backup = read(&library.export()).unwrap();
    assert_eq!(backup.library_id, "library");
    assert_eq!(backup.library_name, "Models");
    assert_eq!(backup.root_path, library.root.to_str().unwrap());
    assert!(DateTime::parse_from_rfc3339(&backup.exported_at).is_ok());
    let found: Vec<_> = backup
        .entries
        .iter()
        .map(|item| {
            (
                item.path.as_str(),
                item.kind.as_deref(),
                item.entry.id.clone(),
            )
        })
        .collect();
    assert_eq!(
        found,
        [
            (".", Some("folder"), id(1)),
            ("a.stl", Some("file"), id(2)),
            ("gone.stl", None, id(3)),
            ("sub", Some("folder"), id(4)),
            ("sub/b.stl", Some("file"), id(5)),
        ]
    );
    assert_eq!(backup.entries[1].entry.notes.as_deref(), Some("note"));
    assert_eq!(backup.entries[1].entry.extra["future"], 7);
    assert_eq!(backup.unreadable.len(), 1);
    assert_eq!(backup.unreadable[0].0, "sub/deep");
}

#[test]
fn backup_read_size_per_tagged_item() {
    let library = library(&[]);
    let count = 5_000u32;
    let mut items = Vec::new();
    for number in 0..count {
        let name = format!("model with a usual name {number:05}.stl");
        fs::write(library.root.join(&name), b"x").unwrap();
        items.push((
            name,
            entry(
                number,
                &["category:animal", "status:printed", "style:flexi"],
                None,
            ),
        ));
    }
    let items: Vec<_> = items
        .iter()
        .map(|(name, entry)| (name.as_str(), entry.clone()))
        .collect();
    library.write(".", &items);
    let path = library.export();
    let size = fs::metadata(&path).unwrap().len();
    println!("backup bytes per tagged item: {}", size / u64::from(count));
    let backup = read_backup(&path, MAX_BACKUP_BYTES, &|| false).unwrap();
    assert_eq!(backup.entries.len(), count as usize);
}

#[test]
fn backup_read_refuses_other_files() {
    let library = library(&[]);
    for content in [
        "",
        "not json",
        "[]",
        "{}",
        r#"{"backupVersion":1}"#,
        r#"{"backupVersion":"1"}"#,
    ] {
        let error = read(&library.file(content)).unwrap_err();
        assert_eq!(
            error.message, "This file is not a metadata backup from this app",
            "{content}"
        );
    }
}

#[test]
fn backup_read_names_a_newer_version_even_when_its_shape_differs() {
    let library = library(&[]);
    let mut newer = backup_json(json!([]));
    newer["backupVersion"] = json!(2);
    for content in [
        newer.to_string(),
        r#"{"entries":[],"backupVersion":2}"#.into(),
    ] {
        let error = read(&library.file(&content)).unwrap_err();
        assert!(error.message.contains("newer version"), "{}", error.message);
    }
    newer["backupVersion"] = json!(0);
    let error = read(&library.file(&newer.to_string())).unwrap_err();
    assert_eq!(error.message, "Unknown backup version 0");
}

#[test]
fn backup_read_refuses_a_file_over_the_limit() {
    let library = library(&[]);
    let path = library.file(&backup_json(json!([])).to_string());
    let size = fs::metadata(&path).unwrap().len();
    assert!(read_backup(&path, size, &|| false).is_ok());
    let error = read_backup(&path, size - 1, &|| false).unwrap_err();
    assert_eq!(error.message, "The backup is larger than 1 GiB");
}

#[test]
fn backup_read_refuses_a_folder_and_a_missing_file() {
    let library = library(&[]);
    assert!(read(&library.root)
        .unwrap_err()
        .message
        .contains("regular file"));
    assert!(read(&library.root.join("none.json"))
        .unwrap_err()
        .message
        .contains("Could not read"));
}

#[cfg(unix)]
#[test]
fn backup_read_refuses_a_link() {
    let library = library(&[]);
    let path = library.file(&backup_json(json!([])).to_string());
    let link = library.temporary.path().join("link.json");
    std::os::unix::fs::symlink(path, &link).unwrap();
    assert!(read(&link).unwrap_err().message.contains("regular file"));
}

#[test]
fn backup_read_stops_when_cancelled() {
    let library = library(&[]);
    let path = library.file(&backup_json(json!([])).to_string());
    assert!(read_backup(&path, LIMIT, &|| true).is_err());
}

#[test]
fn backup_read_refuses_bad_folder_paths() {
    let library = library(&[]);
    for path in [
        "/abs/.asset-tags.json",
        "../.asset-tags.json",
        "a/../.asset-tags.json",
        "a//.asset-tags.json",
        "./.asset-tags.json",
        "a/other.json",
        "a.asset-tags.json",
        "",
    ] {
        let backup = backup_json(json!([valid_manifest(path, json!({}))]));
        let error = read(&library.file(&backup.to_string())).unwrap_err();
        assert_eq!(error.message, "The backup is damaged", "{path}");
    }
}

#[test]
fn backup_read_accepts_folder_names_macos_allows() {
    let library = library(&[]);
    let items = json!({"x.stl": {"id": id(1), "tags": []}});
    let backup = backup_json(json!([valid_manifest("a:b/c\\d/.asset-tags.json", items)]));
    let backup = read(&library.file(&backup.to_string())).unwrap();
    assert_eq!(backup.entries[0].path, "a:b/c\\d/x.stl");
}

#[test]
fn backup_read_refuses_the_same_folder_twice() {
    let library = library(&[]);
    let one = valid_manifest("a/.asset-tags.json", json!({}));
    let backup = backup_json(json!([one, one]));
    let error = read(&library.file(&backup.to_string())).unwrap_err();
    assert_eq!(error.message, "The backup is damaged");
}

#[test]
fn backup_read_checks_metadata_like_a_sidecar() {
    let library = library(&[]);
    for items in [
        json!({"a": {"id": "not a uuid", "tags": []}}),
        json!({"a": {"id": id(1), "tags": [" "]}}),
        json!({"a": {"id": id(1), "tags": [], "notes": null}}),
        json!({"../a": {"id": id(1), "tags": []}}),
    ] {
        let good = valid_manifest(
            ".asset-tags.json",
            json!({"b": {"id": id(2), "tags": ["t"]}}),
        );
        let backup = backup_json(json!([valid_manifest("bad/.asset-tags.json", items), good]));
        let backup = read(&library.file(&backup.to_string())).unwrap();
        assert_eq!(backup.entries.len(), 1);
        assert_eq!(backup.unreadable[0].0, "bad");
    }
}

#[test]
fn backup_read_refuses_a_duplicate_key_in_metadata() {
    let library = library(&[]);
    let item = json!({"id": id(1), "tags": []}).to_string();
    let content = backup_json(json!([valid_manifest(".asset-tags.json", json!("ITEMS"))]))
        .to_string()
        .replace("\"ITEMS\"", &format!("{{\"a\":{item},\"a\":{item}}}"));
    let backup = read(&library.file(&content)).unwrap();
    assert!(backup.entries.is_empty());
    assert!(backup.unreadable[0].1.contains("Duplicate JSON key"));
}

fn backup_of(entries: &[(&str, Option<&str>, manifest::Entry)]) -> BackupFile {
    BackupFile {
        library_id: "library".into(),
        library_name: "Models".into(),
        root_path: "/models".into(),
        exported_at: "2026-12-23T10:00:00.000Z".into(),
        entries: entries
            .iter()
            .map(|(path, kind, entry)| BackupEntry {
                path: path.to_string(),
                kind: kind.map(str::to_string),
                entry: entry.clone(),
            })
            .collect(),
        unreadable: Vec::new(),
        extras: BTreeMap::new(),
        settings: BackupSettings::default(),
        looks: Default::default(),
    }
}

const FILE: Option<&str> = Some("file");
const FOLDER: Option<&str> = Some("folder");

impl Library {
    fn plan(&self, backup: &BackupFile) -> (Vec<Target>, Vec<SkippedEntry>) {
        let (scan, observed) =
            scan_tree_observed(&self.root, "library", "scan", |_| {}, || false).unwrap();
        match_entries(backup, &LibraryView::new(&scan, &observed))
    }

    /// The single target's path, sidecar folder and key.
    fn target(&self, backup: &BackupFile) -> (String, String, String) {
        let (targets, skipped) = self.plan(backup);
        assert!(skipped.is_empty(), "{skipped:?}");
        assert_eq!(targets.len(), 1);
        (
            targets[0].path.clone(),
            targets[0].folder.clone(),
            targets[0].key.clone(),
        )
    }

    fn skips(&self, backup: &BackupFile) -> Vec<(String, SkipReason)> {
        self.plan(backup)
            .1
            .into_iter()
            .map(|entry| (entry.path, entry.reason))
            .collect()
    }
}

fn at(path: &str, folder: &str, key: &str) -> (String, String, String) {
    (path.into(), folder.into(), key.into())
}

#[test]
fn backup_plan_finds_an_item_by_path_when_no_sidecar_is_left() {
    let library = library(&["a.stl", "sub/b.stl"]);
    let one = |path, kind, number| backup_of(&[(path, kind, entry(number, &["t"], None))]);
    assert_eq!(
        library.target(&one("a.stl", FILE, 1)),
        at("a.stl", ".", "a.stl")
    );
    assert_eq!(
        library.target(&one("sub/b.stl", FILE, 1)),
        at("sub/b.stl", "sub", "b.stl")
    );
    assert_eq!(
        library.target(&one("sub", FOLDER, 1)),
        at("sub", "sub", ".")
    );
    assert_eq!(library.target(&one(".", FOLDER, 1)), at(".", ".", "."));
}

#[test]
fn backup_plan_follows_a_renamed_and_a_moved_file_by_id() {
    let library = library(&["new name.stl", "sub/moved.stl", "old.stl"]);
    library.write(".", &[("new name.stl", entry(1, &["now"], None))]);
    library.write("sub", &[("moved.stl", entry(2, &[], None))]);
    // Another file has the old name now. It is not the one in the backup.
    let backup = backup_of(&[("old.stl", FILE, entry(1, &["t"], None))]);
    assert_eq!(
        library.target(&backup),
        at("new name.stl", ".", "new name.stl")
    );
    let backup = backup_of(&[("moved.stl", FILE, entry(2, &["t"], None))]);
    assert_eq!(
        library.target(&backup),
        at("sub/moved.stl", "sub", "moved.stl")
    );
}

#[test]
fn backup_plan_follows_two_files_that_swapped_names() {
    let library = library(&["a.stl", "b.stl"]);
    library.write(
        ".",
        &[
            ("a.stl", entry(2, &[], None)),
            ("b.stl", entry(1, &[], None)),
        ],
    );
    let backup = backup_of(&[
        ("a.stl", FILE, entry(1, &["one"], None)),
        ("b.stl", FILE, entry(2, &["two"], None)),
    ]);
    let (targets, skipped) = library.plan(&backup);
    assert!(skipped.is_empty());
    assert_eq!(targets[0].path, "a.stl");
    assert_eq!(targets[0].backup.tags, ["two"]);
    assert_eq!(targets[1].backup.tags, ["one"]);
}

#[test]
fn backup_plan_compares_ids_without_regard_to_case() {
    let library = library(&["new.stl"]);
    let mut current = entry(1, &[], None);
    current.id = "ABCDEF00-0000-4000-8000-000000000001".into();
    let mut saved = current.clone();
    saved.id = saved.id.to_lowercase();
    library.write(".", &[("new.stl", current)]);
    let backup = backup_of(&[("old.stl", FILE, saved)]);
    assert_eq!(library.target(&backup).0, "new.stl");
}

#[test]
fn backup_plan_keeps_a_folder_entry_where_the_library_has_it() {
    let library = library(&["held/", "own/"]);
    library.write(".", &[("held", entry(1, &["t"], None))]);
    library.write("own", &[(".", entry(2, &["t"], None))]);
    let backup = |path, number| backup_of(&[(path, FOLDER, entry(number, &["new"], None))]);
    assert_eq!(library.target(&backup("held", 1)), at("held", ".", "held"));
    assert_eq!(library.target(&backup("held", 9)), at("held", ".", "held"));
    assert_eq!(library.target(&backup("own", 2)), at("own", "own", "."));
}

#[test]
fn backup_plan_accepts_either_kind_for_an_item_that_was_missing() {
    let library = library(&["a.stl", "sub/"]);
    let backup = |path| backup_of(&[(path, None, entry(1, &["t"], None))]);
    assert_eq!(library.target(&backup("a.stl")).0, "a.stl");
    assert_eq!(library.target(&backup("sub")).0, "sub");
}

#[test]
fn backup_plan_skips_what_is_not_in_the_library() {
    let library = library(&["a.stl"]);
    let backup = backup_of(&[
        ("A.stl", FILE, entry(1, &["t"], None)),
        ("gone/b.stl", FILE, entry(2, &["t"], None)),
    ]);
    assert_eq!(
        library.skips(&backup),
        [
            ("A.stl".into(), SkipReason::NotFound),
            ("gone/b.stl".into(), SkipReason::NotFound)
        ]
    );
}

#[test]
fn backup_plan_skips_a_name_in_another_unicode_form() {
    let library = library(&["caf\u{e9}.stl"]);
    let (scan, _) = scan_tree_observed(&library.root, "library", "s", |_| {}, || false).unwrap();
    let stored = &scan
        .assets
        .iter()
        .find(|asset| asset.kind == "file")
        .unwrap()
        .relative_path;
    let other = if stored == "caf\u{e9}.stl" {
        "cafe\u{301}.stl"
    } else {
        "caf\u{e9}.stl"
    };
    let backup = backup_of(&[(other, FILE, entry(1, &["t"], None))]);
    assert_eq!(
        library.skips(&backup),
        [(other.into(), SkipReason::NotFound)]
    );
}

#[test]
fn backup_plan_skips_an_item_whose_file_is_missing() {
    let library = library(&["a.stl"]);
    library.write(".", &[("gone.stl", entry(1, &["t"], None))]);
    // The file at the old path is another one, so the entry doesn't go there.
    let backup = backup_of(&[("a.stl", FILE, entry(1, &["t"], None))]);
    assert_eq!(
        library.skips(&backup),
        [("a.stl".into(), SkipReason::Missing)]
    );
}

#[test]
fn backup_plan_skips_duplicate_ids() {
    let library = library(&["a.stl", "b.stl", "c.stl", "sub/d.stl"]);
    library.write(".", &[("a.stl", entry(1, &[], None))]);
    library.write("sub", &[("d.stl", entry(1, &[], None))]);
    let backup = backup_of(&[
        ("a.stl", FILE, entry(1, &["t"], None)),
        ("b.stl", FILE, entry(2, &["t"], None)),
        ("c.stl", FILE, entry(2, &["t"], None)),
    ]);
    assert_eq!(
        library.skips(&backup),
        [
            ("a.stl".into(), SkipReason::DuplicateInLibrary),
            ("b.stl".into(), SkipReason::DuplicateInBackup),
            ("c.stl".into(), SkipReason::DuplicateInBackup)
        ]
    );
}

#[test]
fn backup_plan_skips_a_file_where_a_folder_was() {
    let library = library(&["thing"]);
    let backup = backup_of(&[("thing", FOLDER, entry(1, &["t"], None))]);
    assert_eq!(
        library.skips(&backup),
        [("thing".into(), SkipReason::KindChanged)]
    );
}

#[test]
fn backup_plan_skips_blocked_metadata() {
    let library = library(&["bad/a.stl", "both/"]);
    fs::write(library.sidecar("bad"), b"{broken").unwrap();
    library.write(".", &[("both", entry(1, &[], None))]);
    library.write("both", &[(".", entry(2, &[], None))]);
    let backup = backup_of(&[
        ("bad", FOLDER, entry(7, &["t"], None)),
        ("bad/a.stl", FILE, entry(8, &["t"], None)),
        ("both", FOLDER, entry(9, &["t"], None)),
    ]);
    let skips = library.skips(&backup);
    assert_eq!(skips.len(), 3);
    assert!(skips
        .iter()
        .all(|(_, reason)| *reason == SkipReason::Blocked));
}

#[test]
fn backup_plan_skips_items_whose_sidecar_is_online_only() {
    let library = library(&["cloud/a.stl"]);
    fs::write(library.root.join("cloud/..asset-tags.json.icloud"), b"").unwrap();
    let backup = backup_of(&[
        ("cloud", FOLDER, entry(2, &["t"], None)),
        ("cloud/a.stl", FILE, entry(1, &["t"], None)),
    ]);
    assert_eq!(
        library.skips(&backup),
        [
            ("cloud".into(), SkipReason::Blocked),
            ("cloud/a.stl".into(), SkipReason::Blocked)
        ]
    );
}

#[cfg(unix)]
#[test]
fn backup_plan_does_not_call_items_of_an_unreadable_folder_gone() {
    use std::os::unix::fs::PermissionsExt;
    let library = library(&["locked/deep/a.stl", "a.stl"]);
    let backup = backup_of(&[
        ("locked/deep/a.stl", FILE, entry(1, &["t"], None)),
        ("gone.stl", FILE, entry(2, &["t"], None)),
    ]);
    let locked = library.root.join("locked");
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
    let (_, skipped) = library.plan(&backup);
    let preview = library.preview(
        &ImportState::default(),
        &library.file(&backup_json(json!([])).to_string()),
    );
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(skipped[0].path, "gone.stl");
    assert_eq!(skipped[0].reason, SkipReason::NotFound);
    assert_eq!(skipped[1].path, "locked/deep/a.stl");
    assert_eq!(skipped[1].reason, SkipReason::FolderNotRead);
    assert_eq!(skipped[1].details.as_deref(), Some("locked"));
    assert_eq!(preview.unread_folders, ["locked"]);
}

#[test]
fn backup_apply_preview_names_folders_whose_metadata_it_could_not_read() {
    let library = library(&["bad/a.stl", "good/b.stl"]);
    fs::write(library.sidecar("bad"), b"{").unwrap();
    library.write("good", &[]);
    let backup = library.file(&backup_json(json!([])).to_string());
    let preview = library.preview(&ImportState::default(), &backup);
    assert_eq!(preview.unread_folders, ["bad"]);
}

#[test]
fn backup_apply_brings_back_unknown_fields_of_a_lost_sidecar_itself() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub/deep")).unwrap();
    library.import(&backup, ImportMode::Keep);
    let manifest::ReadManifest::Valid { manifest, .. } =
        manifest::read(&library.root.join("sub/deep"))
    else {
        panic!("not written");
    };
    assert_eq!(manifest.extra["unknown"], json!(42));
}

/// Run like `accented_names_on_an_exfat_drive_are_scanned_and_edited`.
#[test]
#[ignore = "needs an exFAT or FAT drive"]
fn backup_apply_finds_accented_names_on_an_exfat_drive() {
    let volume = std::env::var("TAM_OTHER_VOLUME").unwrap();
    let drive = tempfile::tempdir_in(volume).unwrap();
    let (folder, file) = ("r\u{1ed3}ng", "r\u{1ed3}ng/th\u{1ebf}.stl");
    let library = library_at(tempdir().unwrap(), drive.path().join("library"), &[file]);
    library.write(folder, &[("th\u{1ebf}.stl", entry(1, &["t"], Some("n")))]);
    let backup = library.export();
    fs::remove_file(library.sidecar(folder)).unwrap();
    library.import(&backup, ImportMode::Keep);
    let manifest::ReadManifest::Valid { manifest, .. } = manifest::read(&library.root.join(folder))
    else {
        panic!("not written");
    };
    assert_eq!(manifest.items["th\u{1ebf}.stl"].tags, ["t"]);
}

#[test]
fn backup_read_says_when_a_backup_is_cut_off() {
    let library = library(&["a.stl"]);
    library.write(".", &[("a.stl", entry(1, &["t"], None))]);
    let whole = fs::read_to_string(library.export()).unwrap();
    let error = read(&library.file(&whole[..whole.len() / 2])).unwrap_err();
    assert!(error.message.contains("incomplete"), "{}", error.message);
}

#[test]
fn backup_plan_prefers_the_id_when_two_entries_want_one_item() {
    let library = library(&["a.stl"]);
    library.write(".", &[("a.stl", entry(1, &[], None))]);
    // Entry 1 was renamed to the path entry 2 had.
    let backup = backup_of(&[
        ("a.stl", FILE, entry(2, &["by path"], None)),
        ("old.stl", FILE, entry(1, &["by id"], None)),
    ]);
    let (targets, skipped) = library.plan(&backup);
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].backup.tags, ["by id"]);
    assert_eq!(skipped[0].path, "a.stl");
    assert_eq!(skipped[0].reason, SkipReason::SameTarget);
}

#[test]
fn backup_plan_skips_both_when_two_entries_fit_equally() {
    // A folder described by its parent and by itself at export time.
    let library = library(&["sub/"]);
    let backup = backup_of(&[
        ("sub", FOLDER, entry(1, &["parent"], None)),
        ("sub", FOLDER, entry(2, &["own"], None)),
    ]);
    let skips = library.skips(&backup);
    assert_eq!(skips.len(), 2);
    assert!(skips
        .iter()
        .all(|(_, reason)| *reason == SkipReason::SameTarget));
}

#[test]
fn backup_plan_lists_unreadable_folders_with_the_error() {
    let library = library(&[]);
    let mut backup = backup_of(&[]);
    backup.unreadable.push(("bad".into(), "broken".into()));
    let (_, skipped) = library.plan(&backup);
    assert_eq!(skipped[0].reason, SkipReason::UnreadableInBackup);
    assert_eq!(skipped[0].details.as_deref(), Some("broken"));
}

const MODES: [ImportMode; 2] = [ImportMode::Keep, ImportMode::Replace];

#[test]
fn backup_plan_combine_takes_the_whole_entry_when_there_is_none() {
    let saved = with_extra(entry(1, &[" Red ", "red"], Some("note")), &[("x", 1)]);
    for mode in MODES {
        let next = combine(None, &saved, mode).unwrap();
        assert_eq!(
            next,
            with_extra(entry(1, &["red"], Some("note")), &[("x", 1)])
        );
    }
}

#[test]
fn backup_plan_combine_keeps_the_current_id() {
    for mode in MODES {
        let next = combine(Some(&entry(1, &[], None)), &entry(2, &["t"], None), mode).unwrap();
        assert_eq!(next.id, id(1));
    }
}

#[test]
fn backup_plan_combine_tags() {
    let current = entry(1, &["b", "mine"], None);
    let saved = entry(1, &["A", "b"], None);
    let tags = |mode| combine(Some(&current), &saved, mode).unwrap().tags;
    assert_eq!(tags(ImportMode::Keep), ["a", "b", "mine"]);
    assert_eq!(tags(ImportMode::Replace), ["a", "b"]);
}

#[test]
fn backup_plan_combine_notes() {
    let notes = |current: Option<&str>, saved: Option<&str>, mode| {
        combine(
            Some(&entry(1, &[], current)),
            &entry(1, &["t"], saved),
            mode,
        )
        .unwrap()
        .notes
    };
    assert_eq!(
        notes(Some("mine"), Some("old"), ImportMode::Keep).as_deref(),
        Some("mine")
    );
    assert_eq!(
        notes(None, Some("old"), ImportMode::Keep).as_deref(),
        Some("old")
    );
    assert_eq!(
        notes(Some(""), Some("old"), ImportMode::Keep).as_deref(),
        Some("old")
    );
    assert_eq!(
        notes(Some("mine"), Some("old"), ImportMode::Replace).as_deref(),
        Some("old")
    );
    assert_eq!(notes(Some("mine"), None, ImportMode::Replace), None);
    assert_eq!(
        notes(Some("mine"), None, ImportMode::Keep).as_deref(),
        Some("mine")
    );
}

#[test]
fn backup_plan_combine_unknown_fields() {
    let current = with_extra(entry(1, &[], None), &[("both", 1), ("mine", 2)]);
    let saved = with_extra(entry(1, &[], None), &[("both", 10), ("theirs", 3)]);
    let extra = |mode| combine(Some(&current), &saved, mode).unwrap().extra;
    let fields = |list: &[(&str, i64)]| with_extra(entry(1, &[], None), list).extra;
    assert_eq!(
        extra(ImportMode::Keep),
        fields(&[("both", 1), ("mine", 2), ("theirs", 3)])
    );
    assert_eq!(
        extra(ImportMode::Replace),
        fields(&[("both", 10), ("mine", 2), ("theirs", 3)])
    );
}

#[test]
fn backup_plan_combine_twice_changes_nothing_more() {
    let saved = with_extra(entry(2, &[" Red", "blue"], Some("old")), &[("x", 1)]);
    let currents = [
        None,
        Some(entry(1, &["mine"], None)),
        Some(entry(1, &["mine"], Some("note"))),
        Some(with_extra(entry(1, &[], Some("")), &[("x", 5)])),
    ];
    for mode in MODES {
        for current in &currents {
            let once = combine(current.as_ref(), &saved, mode).unwrap();
            assert_eq!(
                combine(Some(&once), &saved, mode),
                None,
                "{mode:?} {current:?}"
            );
        }
    }
}

#[test]
fn backup_plan_combine_ignores_how_tags_were_typed() {
    let current = entry(1, &[" Red ", "red"], None);
    for mode in MODES {
        assert_eq!(
            combine(Some(&current), &entry(1, &["RED"], None), mode),
            None
        );
    }
}

impl Library {
    fn preview_with(
        &self,
        imports: &ImportState,
        path: &Path,
        on_progress: impl FnMut(ScanProgress),
    ) -> CommandResult<Option<ImportPreviewOutcome>> {
        preview_backup_import_domain(
            &self.state,
            imports,
            "library",
            "import",
            None,
            || Ok(Some(path.to_path_buf())),
            on_progress,
        )
    }

    fn preview(&self, imports: &ImportState, path: &Path) -> ImportPreview {
        match self.preview_with(imports, path, |_| {}).unwrap().unwrap() {
            ImportPreviewOutcome::Ready { preview } => *preview,
            other => panic!("{other:?}"),
        }
    }

    fn apply(&self, imports: &ImportState, preview_id: &str) -> CommandResult<ImportResult> {
        apply_backup_import_domain(
            &self.state,
            imports,
            "library",
            preview_id,
            manifest::write_atomic,
        )
    }

    fn import(&self, path: &Path, mode: ImportMode) -> ImportResult {
        let imports = ImportState::default();
        let preview = self.preview(&imports, path);
        let id = match mode {
            ImportMode::Keep => &preview.keep.preview_id,
            ImportMode::Replace => &preview.replace.preview_id,
        };
        self.apply(&imports, id).unwrap()
    }

    /// Every file under the root with its bytes.
    fn files(&self) -> BTreeMap<String, Vec<u8>> {
        fn walk(root: &Path, dir: &Path, found: &mut BTreeMap<String, Vec<u8>>) {
            for item in fs::read_dir(dir).unwrap() {
                let path = item.unwrap().path();
                if path.is_dir() {
                    walk(root, &path, found);
                } else {
                    let name = path.strip_prefix(root).unwrap().to_str().unwrap();
                    found.insert(name.replace('\\', "/"), fs::read(&path).unwrap());
                }
            }
        }
        let mut found = BTreeMap::new();
        walk(&self.root, &self.root, &mut found);
        found
    }

    fn assets(&self) -> BTreeMap<String, Vec<u8>> {
        let mut files = self.files();
        files.retain(|name, _| !name.ends_with(manifest::MANIFEST_NAME));
        files
    }

    fn generation(&self) -> u64 {
        self.state.inner.lock().unwrap().rename.current_generation()
    }

    fn scan(&self) -> ScanResult {
        let result = scan_tree(&self.root, "library", "scan", |_| {}).unwrap();
        record_edit_snapshot(&mut self.state.inner.lock().unwrap(), &self.root, &result);
        result
    }

    fn tag(&self, path: &str, add: &str) {
        let scan = self.scan();
        let asset = scan
            .assets
            .iter()
            .find(|asset| asset.relative_path == path)
            .unwrap();
        edit_tags_domain(
            &self.state,
            "library",
            &asset.id,
            &asset.metadata_revision,
            &[add.into()],
            &[],
        )
        .unwrap();
    }
}

/// Items with metadata in three sidecars.
fn filled() -> Library {
    let library = library(&["a.stl", "b.stl", "sub/c.stl", "sub/deep/d.stl"]);
    library.write(
        ".",
        &[
            (".", entry(1, &["root"], None)),
            (
                "a.stl",
                with_extra(entry(2, &["red"], Some("note a")), &[("future", 7)]),
            ),
            ("b.stl", entry(3, &["blue", "shape:cube"], None)),
            ("sub", entry(4, &["held"], None)),
        ],
    );
    library.write("sub", &[("c.stl", entry(5, &["green"], Some("note c")))]);
    library.write(
        "sub/deep",
        &[
            (".", entry(6, &["deep"], None)),
            ("d.stl", entry(7, &[], None)),
        ],
    );
    library
}

const FOLDERS: [&str; 3] = [".", "sub", "sub/deep"];

#[test]
fn backup_apply_preview_shows_both_modes_and_changes_nothing() {
    let library = filled();
    let backup = library.export();
    library.tag("a.stl", "mine");
    fs::remove_file(library.sidecar("sub/deep")).unwrap();
    fs::remove_file(library.root.join("b.stl")).unwrap();
    let (files, generation) = (library.files(), library.generation());
    let settings = fs::read(library.temporary.path().join("settings.json")).unwrap();
    let preview = library.preview(&ImportState::default(), &backup);
    assert_eq!(library.files(), files);
    assert_eq!(
        library.generation(),
        generation,
        "rename previews stay valid"
    );
    assert_eq!(
        fs::read(library.temporary.path().join("settings.json")).unwrap(),
        settings
    );
    assert!(library
        .state
        .inner
        .lock()
        .unwrap()
        .scan_cancellations
        .is_empty());

    assert_eq!(preview.backup_name, "Models");
    assert!(!preview.other_library);
    let new: Vec<_> = preview
        .new_items
        .iter()
        .map(|item| item.path.as_str())
        .collect();
    assert_eq!(new, ["sub/deep", "sub/deep/d.stl"]);
    assert!(preview.keep.changed.is_empty());
    assert_eq!(preview.keep.up_to_date, 4);
    assert_eq!(preview.keep.sidecar_count, 1);
    assert_eq!(preview.replace.up_to_date, 3);
    assert_eq!(preview.replace.sidecar_count, 2);
    let changed = &preview.replace.changed[0];
    assert_eq!(changed.path, "a.stl");
    assert_eq!(changed.before.tags, ["mine", "red"]);
    assert_eq!(changed.after.tags, ["red"]);
    assert_eq!(preview.skipped.len(), 1);
    assert_eq!(preview.skipped[0].reason, SkipReason::Missing);
}

#[test]
fn backup_apply_preview_says_when_the_backup_is_of_another_library() {
    let library = library(&["a.stl"]);
    let mut backup = backup_json(json!([]));
    backup["library"]["id"] = json!("other");
    let path = library.file(&backup.to_string());
    assert!(
        library
            .preview(&ImportState::default(), &path)
            .other_library
    );
    // The same folder, registered again.
    backup["library"]["rootPath"] = json!(library.root.to_str().unwrap());
    let path = library.file(&backup.to_string());
    assert!(
        !library
            .preview(&ImportState::default(), &path)
            .other_library
    );
}

#[test]
fn backup_apply_preview_returns_nothing_when_the_picker_is_closed() {
    let library = library(&[]);
    let outcome = preview_backup_import_domain(
        &library.state,
        &ImportState::default(),
        "library",
        "import",
        None,
        || {
            assert!(
                library.state.inner.try_lock().is_ok(),
                "no lock while the picker is open"
            );
            Ok(None)
        },
        |_| panic!("no scan"),
    );
    assert_eq!(outcome.unwrap(), None);
}

#[test]
fn backup_apply_preview_can_be_stopped() {
    let library = filled();
    let backup = library.export();
    let imports = ImportState::default();
    let outcome = library.preview_with(&imports, &backup, |_| {
        assert!(cancel_scan_domain(&library.state, "library", "import").unwrap());
    });
    assert_eq!(outcome.unwrap(), Some(ImportPreviewOutcome::Cancelled));
    assert!(library
        .state
        .inner
        .lock()
        .unwrap()
        .scan_cancellations
        .is_empty());
}

#[test]
fn backup_apply_preview_is_discarded_after_a_change_during_the_scan() {
    let library = filled();
    let backup = library.export();
    let outcome = library.preview_with(&ImportState::default(), &backup, |_| {
        library.state.note_sidecar_written();
    });
    assert_eq!(outcome.unwrap(), Some(ImportPreviewOutcome::Discarded));
    let outcome = library.preview_with(&ImportState::default(), &backup, |_| {
        remove_library_domain(&library.state, "library").unwrap();
    });
    assert_eq!(outcome.unwrap(), Some(ImportPreviewOutcome::Discarded));
}

#[test]
fn backup_apply_brings_back_everything_after_all_sidecars_are_lost() {
    let library = filled();
    let backup = library.export();
    let before: Vec<_> = FOLDERS.iter().map(|folder| library.items(folder)).collect();
    let assets = library.assets();
    for folder in FOLDERS {
        fs::remove_file(library.sidecar(folder)).unwrap();
    }
    let result = library.import(&backup, ImportMode::Keep);
    assert_eq!(result.error, None);
    assert_eq!(result.written.len(), 7);
    let mut root = library.items(".");
    let sub = library.items("sub");
    // The folder's entry was held by the parent. A new one goes to the folder itself.
    assert_eq!(sub["."], before[0]["sub"]);
    assert_eq!(sub["c.stl"], before[1]["c.stl"]);
    root.insert("sub".into(), sub["."].clone());
    assert_eq!(root, before[0]);
    assert_eq!(library.items("sub/deep"), before[2]);
    assert_eq!(library.assets(), assets);
}

#[test]
fn backup_apply_replace_undoes_a_bulk_edit() {
    let library = filled();
    let before: Vec<_> = FOLDERS.iter().map(|folder| library.items(folder)).collect();
    let backup = library.export();
    for path in ["a.stl", "b.stl", "sub/c.stl"] {
        library.tag(path, "wrong");
    }
    let result = library.import(&backup, ImportMode::Replace);
    assert_eq!(result.written.len(), 3);
    for (folder, items) in FOLDERS.iter().zip(before) {
        assert_eq!(library.items(folder), items);
    }
}

#[test]
fn backup_apply_keep_never_removes_a_tag_or_changes_a_note() {
    let library = filled();
    let backup = library.export();
    library.write(
        ".",
        &[
            ("a.stl", entry(2, &["mine"], Some("my note"))),
            ("b.stl", entry(30, &["other"], None)),
            ("unrelated.stl", entry(40, &["stays"], None)),
        ],
    );
    library.import(&backup, ImportMode::Keep);
    let items = library.items(".");
    assert_eq!(items["a.stl"].tags, ["mine", "red"]);
    assert_eq!(items["a.stl"].notes.as_deref(), Some("my note"));
    assert_eq!(items["a.stl"].extra["future"], 7);
    assert_eq!(items["b.stl"].id, id(30));
    assert_eq!(items["b.stl"].tags, ["blue", "other", "shape:cube"]);
    assert_eq!(items["unrelated.stl"], entry(40, &["stays"], None));
    let manifest::ReadManifest::Valid { manifest, .. } = manifest::read(&library.root) else {
        panic!()
    };
    assert_eq!(manifest.extra["unknown"], 42);
    assert_ne!(manifest.updated_at, "2026-01-01T00:00:00.000Z");
}

#[test]
fn backup_apply_twice_writes_nothing_the_second_time() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub")).unwrap();
    library.tag("a.stl", "mine");
    for mode in MODES {
        library.import(&backup, mode);
        let (files, generation) = (library.files(), library.generation());
        let result = library.import(&backup, mode);
        assert!(result.written.is_empty() && result.error.is_none());
        assert_eq!(library.files(), files);
        assert_eq!(library.generation(), generation);
    }
}

#[test]
fn backup_apply_follows_a_file_renamed_since_the_backup() {
    let library = filled();
    let backup = library.export();
    fs::rename(
        library.root.join("a.stl"),
        library.root.join("sub/renamed.stl"),
    )
    .unwrap();
    library.write("sub", &[("renamed.stl", entry(2, &[], None))]);
    library.write(".", &[]);
    library.import(&backup, ImportMode::Keep);
    assert_eq!(library.items("sub")["renamed.stl"].tags, ["red"]);
    assert!(!library.items(".").contains_key("a.stl"));
}

/// Changes the library after a preview and expects a refusal that writes nothing.
fn refused_after(change: impl FnOnce(&Library)) {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub/deep")).unwrap();
    library.tag("a.stl", "mine");
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    change(&library);
    let files = library.files();
    let error = library
        .apply(&imports, &preview.replace.preview_id)
        .unwrap_err();
    assert!(
        error.message.contains("Preview the backup again"),
        "{}",
        error.message
    );
    assert_eq!(library.files(), files);
}

#[test]
fn backup_apply_refuses_a_sidecar_changed_after_the_preview() {
    refused_after(|library| library.write(".", &[("a.stl", entry(2, &["else"], None))]));
}

#[test]
fn backup_apply_refuses_a_sidecar_removed_after_the_preview() {
    refused_after(|library| fs::remove_file(library.sidecar(".")).unwrap());
}

#[test]
fn backup_apply_refuses_a_sidecar_created_after_the_preview() {
    refused_after(|library| library.write("sub/deep", &[]));
}

#[test]
fn backup_apply_refuses_a_sidecar_damaged_after_the_preview() {
    refused_after(|library| fs::write(library.sidecar("."), b"{").unwrap());
}

#[test]
fn backup_apply_refuses_a_target_deleted_after_the_preview() {
    refused_after(|library| fs::remove_file(library.root.join("a.stl")).unwrap());
}

#[test]
fn backup_apply_refuses_a_target_that_became_a_folder() {
    refused_after(|library| {
        fs::remove_file(library.root.join("a.stl")).unwrap();
        fs::create_dir(library.root.join("a.stl")).unwrap();
    });
}

#[test]
fn backup_apply_refuses_a_folder_entry_that_appeared_in_the_parent() {
    refused_after(|library| {
        let mut items = library.items("sub");
        items.insert("deep".into(), entry(50, &["parent"], None));
        let items: Vec<_> = items
            .iter()
            .map(|(key, entry)| (key.as_str(), entry.clone()))
            .collect();
        library.write("sub", &items);
    });
}

#[test]
fn backup_apply_refuses_when_only_the_case_of_a_name_changed() {
    refused_after(|library| {
        fs::rename(library.root.join("a.stl"), library.root.join("A.stl")).unwrap();
    });
}

/// `sub` is described by its parent in this library. Its own entry appears after the preview.
#[test]
fn backup_apply_refuses_a_folder_whose_own_entry_appeared() {
    let library = filled();
    let backup = library.export();
    library.tag("sub", "mine");
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    library.write("sub", &[(".", entry(60, &["own"], None))]);
    let files = library.files();
    let error = library
        .apply(&imports, &preview.replace.preview_id)
        .unwrap_err();
    assert!(error.message.contains("Preview the backup again"));
    assert_eq!(library.files(), files);
}

#[test]
fn backup_apply_refuses_after_an_edit_in_the_app() {
    refused_after(|library| library.tag("b.stl", "edited"));
}

/// No sidecar of the import differs here, so only the generation can tell.
#[test]
fn backup_apply_refuses_after_any_other_change_to_the_library_state() {
    refused_after(|library| library.state.inner.lock().unwrap().rename.note_mutation());
}

#[test]
fn backup_apply_refuses_a_removed_library() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub")).unwrap();
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    remove_library_domain(&library.state, "library").unwrap();
    let files = library.files();
    assert!(library.apply(&imports, &preview.keep.preview_id).is_err());
    assert_eq!(library.files(), files);
}

#[test]
fn backup_apply_a_refused_preview_is_used_up() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub")).unwrap();
    library.tag("a.stl", "mine");
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    let seen = fs::read(library.sidecar(".")).unwrap();
    library.write(".", &[]);
    assert!(library
        .apply(&imports, &preview.replace.preview_id)
        .is_err());
    fs::write(library.sidecar("."), seen).unwrap();
    assert!(library
        .apply(&imports, &preview.replace.preview_id)
        .is_err());
}

/// The scan has read the sidecar when progress reports the last item; the preview reads it again for its digest.
#[test]
fn backup_apply_preview_is_discarded_when_a_sidecar_changed_since_the_scan_read_it() {
    let library = filled();
    let backup = library.export();
    library.tag("a.stl", "mine");
    let mut calls = 0;
    let outcome = library
        .preview_with(&ImportState::default(), &backup, |_| calls += 1)
        .unwrap();
    assert!(matches!(outcome, Some(ImportPreviewOutcome::Ready { .. })));
    let mut call = 0;
    let outcome = library.preview_with(&ImportState::default(), &backup, |_| {
        call += 1;
        if call == calls {
            library.write(".", &[("a.stl", entry(1, &["late"], None))]);
        }
    });
    assert_eq!(outcome.unwrap(), Some(ImportPreviewOutcome::Discarded));
}

#[test]
fn backup_apply_uses_a_preview_once_and_ignores_other_ids() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub")).unwrap();
    let imports = ImportState::default();
    let old = library.preview(&imports, &backup);
    let preview = library.preview(&imports, &backup);
    assert!(library.apply(&imports, &old.keep.preview_id).is_err());
    assert!(library.apply(&imports, "unknown").is_err());
    assert!(apply_backup_import_domain(
        &library.state,
        &imports,
        "other",
        &preview.keep.preview_id,
        manifest::write_atomic
    )
    .is_err());
    assert_eq!(
        library
            .apply(&imports, &preview.keep.preview_id)
            .unwrap()
            .written
            .len(),
        1
    );
    assert!(library.apply(&imports, &preview.keep.preview_id).is_err());
    assert!(library
        .apply(&imports, &preview.replace.preview_id)
        .is_err());
}

#[test]
fn backup_apply_reports_a_failed_write_and_a_second_import_finishes() {
    let library = filled();
    let before: Vec<_> = FOLDERS.iter().map(|folder| library.items(folder)).collect();
    let backup = library.export();
    for path in ["a.stl", "sub/c.stl", "sub/deep/d.stl"] {
        library.tag(path, "wrong");
    }
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    let mut calls = 0;
    let result = apply_backup_import_domain(
        &library.state,
        &imports,
        "library",
        &preview.replace.preview_id,
        |path, expected, bytes| {
            calls += 1;
            if calls == 2 {
                return Err("disk full".into());
            }
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    let paths = |items: &[ImportedItem]| -> Vec<String> {
        items.iter().map(|item| item.path.clone()).collect()
    };
    assert_eq!(calls, 2);
    assert_eq!(paths(&result.written), ["a.stl"]);
    assert_eq!(paths(&result.failed), ["sub/c.stl"]);
    assert_eq!(paths(&result.unattempted), ["sub/deep/d.stl"]);
    assert_eq!(
        result.failing_sidecar.as_deref(),
        Some("sub/.asset-tags.json")
    );
    let error = result.error.unwrap();
    assert!(error.message.contains("1 of 3"));
    assert_eq!(error.details.as_deref(), Some("disk full"));

    assert_eq!(
        library.import(&backup, ImportMode::Replace).written.len(),
        2
    );
    for (folder, items) in FOLDERS.iter().zip(before) {
        assert_eq!(library.items(folder), items);
    }
}

#[test]
fn backup_apply_waits_for_other_sidecar_writers_and_tells_them() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub")).unwrap();
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    let generation = library.generation();
    let guard = library.state.sidecar_write_guard();
    std::thread::scope(|scope| {
        let import = scope.spawn(|| library.apply(&imports, &preview.keep.preview_id));
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(!import.is_finished());
        assert!(
            library.state.inner.try_lock().is_ok(),
            "waits without the backend lock"
        );
        assert!(!library.sidecar("sub").exists());
        drop(guard);
        assert_eq!(import.join().unwrap().unwrap().written.len(), 1);
    });
    assert_ne!(
        library.generation(),
        generation,
        "rename previews and refreshes are stale"
    );
}

#[test]
fn backup_apply_preview_shape_matches_the_frontend() {
    let library = filled();
    let mut backup: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(library.export()).unwrap()).unwrap();
    let filters =
        |query: &str| json!({"query": query, "view": "all", "matchMode": "all", "kind": "all"});
    backup["savedSearches"] = json!([
        {"name": "To print", "filters": filters("status:todo")},
        {"name": "Red", "filters": filters("red")},
        {"name": "Broken", "filters": 1},
    ]);
    backup["pinnedCategories"] = json!(["status"]);
    let backup = library.file(&backup.to_string());
    let old = serde_json::from_value(filters("red blue")).unwrap();
    upsert_saved_search_domain(&library.state, "library", "Red", old, None).unwrap();
    library.tag("a.stl", "mine");
    fs::remove_file(library.sidecar("sub")).unwrap();
    fs::remove_file(library.root.join("b.stl")).unwrap();
    let mut preview = library.preview(&ImportState::default(), &backup);
    preview.keep.preview_id = "keep-id".into();
    preview.replace.preview_id = "replace-id".into();
    preview.backup_root = "/models".into();
    preview.looks.tag_colors = BTreeMap::from([("status:".into(), "blue".into())]);
    preview.looks.favorite_folders = vec!["sub".into()];
    preview.looks.single_groups = vec!["status:".into()];
    preview.exported_at = "2026-12-23T10:00:00.000Z".into();
    let outcome = ImportPreviewOutcome::Ready {
        preview: Box::new(preview),
    };
    let actual = serde_json::to_value(&outcome).unwrap();
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/backup-import-preview.json")).unwrap();
    assert_eq!(
        actual,
        expected,
        "{}",
        serde_json::to_string_pretty(&actual).unwrap()
    );
}

impl Library {
    fn undo(&self, imports: &ImportState, undo_id: &str) -> CommandResult<UndoImportResult> {
        undo_backup_import_domain(
            &self.state,
            imports,
            "library",
            undo_id,
            manifest::write_atomic,
        )
    }

    /// Imports the file and returns what is needed to undo it.
    fn import_to_undo(&self, path: &Path, mode: ImportMode) -> (ImportState, ImportResult) {
        let imports = ImportState::default();
        let preview = self.preview(&imports, path);
        let id = match mode {
            ImportMode::Keep => preview.keep.preview_id,
            ImportMode::Replace => preview.replace.preview_id,
        };
        let result = self.apply(&imports, &id).unwrap();
        (imports, result)
    }

    fn all_items(&self) -> Vec<BTreeMap<String, manifest::Entry>> {
        FOLDERS.iter().map(|folder| self.items(folder)).collect()
    }

    /// Changes one sidecar as another program would.
    fn change(&self, folder: &str, edit: impl FnOnce(&mut BTreeMap<String, manifest::Entry>)) {
        let mut metadata = match manifest::read(&self.root.join(folder)) {
            manifest::ReadManifest::Valid { manifest, .. } => manifest,
            other => panic!("{other:?}"),
        };
        edit(&mut metadata.items);
        fs::write(self.sidecar(folder), metadata.serialize().unwrap()).unwrap();
    }
}

fn paths(items: &[ImportedItem]) -> Vec<&str> {
    items.iter().map(|item| item.path.as_str()).collect()
}

#[test]
fn backup_undo_gives_every_changed_item_its_old_entry_back() {
    for mode in [ImportMode::Keep, ImportMode::Replace] {
        let library = filled();
        let backup = library.export();
        for path in ["a.stl", "sub", "sub/c.stl", "sub/deep"] {
            library.tag(path, "mine");
        }
        library.change("sub", |items| {
            let entry = items.get_mut("c.stl").unwrap();
            entry.notes = None;
            entry.tags = vec!["  Typed By Hand".into()];
            entry
                .extra
                .insert("ratio".into(), json!(0.1234567890123456));
        });
        let before = library.all_items();
        let assets = library.assets();
        let (imports, result) = library.import_to_undo(&backup, mode);
        assert_ne!(library.all_items(), before);
        let generation = library.generation();

        let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
        assert_eq!(undone.undone.len(), result.written.len());
        assert_eq!(undone.left_alone, []);
        assert_eq!(undone.not_undone, []);
        assert_eq!(undone.error, None);
        assert_eq!(library.all_items(), before);
        assert_eq!(library.assets(), assets);
        assert_ne!(library.generation(), generation);
    }
}

#[test]
fn backup_undo_removes_entries_the_import_added_and_leaves_the_rest_of_the_sidecar() {
    let library = filled();
    let backup = library.export();
    fs::remove_file(library.sidecar("sub")).unwrap();
    fs::remove_file(library.sidecar("sub/deep")).unwrap();
    library.change(".", |items| {
        items.remove("b.stl");
    });
    let before = library.items(".");
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Keep);
    assert_eq!(result.written.len(), 4);
    library.change("sub/deep", |items| {
        items.insert("new.stl".into(), entry(40, &["later"], None));
    });

    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(undone.undone.len(), 4);
    assert_eq!(library.items("."), before);
    assert!(library.sidecar("sub").exists(), "never deletes a sidecar");
    assert_eq!(library.items("sub"), BTreeMap::new());
    assert_eq!(
        library.items("sub/deep"),
        BTreeMap::from([("new.stl".to_string(), entry(40, &["later"], None))])
    );
}

#[test]
fn backup_undo_leaves_what_changed_since_and_says_why() {
    let library = filled();
    let backup = library.export();
    for path in [
        "a.stl",
        "b.stl",
        "sub",
        "sub/c.stl",
        "sub/deep",
        "sub/deep/d.stl",
    ] {
        library.tag(path, "mine");
    }
    let old = library.items(".");
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    assert_eq!(result.written.len(), 6);
    // Changed, gone, already back, a sidecar that is gone and one that can't be read.
    library.change(".", |items| {
        items.get_mut("a.stl").unwrap().tags.push("synced".into());
        items.remove("b.stl");
        items.insert("sub".into(), old["sub"].clone());
    });
    fs::remove_file(library.sidecar("sub")).unwrap();
    fs::write(library.sidecar("sub/deep"), "broken").unwrap();
    let files = library.files();

    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(paths(&undone.undone), ["sub"]);
    let left: Vec<_> = undone
        .left_alone
        .iter()
        .map(|item| (item.path.as_str(), item.reason))
        .collect();
    assert_eq!(
        left,
        [
            ("a.stl", LeftAloneReason::Changed),
            ("b.stl", LeftAloneReason::Gone),
            ("sub/c.stl", LeftAloneReason::Gone),
            ("sub/deep", LeftAloneReason::Unreadable),
            ("sub/deep/d.stl", LeftAloneReason::Unreadable),
        ]
    );
    assert_eq!(library.files(), files, "nothing was left to write");
}

#[test]
fn backup_undo_works_for_an_item_whose_folder_or_file_is_gone() {
    let library = filled();
    let backup = library.export();
    for path in ["a.stl", "sub/deep/d.stl"] {
        library.tag(path, "mine");
    }
    let before = library.items(".");
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    fs::remove_file(library.root.join("a.stl")).unwrap();
    fs::remove_dir_all(library.root.join("sub/deep")).unwrap();
    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(paths(&undone.undone), ["a.stl"]);
    assert_eq!(undone.left_alone[0].reason, LeftAloneReason::Gone);
    assert_eq!(library.items("."), before);
}

#[test]
fn backup_undo_continues_after_a_failed_write() {
    let library = filled();
    let backup = library.export();
    for path in ["a.stl", "sub/c.stl", "sub/deep/d.stl"] {
        library.tag(path, "mine");
    }
    let before = library.all_items();
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    let undo_id = result.undo_id.unwrap();
    let mut calls = 0;
    let stopped = undo_backup_import_domain(
        &library.state,
        &imports,
        "library",
        &undo_id,
        |path, expected, bytes| {
            calls += 1;
            if calls == 2 {
                return Err("disk full".into());
            }
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    assert_eq!(calls, 2);
    assert_eq!(paths(&stopped.undone), ["a.stl"]);
    assert_eq!(paths(&stopped.not_undone), ["sub/c.stl", "sub/deep/d.stl"]);
    let error = stopped.error.unwrap();
    assert!(error.message.contains("1 of 3"));
    assert_eq!(error.details.as_deref(), Some("disk full"));

    let rest = library.undo(&imports, &undo_id).unwrap();
    assert_eq!(paths(&rest.undone), ["sub/c.stl", "sub/deep/d.stl"]);
    assert_eq!(library.all_items(), before);
    assert!(library.undo(&imports, &undo_id).is_err(), "used");
}

#[test]
fn backup_undo_covers_only_what_a_stopped_import_wrote() {
    let library = filled();
    let backup = library.export();
    for path in ["a.stl", "sub/c.stl"] {
        library.tag(path, "mine");
    }
    let before = library.all_items();
    let imports = ImportState::default();
    let preview = library.preview(&imports, &backup);
    let mut calls = 0;
    let result = apply_backup_import_domain(
        &library.state,
        &imports,
        "library",
        &preview.replace.preview_id,
        |path, expected, bytes| {
            calls += 1;
            if calls == 2 {
                return Err("disk full".into());
            }
            manifest::write_atomic(path, expected, bytes)
        },
    )
    .unwrap();
    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(paths(&undone.undone), ["a.stl"]);
    assert_eq!(library.all_items(), before);
}

#[test]
fn backup_undo_accepts_only_the_latest_import_of_its_library() {
    let library = filled();
    let backup = library.export();
    library.tag("a.stl", "mine");
    let imports = ImportState::default();
    let import = |mode: fn(&ImportPreview) -> &str| {
        let preview = library.preview(&imports, &backup);
        library.apply(&imports, mode(&preview)).unwrap()
    };
    let first = import(|preview| &preview.replace.preview_id);
    // One that writes nothing leaves the offer of the one before.
    assert_eq!(import(|preview| &preview.replace.preview_id).undo_id, None);
    library.tag("a.stl", "again");
    let second = import(|preview| &preview.replace.preview_id);
    let files = library.files();
    assert!(library.undo(&imports, &first.undo_id.unwrap()).is_err());
    let undo_id = second.undo_id.unwrap();
    assert!(undo_backup_import_domain(
        &library.state,
        &imports,
        "other",
        &undo_id,
        manifest::write_atomic
    )
    .is_err());
    library
        .state
        .mutate(|inner| {
            inner.libraries.clear();
            Ok(())
        })
        .unwrap();
    assert!(library.undo(&imports, &undo_id).is_err());
    assert_eq!(library.files(), files);
}

#[test]
fn backup_undo_leaves_nothing_for_cleanup_to_bring_back() {
    let library = filled();
    let backup = library.export();
    let entry = library.items("sub")["c.stl"].clone();
    fs::remove_file(library.sidecar("sub")).unwrap();
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Keep);
    let root = library.root.to_string_lossy();
    let store = library.state.sightings();
    let record = crate::sightings::Record {
        folder: "sub".into(),
        key: "c.stl".into(),
        kind: "file".into(),
        size_bytes: None,
        modified_at: None,
        file_id: None,
        entry,
        sidecar_updated_at: "2026-01-01T00:00:00.000Z".into(),
        missing_since: None,
        displaced_since: None,
        moving_to: None,
        seen_here: true,
        no_sidecar_since: None,
    };
    let copy = crate::sightings::SavedCopy {
        record,
        removed_at: 1,
        back_since: None,
    };
    store
        .begin_write("library", &root)
        .save_copies(vec![copy])
        .unwrap();
    let copies = || {
        let sequence = store.next_sequence();
        store
            .update("library", &root, None, sequence, |sightings| {
                sightings.copies.len()
            })
            .unwrap()
    };
    assert!(matches!(copies(), crate::sightings::Update::Applied(1)));
    let undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    assert_eq!(paths(&undone.undone), ["sub/c.stl"]);
    assert!(matches!(copies(), crate::sightings::Update::Applied(0)));
}

#[test]
fn backup_undo_result_shape_matches_the_frontend() {
    let library = filled();
    set_category_pinned_domain(&library.state, "library", "status", true).unwrap();
    let backup = library.export();
    set_category_pinned_domain(&library.state, "library", "status", false).unwrap();
    for path in ["a.stl", "sub/c.stl", "sub/deep", "sub/deep/d.stl"] {
        library.tag(path, "mine");
    }
    let (imports, result) = library.import_to_undo(&backup, ImportMode::Replace);
    library.change(".", |items| {
        items.get_mut("a.stl").unwrap().notes = None;
    });
    fs::write(library.sidecar("sub/deep"), "broken").unwrap();
    let mut undone = library.undo(&imports, &result.undo_id.unwrap()).unwrap();
    // The settings themselves have their own tests.
    assert!(undone.library_state.take().is_some());
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/undo-import-result.json")).unwrap();
    assert_eq!(serde_json::to_value(&undone).unwrap(), expected);
}

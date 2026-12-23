use super::*;
use tempfile::{tempdir, TempDir};

const ID: &str = "11111111-1111-4111-8111-111111111111";

fn library() -> (TempDir, PathBuf) {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap();
    (dir, root)
}

fn sidecar(folder: &Path, key: &str) {
    let json = serde_json::json!({
        "schemaVersion": 1,
        "updatedAt": "2026-12-15T00:00:00Z",
        "items": { key: { "id": ID, "tags": ["status:printed"], "futureField": 1 } },
    });
    fs::write(folder.join(manifest::MANIFEST_NAME), json.to_string()).unwrap();
}

fn observe(root: &Path) -> (ScanResult, ScanObservations) {
    scan_tree_observed(root, "lib", "scan", |_| {}, || false).unwrap()
}

fn is_absent(state: &SidecarObservation) -> bool {
    matches!(state, SidecarObservation::Absent)
}

#[test]
fn file_id_scan_token_is_unchanged() {
    let (_dir, root) = library();
    fs::create_dir(root.join("Figures")).unwrap();
    fs::write(root.join("Figures/a.stl"), b"a").unwrap();
    fs::write(root.join("b.stl"), b"b").unwrap();
    sidecar(&root.join("Figures"), "a.stl");

    let plain = scan_tree_cancellable(&root, "lib", "scan", |_| {}, || false).unwrap();
    let (observed, seen) = observe(&root);
    assert_eq!(observed.catalog_token, plain.catalog_token);
    assert_eq!(observed.assets, plain.assets);
    assert_eq!(observed.issues, plain.issues);

    assert!(seen.complete);
    let folder = &seen.folders["Figures"];
    let SidecarObservation::Valid(manifest) = &folder.sidecar else {
        panic!("sidecar was read");
    };
    assert_eq!(manifest.updated_at, "2026-12-15T00:00:00Z");
    assert_eq!(manifest.items["a.stl"].id, ID);
    assert_eq!(manifest.items["a.stl"].extra["futureField"], 1);
    assert!(folder.listed);
    assert!(folder.names.contains("a.stl"));
    // Names are kept only where a sidecar may refer to them.
    let top = &seen.folders["."];
    assert!(top.listed && is_absent(&top.sidecar) && top.names.is_empty());
    assert_eq!(seen.folders.len(), 2);

    #[cfg(any(target_os = "macos", windows))]
    {
        assert!(seen.volume.is_some());
        let mut paths: Vec<_> = seen.file_ids.keys().map(String::as_str).collect();
        paths.sort_unstable();
        assert_eq!(paths, ["Figures", "Figures/a.stl", "b.stl"]);
        let ids: HashSet<_> = seen.file_ids.values().collect();
        assert_eq!(ids.len(), 3);
        assert_eq!(seen.file_ids, observe(&root).1.file_ids);
    }
    // The temporary folder is on this Mac's APFS disk.
    #[cfg(target_os = "macos")]
    assert!(folder.ids_are_lasting && top.ids_are_lasting);
}

#[cfg(unix)]
fn with_mode<T>(path: &Path, mode: u32, run: impl FnOnce() -> T) -> T {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    let result = run();
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
    result
}

#[cfg(unix)]
#[test]
fn file_id_scan_unreadable_folder_is_incomplete() {
    let (_dir, root) = library();
    let private = root.join("Private");
    fs::create_dir(&private).unwrap();
    assert!(observe(&root).1.complete);
    // Listable but without access to its entries, then the other way round, then neither.
    for mode in [0o400, 0o300, 0o000] {
        fs::write(private.join("a.stl"), b"a").unwrap();
        let (_, seen) = with_mode(&private, mode, || observe(&root));
        assert!(!seen.complete, "{mode:o}");
        assert!(!seen.folders["Private"].listed, "{mode:o}");
        assert!(seen.folders["."].listed);
    }

    // A sidecar that can't be parsed makes the scan incomplete, but its folder was listed.
    fs::write(private.join(manifest::MANIFEST_NAME), b"{").unwrap();
    let (_, seen) = observe(&root);
    assert!(!seen.complete);
    let folder = &seen.folders["Private"];
    assert!(matches!(folder.sidecar, SidecarObservation::Blocked));
    assert!(folder.listed && folder.names.contains("a.stl"));
}

#[cfg(unix)]
#[test]
fn file_id_scan_unreadable_system_folder_is_complete() {
    let (_dir, root) = library();
    let system = root.join(".Spotlight-V100");
    fs::create_dir(&system).unwrap();
    let (result, seen) = with_mode(&system, 0o000, || observe(&root));
    assert!(seen.complete);
    assert!(!seen.folders[".Spotlight-V100"].listed);
    assert!(!result.issues.is_empty(), "still reported as today");

    let nested = root.join("Figures/.Spotlight-V100");
    fs::create_dir_all(&nested).unwrap();
    let (_, seen) = with_mode(&nested, 0o000, || observe(&root));
    assert!(!seen.complete, "only directly under the library root");
}

#[test]
fn file_id_scan_skipped_sidecar_is_not_read() {
    let (_dir, root) = library();
    let (folder, away) = (root.join("Figures"), root.with_extension("away"));
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("a.stl"), b"a").unwrap();
    sidecar(&folder, "a.stl");
    // The scan's own thread asks once per listing and once per row, then once before it reads sidecars. The folder
    // disappears at that moment.
    let caller = std::thread::current().id();
    let asked = std::sync::atomic::AtomicUsize::new(0);
    let (_, seen) = scan_tree_observed(
        &root,
        "lib",
        "scan",
        |_| {},
        || {
            if std::thread::current().id() == caller && asked.fetch_add(1, Ordering::SeqCst) == 4 {
                fs::rename(&folder, &away).unwrap();
            }
            false
        },
    )
    .unwrap();
    fs::rename(&away, &folder).unwrap();
    let state = &seen.folders["Figures"];
    assert!(state.listed, "the listing came first");
    assert!(matches!(state.sidecar, SidecarObservation::NotRead));
    assert!(!seen.complete);
    assert!(observe(&root).1.complete);
}

#[test]
fn file_id_scan_reports_case_only_rename() {
    let (_dir, root) = library();
    fs::write(root.join("dragon.stl"), b"a").unwrap();
    sidecar(&root, "dragon.stl");
    let (_, before) = observe(&root);
    fs::rename(root.join("dragon.stl"), root.join("Dragon.stl")).unwrap();
    let (_, after) = observe(&root);
    let names = &after.folders["."].names;
    assert!(names.contains("Dragon.stl") && !names.contains("dragon.stl"));
    assert_eq!(
        after.file_ids.get("Dragon.stl"),
        before.file_ids.get("dragon.stl")
    );
}

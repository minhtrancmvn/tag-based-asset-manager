//! Saved catalogs through the backend: written after a committed scan, shown only for the same library and root,
//! never editable, and deleted with the library. Disposable temp libraries only.

use super::*;
use std::time::{Duration, Instant};
use tempfile::tempdir;

const LIB: &str = "library";

fn library() -> (tempfile::TempDir, PathBuf, BackendState) {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap().join("library");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("model.stl"), b"asset").unwrap();
    fs::create_dir(root.join("Parts")).unwrap();
    fs::write(root.join("Parts").join("gear.stl"), b"gear").unwrap();
    let state = BackendState::load(dir.path().join("settings.json")).unwrap();
    state
        .mutate(|inner| {
            inner.libraries.push(LibrarySummary {
                id: LIB.into(),
                name: "Test".into(),
                root_path: root.to_str().unwrap().into(),
                asset_count: 0,
                last_scan_at: None,
            });
            Ok(())
        })
        .unwrap();
    (dir, root, state)
}

/// The save runs on its own thread; wait for it.
fn saved(state: &BackendState) -> Option<crate::catalog_cache::SavedCatalog> {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(found) = load_saved_catalog_domain(state, LIB).unwrap() {
            return Some(found);
        }
        if Instant::now() > deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_committed_refresh_saves_the_catalog_for_the_next_start() {
    let (_dir, _root, state) = library();
    assert!(load_saved_catalog_domain(&state, LIB).unwrap().is_none());
    let outcome = refresh_blocking(&state, LIB, "first", None, || {}, || {}).unwrap();
    let result = outcome.result.unwrap();
    let found = saved(&state).expect("saved catalog");
    assert_eq!(found.assets, result.assets);
    assert_eq!(found.issues, result.issues);
    assert_eq!(found.scanned_at, result.scanned_at);
}

#[test]
fn a_restarted_app_shows_the_saved_rows_but_cannot_act_on_them() {
    let (dir, _root, state) = library();
    refresh_blocking(&state, LIB, "first", None, || {}, || {}).unwrap();
    assert!(saved(&state).is_some());
    let restarted = BackendState::load(dir.path().join("settings.json")).unwrap();
    let rows = load_saved_catalog_domain(&restarted, LIB).unwrap().unwrap();
    assert!(rows
        .assets
        .iter()
        .any(|asset| asset.relative_path == "Parts/gear.stl"));
    // No edit snapshot comes from a saved catalog: every row command still needs a scan of this run.
    assert!(restarted.inner.lock().unwrap().scan_snapshots.is_empty());
}

#[test]
fn a_moved_root_or_an_unknown_library_shows_nothing() {
    let (dir, _root, state) = library();
    refresh_blocking(&state, LIB, "first", None, || {}, || {}).unwrap();
    assert!(saved(&state).is_some());
    let other = fs::canonicalize(dir.path()).unwrap().join("elsewhere");
    fs::create_dir(&other).unwrap();
    state
        .mutate(|inner| {
            inner.libraries[0].root_path = other.to_str().unwrap().into();
            Ok(())
        })
        .unwrap();
    assert!(load_saved_catalog_domain(&state, LIB).unwrap().is_none());
    assert!(load_saved_catalog_domain(&state, "unknown")
        .unwrap()
        .is_none());
}

#[test]
fn removing_the_library_deletes_its_saved_catalog() {
    let (dir, _root, state) = library();
    refresh_blocking(&state, LIB, "first", None, || {}, || {}).unwrap();
    assert!(saved(&state).is_some());
    remove_library_domain(&state, LIB).unwrap();
    let left: Vec<_> = fs::read_dir(dir.path().join("catalogs"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert!(left.is_empty(), "{left:?}");
}

#[test]
fn an_unchanged_refresh_does_not_rewrite_the_saved_catalog() {
    let (_dir, _root, state) = library();
    let first = refresh_blocking(&state, LIB, "first", None, || {}, || {}).unwrap();
    assert!(saved(&state).is_some());
    let sequence = state.inner.lock().unwrap().catalog_sequence;
    let token = first.result.unwrap().catalog_token;
    let again = refresh_blocking(&state, LIB, "again", Some(&token), || {}, || {}).unwrap();
    assert_eq!(again.status, "unchanged");
    assert!(!again.committed);
    assert_eq!(state.inner.lock().unwrap().catalog_sequence, sequence);
}

#[test]
fn a_parallel_scan_gives_the_same_rows_issues_and_token_every_time() {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap();
    for a in 0..6 {
        for b in 0..6 {
            let folder = root.join(format!("area-{a}")).join(format!("part-{b}"));
            fs::create_dir_all(&folder).unwrap();
            for c in 0..5 {
                fs::write(folder.join(format!("file-{c}.stl")), b"x").unwrap();
            }
            // A blocked manifest in some folders gives issues from many threads.
            if (a + b) % 3 == 0 {
                fs::write(folder.join(crate::manifest::MANIFEST_NAME), b"{ broken").unwrap();
            }
        }
    }
    let first = scan_tree(&root, "lib", "one", |_| {}).unwrap();
    assert!(first.issues.len() >= 10);
    let mut sorted = first.issues.clone();
    sorted
        .sort_by(|a, b| (&a.path, &a.message, &a.details).cmp(&(&b.path, &b.message, &b.details)));
    assert_eq!(first.issues, sorted);
    for round in 0..5 {
        let again = scan_tree(&root, "lib", &format!("again-{round}"), |_| {}).unwrap();
        assert_eq!(again.assets, first.assets);
        assert_eq!(again.issues, first.issues);
        assert_eq!(again.catalog_token, first.catalog_token);
    }
    // 36 folders of 5 files, 6 area folders, the 36 part folders, and the root row.
    assert_eq!(first.assets.len(), 36 * 5 + 6 + 36 + 1);
}

#[test]
fn a_cancelled_parallel_scan_stops_and_reports_cancelled() {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap();
    for a in 0..20 {
        let folder = root.join(format!("folder-{a}"));
        fs::create_dir(&folder).unwrap();
        for c in 0..50 {
            fs::write(folder.join(format!("file-{c}.stl")), b"x").unwrap();
        }
    }
    let cancelled = AtomicBool::new(false);
    let result = scan_tree_cancellable(
        &root,
        "lib",
        "stop",
        |_| cancelled.store(true, Ordering::Relaxed),
        || cancelled.load(Ordering::Relaxed),
    );
    assert_eq!(result.unwrap_err(), "SCAN_CANCELLED");
}

#[test]
fn an_unreadable_root_still_fails_the_scan() {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap().join("gone");
    assert!(scan_tree(&root, "lib", "gone", |_| {}).is_err());
}

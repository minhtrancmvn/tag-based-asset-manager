//! Kept card pictures through the backend. Disposable temp libraries only.

use super::*;
use crate::thumbnail_cache::Drawing;
use base64::Engine as _;
use std::time::{Duration, Instant};
use tempfile::tempdir;

const LIB: &str = "library";

fn library() -> (tempfile::TempDir, PathBuf, BackendState) {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap().join("library");
    fs::create_dir_all(root.join("Parts")).unwrap();
    fs::write(root.join("a.png"), b"asset").unwrap();
    fs::write(root.join("Parts").join("b.png"), b"gear").unwrap();
    let mut state = BackendState::load(dir.path().join("settings.json")).unwrap();
    state.keep_thumbnails_in(&dir.path().join("cache"));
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

fn picture() -> String {
    let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x01\x90\0\0\x01\x2c".to_vec();
    bytes.extend(b"\0\0\0\0IEND\xaeB`\x82");
    let text = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:image/png;base64,{text}")
}

/// Scans and returns the row's drawing.
fn scanned(state: &BackendState, path: &str) -> Drawing {
    let outcome = refresh_blocking(state, LIB, "scan", None, || {}, || {}).unwrap();
    let assets = outcome.result.unwrap().assets;
    let row = assets.iter().find(|asset| asset.relative_path == path);
    let row = row.unwrap();
    Drawing {
        asset_id: row.id.clone(),
        size_bytes: row.size_bytes.unwrap(),
        modified_at: row.modified_at.clone().unwrap(),
    }
}

fn load(state: &BackendState, drawing: &Drawing) -> Option<String> {
    load_saved_thumbnail_domain(state, LIB, drawing).unwrap()
}

/// Removals run on their own thread; wait for one.
fn goes(state: &BackendState, drawing: &Drawing) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if load(state, drawing).is_none() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

#[test]
fn a_picture_is_there_after_a_restart_before_any_scan() {
    let (dir, root, state) = library();
    let row = scanned(&state, "a.png");
    assert!(save_thumbnail_domain(&state, LIB, &row, &picture()).unwrap());
    let mut restarted = BackendState::load(dir.path().join("settings.json")).unwrap();
    restarted.keep_thumbnails_in(&dir.path().join("cache"));
    // The library isn't needed for it either.
    fs::rename(&root, dir.path().join("unplugged")).unwrap();
    assert_eq!(load(&restarted, &row), Some(picture()));
    assert!(load_saved_thumbnail_domain(&restarted, "unknown", &row)
        .unwrap()
        .is_none());
    // But nothing is kept for a row that no scan of this run has seen.
    assert!(save_thumbnail_domain(&restarted, LIB, &row, &picture()).is_err());
}

#[test]
fn a_file_that_changed_since_the_scan_or_an_unknown_row_is_not_kept() {
    let (_dir, root, state) = library();
    let row = scanned(&state, "a.png");
    let mut other_size = row.clone();
    other_size.size_bytes += 1;
    assert!(save_thumbnail_domain(&state, LIB, &other_size, &picture()).is_err());
    let mut unknown = row.clone();
    unknown.asset_id = "path:../a.png".into();
    assert!(save_thumbnail_domain(&state, LIB, &unknown, &picture()).is_err());
    fs::write(root.join("a.png"), b"a longer asset").unwrap();
    assert!(save_thumbnail_domain(&state, LIB, &row, &picture()).is_err());
    assert!(load(&state, &row).is_none());
}

#[test]
fn a_scan_removes_the_pictures_of_changed_and_deleted_files_only() {
    let (_dir, root, state) = library();
    let a = scanned(&state, "a.png");
    let b = scanned(&state, "Parts/b.png");
    for row in [&a, &b] {
        assert!(save_thumbnail_domain(&state, LIB, row, &picture()).unwrap());
    }
    fs::write(root.join("a.png"), b"a longer asset").unwrap();
    scanned(&state, "a.png");
    assert!(goes(&state, &a));
    assert!(load(&state, &b).is_some());
    fs::remove_file(root.join("Parts").join("b.png")).unwrap();
    scanned(&state, "a.png");
    assert!(goes(&state, &b));
}

#[cfg(unix)]
#[test]
fn a_folder_that_cannot_be_read_keeps_its_pictures() {
    use std::os::unix::fs::PermissionsExt;
    let (_dir, root, state) = library();
    let b = scanned(&state, "Parts/b.png");
    assert!(save_thumbnail_domain(&state, LIB, &b, &picture()).unwrap());
    let parts = root.join("Parts");
    fs::set_permissions(&parts, fs::Permissions::from_mode(0o000)).unwrap();
    scanned(&state, "a.png");
    std::thread::sleep(Duration::from_millis(300));
    fs::set_permissions(&parts, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(load(&state, &b).is_some());
}

#[test]
fn removing_the_library_deletes_its_pictures() {
    let (dir, _root, state) = library();
    let row = scanned(&state, "a.png");
    assert!(save_thumbnail_domain(&state, LIB, &row, &picture()).unwrap());
    remove_library_domain(&state, LIB).unwrap();
    let kept = dir.path().join("cache").join("thumbnails");
    let deadline = Instant::now() + Duration::from_secs(5);
    while fs::read_dir(&kept).unwrap().next().is_some() {
        assert!(Instant::now() < deadline, "the pictures are still there");
        std::thread::sleep(Duration::from_millis(20));
    }
}

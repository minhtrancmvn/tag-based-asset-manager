//! Background refresh (T2): `refresh_blocking`, the `refresh_library` command
//! and the async `cancel_scan`. Disposable temp libraries only.

use super::*;
use std::collections::BTreeSet;
use std::future::Future;
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::Manager;
use tempfile::tempdir;

const LIB: &str = "library";

/// A canonical temp library with one file; settings live outside the root.
fn library() -> (tempfile::TempDir, PathBuf, BackendState) {
    let dir = tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap().join("library");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("model.stl"), b"asset").unwrap();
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

/// Scans and commits the way `scan_library` does, so the UI holds this token.
fn published(root: &Path, state: &BackendState) -> ScanResult {
    let result = scan_tree(root, LIB, "initial", |_| {}).unwrap();
    assert!(commit_scan(&mut state.inner.lock().unwrap(), LIB, root, &result).unwrap());
    result
}

fn refresh(
    state: &BackendState,
    scan_id: &str,
    known: Option<&str>,
) -> Result<RefreshOutcome, AppError> {
    refresh_blocking(state, LIB, scan_id, known, || {}, || {})
}

fn plain(status: &'static str) -> RefreshOutcome {
    RefreshOutcome {
        status,
        committed: false,
        result: None,
        reconcile_in_ms: None,
    }
}

fn settings_bytes(dir: &tempfile::TempDir) -> Vec<u8> {
    fs::read(dir.path().join("settings.json")).unwrap()
}

fn generation(state: &BackendState) -> u64 {
    state.inner.lock().unwrap().rename.current_generation()
}

fn snapshot_token(state: &BackendState) -> Option<String> {
    state
        .inner
        .lock()
        .unwrap()
        .scan_snapshots
        .get(LIB)
        .map(|snapshot| snapshot.token.clone())
}

fn stored_asset_count(state: &BackendState) -> usize {
    state.inner.lock().unwrap().libraries[0].asset_count
}

/// Every outcome leaves no registration behind, so updates can install.
fn assert_clean(state: &BackendState) {
    assert!(state.inner.lock().unwrap().scan_cancellations.is_empty());
    assert_eq!(state.with_update_install_lock(|| Ok(())), Ok(()));
}

fn missing_library() -> (tempfile::TempDir, PathBuf, BackendState, Asset, ScanResult) {
    let (dir, root, state) = library();
    let mut metadata = manifest::Manifest::empty();
    metadata.items.insert(
        "gone.stl".into(),
        manifest::Entry {
            id: "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e".into(),
            tags: vec!["favorite".into()],
            notes: None,
            extra: Default::default(),
        },
    );
    fs::write(
        root.join(manifest::MANIFEST_NAME),
        metadata.serialize().unwrap(),
    )
    .unwrap();
    let first = published(&root, &state);
    let missing = first
        .assets
        .iter()
        .find(|asset| asset.status == "missing")
        .unwrap()
        .clone();
    (dir, root, state, missing, first)
}

#[test]
fn refresh_library_equal_token_is_unchanged_without_writes() {
    let (dir, root, state) = library();
    let first = published(&root, &state);
    let settings = settings_bytes(&dir);
    let before = generation(&state);
    let outcome = refresh(&state, "refresh-1", Some(&first.catalog_token)).unwrap();
    assert_eq!(outcome, plain("unchanged"));
    assert_eq!(settings_bytes(&dir), settings);
    assert_eq!(generation(&state), before);
    assert_eq!(snapshot_token(&state), Some(first.catalog_token));
    assert_clean(&state);
}

#[test]
fn refresh_library_added_file_is_changed_and_committed() {
    let (_dir, root, state) = library();
    let first = published(&root, &state);
    let before = generation(&state);
    fs::write(root.join("added.stl"), b"new").unwrap();
    let outcome = refresh(&state, "refresh-1", Some(&first.catalog_token)).unwrap();
    assert_eq!(outcome.status, "changed");
    assert!(outcome.committed);
    let result = outcome.result.unwrap();
    assert!(result
        .assets
        .iter()
        .any(|asset| asset.relative_path == "added.stl"));
    assert_ne!(result.catalog_token, first.catalog_token);
    assert_eq!(snapshot_token(&state), Some(result.catalog_token.clone()));
    assert_eq!(stored_asset_count(&state), result.assets.len());
    assert!(generation(&state) > before, "commit invalidates previews");
    assert_clean(&state);
}

#[test]
fn refresh_library_unknown_token_with_equal_snapshot_is_changed_not_committed() {
    let (dir, root, state) = library();
    let first = published(&root, &state);
    let settings = settings_bytes(&dir);
    let before = generation(&state);
    let outcome = refresh(&state, "refresh-1", None).unwrap();
    assert_eq!(outcome.status, "changed");
    assert!(!outcome.committed);
    assert_eq!(outcome.result.unwrap().catalog_token, first.catalog_token);
    assert_eq!(settings_bytes(&dir), settings);
    assert_eq!(generation(&state), before);
    assert_clean(&state);
}

#[test]
fn refresh_library_after_reconnect_targets_reports_a_change_against_the_known_token() {
    // Added after `reconnect_targets` republished the snapshot: committed.
    let (_dir, root, state, missing, first) = missing_library();
    super::milestone5::reconnect_targets_domain(
        &state,
        LIB,
        &missing.id,
        &missing.metadata_revision,
    )
    .unwrap();
    fs::write(root.join("added.stl"), b"new").unwrap();
    let outcome = refresh(&state, "refresh-1", Some(&first.catalog_token)).unwrap();
    assert_eq!(outcome.status, "changed");
    assert!(outcome.committed);
    assert_clean(&state);

    // Added before it: the snapshot already matches, so nothing to commit,
    // but the UI's token is older and must still hear about the change.
    let (_dir, root, state, missing, first) = missing_library();
    fs::write(root.join("added.stl"), b"new").unwrap();
    super::milestone5::reconnect_targets_domain(
        &state,
        LIB,
        &missing.id,
        &missing.metadata_revision,
    )
    .unwrap();
    let outcome = refresh(&state, "refresh-1", Some(&first.catalog_token)).unwrap();
    assert_eq!(outcome.status, "changed");
    assert!(!outcome.committed);
    assert!(outcome
        .result
        .unwrap()
        .assets
        .iter()
        .any(|asset| asset.relative_path == "added.stl"));
    assert_clean(&state);
}

#[test]
fn refresh_library_mutation_during_scan_is_stale() {
    let (dir, root, state) = library();
    let first = published(&root, &state);
    fs::write(root.join("added.stl"), b"new").unwrap();
    let settings = settings_bytes(&dir);
    let outcome = refresh_blocking(
        &state,
        LIB,
        "refresh-1",
        Some(&first.catalog_token),
        || {},
        || state.inner.lock().unwrap().rename.note_mutation(),
    )
    .unwrap();
    assert_eq!(outcome, plain("stale"));
    assert_eq!(snapshot_token(&state), Some(first.catalog_token));
    assert_eq!(settings_bytes(&dir), settings);
    assert_clean(&state);
}

#[test]
fn refresh_library_root_change_during_scan_is_stale() {
    let (dir, root, state) = library();
    let first = published(&root, &state);
    fs::write(root.join("added.stl"), b"new").unwrap();
    let settings = settings_bytes(&dir);
    let before = generation(&state);
    let outcome = refresh_blocking(
        &state,
        LIB,
        "refresh-1",
        Some(&first.catalog_token),
        || {},
        || state.inner.lock().unwrap().libraries[0].root_path = "/elsewhere".into(),
    )
    .unwrap();
    assert_eq!(outcome, plain("stale"));
    assert_eq!(generation(&state), before);
    assert_eq!(snapshot_token(&state), Some(first.catalog_token));
    assert_eq!(settings_bytes(&dir), settings);
    assert_clean(&state);
}

#[test]
fn refresh_library_cancel_gives_cancelled_before_or_after_the_scan() {
    let (dir, root, state) = library();
    let first = published(&root, &state);
    fs::write(root.join("added.stl"), b"new").unwrap();
    let settings = settings_bytes(&dir);
    let cancel = |scan_id: &str| assert!(cancel_scan_domain(&state, LIB, scan_id).unwrap());
    let early = refresh_blocking(
        &state,
        LIB,
        "early",
        Some(&first.catalog_token),
        || cancel("early"),
        || {},
    )
    .unwrap();
    assert_eq!(early, plain("cancelled"));
    assert_clean(&state);
    let late = refresh_blocking(
        &state,
        LIB,
        "late",
        Some(&first.catalog_token),
        || {},
        || cancel("late"),
    )
    .unwrap();
    assert_eq!(late, plain("cancelled"));
    assert_eq!(snapshot_token(&state), Some(first.catalog_token));
    assert_eq!(settings_bytes(&dir), settings);
    assert_clean(&state);
}

#[test]
fn refresh_library_missing_root_errors_and_keeps_the_snapshot() {
    let (_dir, root, state) = library();
    let first = published(&root, &state);
    let offline = root.with_file_name("offline");
    fs::rename(&root, &offline).unwrap();
    let error = refresh(&state, "refresh-1", Some(&first.catalog_token)).unwrap_err();
    fs::rename(&offline, &root).unwrap();
    assert_eq!(error.message, "Could not scan library");
    assert_eq!(error.path.as_deref(), root.to_str());
    assert_eq!(snapshot_token(&state), Some(first.catalog_token));
    assert_clean(&state);
}

#[test]
fn refresh_library_unknown_library_is_rejected_without_registration() {
    let (_dir, _root, state) = library();
    let error = refresh_blocking(&state, "other", "refresh-1", None, || {}, || {}).unwrap_err();
    assert_eq!(error.message, "Unknown library ID");
    assert_clean(&state);
}

#[test]
fn refresh_library_validates_the_root_outside_the_lock() {
    let (_dir, root, state) = library();
    let first = published(&root, &state);
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let worker_state = state.clone();
    let token = first.catalog_token.clone();
    let worker = std::thread::spawn(move || {
        refresh_blocking(
            &worker_state,
            LIB,
            "refresh-1",
            Some(&token),
            move || {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
            },
            || {},
        )
    });
    entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let (done_tx, done_rx) = mpsc::channel();
    let mutator_state = state.clone();
    let start = Instant::now();
    let mutator = std::thread::spawn(move || {
        mutator_state.mutate(|_| Ok(())).unwrap();
        done_tx.send(()).unwrap();
    });
    // The refresh stays parked until the release below, so a blocked mutate can never finish in time, however long the
    // limit is. The settings write alone can take over 100 ms on a slow disk.
    let finished = done_rx.recv_timeout(Duration::from_secs(5));
    let waited = start.elapsed();
    release_tx.send(()).unwrap();
    mutator.join().unwrap();
    worker.join().unwrap().unwrap();
    assert!(finished.is_ok(), "mutate waited {waited:?} for the refresh");
    assert_clean(&state);
}

#[test]
fn refresh_library_after_edit_tags_commits_once_then_is_unchanged() {
    let (dir, root, state) = library();
    let first = published(&root, &state);
    let asset = first
        .assets
        .iter()
        .find(|asset| asset.relative_path == "model.stl")
        .unwrap();
    edit_tags_domain(
        &state,
        LIB,
        &asset.id,
        &asset.metadata_revision,
        &["favorite".into()],
        &[],
    )
    .unwrap();
    let outcome = refresh(&state, "refresh-1", None).unwrap();
    assert_eq!(outcome.status, "changed");
    assert!(outcome.committed);
    let result = outcome.result.unwrap();
    assert!(result
        .assets
        .iter()
        .any(|asset| asset.relative_path == "model.stl" && asset.tags == ["favorite"]));
    let settings = settings_bytes(&dir);
    let before = generation(&state);
    let again = refresh(&state, "refresh-2", Some(&result.catalog_token)).unwrap();
    assert_eq!(again, plain("unchanged"));
    assert_eq!(settings_bytes(&dir), settings);
    assert_eq!(generation(&state), before);
    assert_clean(&state);
}

#[test]
fn refresh_library_command_returns_the_outcome() {
    let (_dir, root, state) = library();
    let first = published(&root, &state);
    let app = tauri::test::mock_app();
    app.manage(state.clone());
    let outcome = tauri::async_runtime::block_on(refresh_library(
        LIB.into(),
        "command-1".into(),
        Some(first.catalog_token.clone()),
        app.state::<BackendState>(),
    ))
    .unwrap();
    assert_eq!(outcome, plain("unchanged"));
    assert_eq!(
        serde_json::to_value(&outcome).unwrap(),
        serde_json::json!({"status": "unchanged", "committed": false, "result": null})
    );
    assert_clean(&state);
}

#[test]
fn refresh_library_stale_messages_pinned() {
    // Built with `concat!` so this file never matches its own needles.
    let needles = [
        concat!("rescan before ", "editing"),
        concat!("rescan before ", "deleting"),
        concat!("rescan before ", "renaming or moving"),
    ];
    let sources = [
        include_str!("backend.rs"),
        include_str!("manifest.rs"),
        include_str!("asset_operations.rs"),
        include_str!("asset_move.rs"),
        include_str!("milestone5.rs"),
        include_str!("tag_rename.rs"),
    ];
    let mut found = BTreeSet::new();
    for source in sources {
        for needle in needles {
            for (at, _) in source.match_indices(needle) {
                let start = source[..at].rfind('"').expect("literal start") + 1;
                let end = at + source[at..].find('"').expect("literal end");
                let literal = &source[start..end];
                if !literal.starts_with("Duplicate metadata UUID") {
                    found.insert(literal.to_string());
                }
            }
        }
    }
    let listed: Vec<String> =
        serde_json::from_str(include_str!("../../fixtures/stale-messages.json")).unwrap();
    let expected: BTreeSet<String> = listed.iter().cloned().collect();
    assert_eq!(listed.len(), 10);
    assert_eq!(expected.len(), listed.len(), "fixture has duplicates");
    assert_eq!(found, expected);
}

/// The frontend refreshes once when Reconnect or Remove missing entry fails with one of these endings.
#[test]
fn refresh_library_stale_messages_repair_endings_pinned() {
    let endings = [MissingRepair::Reconnect, MissingRepair::Remove]
        .map(|repair| format!("rescan before {}", repair.before()));
    let listed: Vec<String> =
        serde_json::from_str(include_str!("../../fixtures/stale-repair-endings.json")).unwrap();
    assert_eq!(listed, endings);
}

#[cfg(not(feature = "refresh-debug-counter"))]
#[test]
fn refresh_library_debug_counter_off_by_default() {
    // Compile-time: the default build cannot enable the feature.
    const { assert!(!cfg!(feature = "refresh-debug-counter")) };
    // The counter exists only under the feature, and no default feature enables it.
    // Windows checkouts may use CRLF, so compare with LF line endings.
    let backend = include_str!("backend.rs").replace("\r\n", "\n");
    assert!(backend
        .contains("#[cfg(feature = \"refresh-debug-counter\")]\nstatic REFRESH_STARTS: AtomicU64"));
    let cargo = include_str!("../Cargo.toml").replace("\r\n", "\n");
    assert!(cargo.contains("\n[features]\nrefresh-debug-counter = []\n"));
    assert!(!cargo
        .lines()
        .any(|line| line.trim_start().starts_with("default")));
}

#[cfg(feature = "refresh-debug-counter")]
#[test]
fn refresh_library_debug_counter_counts_starts() {
    let (_dir, _root, state) = library();
    let before = REFRESH_STARTS.load(Ordering::Relaxed);
    refresh(&state, "refresh-1", None).unwrap();
    assert!(REFRESH_STARTS.load(Ordering::Relaxed) > before);
}

#[test]
fn cancel_scan_async_does_not_block() {
    let (_dir, _root, state) = library();
    let flag = Arc::new(AtomicBool::new(false));
    state
        .inner
        .lock()
        .unwrap()
        .scan_cancellations
        .insert((LIB.into(), "held".into()), flag.clone());
    let app = tauri::test::mock_app();
    app.manage(state.clone());
    let (locked_tx, locked_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let holder_state = state.clone();
    let holder = std::thread::spawn(move || {
        let _guard = holder_state.inner.lock().unwrap();
        locked_tx.send(()).unwrap();
        // Self-release, so a blocking cancel fails the timing check instead of hanging.
        let _ = release_rx.recv_timeout(Duration::from_secs(2));
    });
    locked_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let mut future = std::pin::pin!(cancel_scan(
        LIB.into(),
        "held".into(),
        app.state::<BackendState>()
    ));
    let mut context = std::task::Context::from_waker(std::task::Waker::noop());
    let start = Instant::now();
    let first = future.as_mut().poll(&mut context);
    let polled = start.elapsed();
    let _ = release_tx.send(());
    holder.join().unwrap();
    assert!(
        first.is_pending(),
        "cancel_scan finished while the lock was held"
    );
    assert!(
        polled < Duration::from_millis(100),
        "first poll took {polled:?}"
    );
    assert_eq!(tauri::async_runtime::block_on(future), Ok(true));
    assert!(flag.load(Ordering::Relaxed));
}

// T7: watch arming against the real backend state.

use crate::watch::{self, DegradeReason, SignalKind, WatchArm, WatchSignal, WatchState};

fn arm_through_backend(
    backend: &BackendState,
    watches: &WatchState,
    token: u64,
    enabled: bool,
) -> (WatchArm, Vec<WatchSignal>) {
    let (root_text, settings_dir) = backend.watch_root_text(LIB).unwrap();
    let (tx, rx) = mpsc::channel();
    let (arm, leftover) = watch::arm_library(
        watches,
        token,
        LIB,
        &root_text,
        &[watch::normalize_dir(&settings_dir)],
        Path::new("/nonexistent-home"),
        enabled,
        move |signal| {
            let _ = tx.send(signal);
        },
    );
    drop(leftover);
    std::thread::sleep(Duration::from_millis(300));
    (arm, rx.try_iter().collect())
}

fn installed(watches: &WatchState) -> Option<(u64, String)> {
    watch::active_summary(watches)
}

#[test]
fn watch_root_text_reads_settings_without_touching_the_library() {
    let (dir, root, state) = library();
    let (text, settings_dir) = state.watch_root_text(LIB).unwrap();
    assert_eq!(text, root.to_str().unwrap());
    assert_eq!(settings_dir, dir.path());
    assert_eq!(
        state.watch_root_text("other").unwrap_err().message,
        "Unknown library ID"
    );
}

#[test]
fn watch_library_arms_a_local_library_healthy() {
    let (_dir, _root, state) = library();
    let watches = WatchState::default();
    let token = watches.allocate();
    let (arm, signals) = arm_through_backend(&state, &watches, token, true);
    assert_eq!(
        arm,
        WatchArm {
            token,
            healthy: true,
            reason: None
        }
    );
    assert!(signals.is_empty());
    assert_eq!(installed(&watches), Some((token, LIB.into())));
}

#[test]
fn watch_library_kill_switch_reports_watcher_disabled_once_without_a_watcher() {
    let (_dir, _root, state) = library();
    let watches = WatchState::default();
    let token = watches.allocate();
    let (arm, signals) = arm_through_backend(&state, &watches, token, false);
    assert_eq!(
        arm,
        WatchArm {
            token,
            healthy: false,
            reason: Some(DegradeReason::WatcherDisabled)
        }
    );
    assert!(!watch::reason_is_transient(DegradeReason::WatcherDisabled));
    assert_eq!(
        signals,
        vec![WatchSignal {
            token,
            kind: SignalKind::Degraded {
                reason: DegradeReason::WatcherDisabled
            }
        }]
    );
    assert_eq!(installed(&watches), None);
}

#[test]
fn watch_library_missing_root_is_a_transient_unhealthy_arm() {
    let (_dir, root, state) = library();
    let offline = root.with_file_name("offline");
    fs::rename(&root, &offline).unwrap();
    let watches = WatchState::default();
    let token = watches.allocate();
    let (arm, signals) = arm_through_backend(&state, &watches, token, true);
    fs::rename(&offline, &root).unwrap();
    assert_eq!(arm.reason, Some(DegradeReason::WatchUnavailable));
    assert!(!arm.healthy);
    assert_eq!(signals.len(), 1);
    assert_eq!(installed(&watches), None);
}

#[test]
fn watch_removing_the_active_library_fences_its_in_flight_arm() {
    let (_dir, _root, state) = library();
    state
        .mutate(|inner| {
            inner.active_library_id = Some(LIB.into());
            Ok(())
        })
        .unwrap();
    let watches = WatchState::default();
    let token = watches.allocate();
    let (root_text, _) = state.watch_root_text(LIB).unwrap();
    let after = remove_library_watched(&state, &watches, LIB).unwrap();
    assert_eq!(after.active_library_id, None);
    let (arm, leftover) = watch::arm_library(
        &watches,
        token,
        LIB,
        &root_text,
        &[],
        Path::new("/nonexistent-home"),
        true,
        |_| {},
    );
    drop(leftover);
    assert_eq!(arm.reason, Some(DegradeReason::WatchUnavailable));
    assert_eq!(installed(&watches), None);
}

#[test]
fn watch_in_flight_arm_survives_removing_another_library_and_reactivating() {
    let (dir, _root, state) = library();
    let other = dir.path().join("other");
    fs::create_dir(&other).unwrap();
    state
        .mutate(|inner| {
            inner.libraries.push(LibrarySummary {
                id: "other".into(),
                name: "Other".into(),
                root_path: fs::canonicalize(&other).unwrap().to_str().unwrap().into(),
                asset_count: 0,
                last_scan_at: None,
            });
            inner.active_library_id = Some(LIB.into());
            Ok(())
        })
        .unwrap();
    let watches = WatchState::default();
    let token = watches.allocate();
    remove_library_watched(&state, &watches, "other").unwrap();
    activate_library_watched(&state, &watches, LIB).unwrap();
    let (arm, signals) = arm_through_backend(&state, &watches, token, true);
    assert!(arm.healthy, "{arm:?}");
    assert!(signals.is_empty());
    assert_eq!(installed(&watches), Some((token, LIB.into())));
}

#[test]
fn watch_switching_libraries_disarms_and_a_failed_remove_does_not() {
    let (dir, _root, state) = library();
    state
        .mutate(|inner| {
            inner.active_library_id = Some(LIB.into());
            Ok(())
        })
        .unwrap();
    let watches = WatchState::default();
    let token = watches.allocate();
    let (arm, _) = arm_through_backend(&state, &watches, token, true);
    assert!(arm.healthy);
    // A remove that fails to save changes nothing, so the watch stays.
    let settings_path = dir.path().join("settings.json");
    fs::remove_file(&settings_path).unwrap();
    fs::create_dir(&settings_path).unwrap();
    assert!(remove_library_watched(&state, &watches, LIB).is_err());
    assert_eq!(installed(&watches), Some((token, LIB.into())));
    fs::remove_dir(&settings_path).unwrap();
    // A successful remove of the active library disarms it.
    remove_library_watched(&state, &watches, LIB).unwrap();
    assert_eq!(installed(&watches), None);
}

// T16 review fixes.

#[test]
fn refresh_library_commits_when_the_snapshot_rows_were_patched_in_place() {
    // An in-place edit (notes, Trash, rename apply) patches the snapshot rows but not its token; a later
    // refresh whose disk matches the old token must still re-record the snapshot.
    let (_dir, root, state) = library();
    let first = published(&root, &state);
    {
        let mut inner = state.inner.lock().unwrap();
        let snapshot = inner.scan_snapshots.get_mut(LIB).unwrap();
        let row = snapshot
            .assets
            .values_mut()
            .find(|asset| asset.relative_path == "model.stl")
            .unwrap();
        row.tags = vec!["patched-in-place".into()];
    }
    let outcome = refresh(&state, "refresh-1", Some(&first.catalog_token)).unwrap();
    assert_eq!(outcome.status, "unchanged");
    assert!(outcome.committed, "patched snapshot rows force a commit");
    let inner = state.inner.lock().unwrap();
    let snapshot = &inner.scan_snapshots[LIB];
    assert!(snapshot.assets.values().all(|asset| asset.tags.is_empty()));
    assert_eq!(snapshot.token, first.catalog_token);
}

#[test]
fn refresh_library_cancel_still_reaches_a_removed_librarys_refresh() {
    let (_dir, root, state) = library();
    let first = published(&root, &state);
    let watches = WatchState::default();
    let cancelled = std::cell::Cell::new(None);
    let outcome = refresh_blocking(
        &state,
        LIB,
        "refresh-removed",
        Some(&first.catalog_token),
        || {
            remove_library_watched(&state, &watches, LIB).unwrap();
            cancelled.set(Some(cancel_scan_domain(&state, LIB, "refresh-removed")));
        },
        || {},
    )
    .unwrap();
    assert_eq!(cancelled.take().unwrap(), Ok(true));
    assert_eq!(outcome.status, "cancelled");
    assert_clean(&state);
    assert_eq!(
        cancel_scan_domain(&state, LIB, "never-registered")
            .unwrap_err()
            .message,
        "Unknown library ID"
    );
}

#[test]
fn refresh_library_folder_unavailable_message_is_pinned() {
    // The frontend maps this exact message to "Library folder unavailable" and re-arms the watch on recovery.
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/refresh-messages.json")).unwrap();
    let error = AppError::scan(Path::new("/missing"), "Library root unavailable");
    assert_eq!(fixture["folderUnavailable"], error.message.as_str());
}

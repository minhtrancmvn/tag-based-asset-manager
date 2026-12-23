use super::*;
use std::time::{Duration, Instant};

/// Replays events at the given offsets (ms) and polls every 100 ms up to
/// `end_ms`, delivering a tick's events before its poll. Returns the offsets
/// (ms) at which the coalescer fired.
fn fire_times(events_ms: &[u64], end_ms: u64) -> Vec<u64> {
    let start = Instant::now();
    let mut coalescer = Coalescer::default();
    let mut events = events_ms.iter().copied().peekable();
    let mut fired = Vec::new();
    for tick in (0..=end_ms).step_by(100) {
        while let Some(at) = events.next_if(|&at| at <= tick) {
            coalescer.on_event(start + Duration::from_millis(at));
        }
        if coalescer.poll(start + Duration::from_millis(tick)) {
            fired.push(tick);
        }
    }
    fired
}

#[test]
fn watch_coalescer_fires_a_single_event_after_two_quiet_seconds() {
    assert_eq!(fire_times(&[0], 10_000), vec![2_000]);
}

#[test]
fn watch_coalescer_fires_continuous_events_first_at_thirty_seconds() {
    let events: Vec<u64> = (0..=40_000).step_by(500).collect();
    assert_eq!(fire_times(&events, 40_000).first(), Some(&30_000));
}

#[test]
fn watch_coalescer_limits_events_every_three_seconds_to_seven_signals() {
    let events: Vec<u64> = (0..=120_000).step_by(3_000).collect();
    let fired = fire_times(&events, 125_000);
    assert!(fired.len() <= 7, "fired {fired:?}");
    // The first four signals in a minute use the short gap; after that activity is sustained and the gap is 30 s.
    assert!(
        fired[3..]
            .windows(2)
            .all(|pair| pair[1] - pair[0] >= 30_000),
        "fired {fired:?}"
    );
}

#[test]
fn watch_coalescer_allows_four_quick_signals_a_minute_then_spaces_them_thirty_seconds() {
    // T17: Finder changes about 8 s apart; the first four show within seconds.
    let events = [0, 8_000, 16_000, 24_000, 32_000, 40_000];
    assert_eq!(
        fire_times(&events, 70_000),
        vec![2_000, 10_000, 18_000, 26_000, 56_000]
    );
}

#[test]
fn watch_coalescer_resets_the_burst_after_a_minute_without_signals() {
    let events = [0, 8_000, 16_000, 24_000, 100_000, 108_000];
    assert_eq!(
        fire_times(&events, 120_000),
        vec![2_000, 10_000, 18_000, 26_000, 102_000, 110_000]
    );
}

#[test]
fn watch_coalescer_keeps_the_thirty_second_gap_after_a_forced_signal() {
    // 40 s of events: MAX_WAIT forces the first signal, and the tail must still wait the full gap. A later
    // change inside the same activity waits the full gap too, until a minute passes without a signal.
    let mut events: Vec<u64> = (0..=40_000).step_by(500).collect();
    events.push(62_000);
    assert_eq!(fire_times(&events, 100_000), vec![30_000, 60_000, 90_000]);
}

#[test]
fn watch_coalescer_keeps_a_continuous_stream_thirty_seconds_apart() {
    let events: Vec<u64> = (0..=100_000).step_by(500).collect();
    let fired = fire_times(&events, 100_000);
    assert!(fired.len() >= 2, "fired {fired:?}");
    assert!(
        fired.windows(2).all(|pair| pair[1] - pair[0] >= 30_000),
        "fired {fired:?}"
    );
}

#[test]
fn watch_coalescer_fires_a_later_burst_once_two_seconds_after_its_last_event() {
    assert_eq!(
        fire_times(&[0, 62_000, 62_500, 63_000], 80_000),
        vec![2_000, 65_000]
    );
}

#[test]
fn watch_coalescer_uses_a_short_gap_after_a_lone_signal() {
    // T16 (readiness I3): an edit's own sidecar signal must not hold back the next outside change for 30 s.
    assert_eq!(fire_times(&[0, 10_000], 20_000), vec![2_000, 12_000]);
    assert_eq!(fire_times(&[0, 4_000], 20_000), vec![2_000, 7_000]);
}

#[test]
fn watch_coalescer_stays_silent_without_events() {
    assert!(fire_times(&[], 120_000).is_empty());
}

fn root() -> PathBuf {
    PathBuf::from("/Library Root")
}

fn relevant(names: &[&str]) -> bool {
    let paths: Vec<PathBuf> = names.iter().map(|name| root().join(name)).collect();
    event_is_relevant(&paths, &[PathBuf::from("/App Data")])
}

#[test]
fn watch_filter_keeps_sidecars_and_their_conflict_copies() {
    for name in [
        ".asset-tags.json",
        ".asset-tags (1).json",
        ".asset-tags-PC.json",
        "Models/part.stl",
    ] {
        assert!(relevant(&[name]), "{name} should be relevant");
    }
}

#[test]
fn watch_filter_drops_temporary_sidecars_and_finder_files() {
    assert!(!relevant(&[".asset-tags.tmp-x", ".DS_Store"]));
    assert!(!relevant(&["Models/Thumbs.db", "Models/thumbs.DB"]));
    assert!(!relevant(&[".settings-1234"]));
}

#[test]
fn watch_filter_drops_paths_under_excluded_directories() {
    let paths = [
        PathBuf::from("/App Data/settings.json"),
        PathBuf::from("/App Data/cache/x"),
    ];
    assert!(!event_is_relevant(&paths, &[PathBuf::from("/App Data")]));
    // A sibling whose name only starts with the excluded name is not under it.
    assert!(event_is_relevant(
        &[PathBuf::from("/App Data 2/model.stl")],
        &[PathBuf::from("/App Data")]
    ));
}

#[test]
fn watch_filter_drops_trash_and_index_folders() {
    assert!(!relevant(&[
        "X/$RECYCLE.BIN/a.stl",
        "X/.Spotlight-V100/store.db"
    ]));
    assert!(!relevant(&[
        "$Recycle.Bin/S-1-5/a.stl",
        ".Trashes/501/a.stl"
    ]));
}

#[test]
fn watch_filter_treats_an_empty_list_and_mixed_batches_as_relevant() {
    assert!(event_is_relevant(&[], &[]));
    assert!(relevant(&[".DS_Store", "Models/part.stl"]));
}

#[test]
fn watch_classifier_reports_non_local_and_local_volumes() {
    let home = Path::new("/Users/me");
    assert_eq!(
        classify(Path::new("/Volumes/share/lib"), "smbfs", false, home),
        VolumeKind::NonLocal
    );
    assert_eq!(
        classify(Path::new("/Users/me/Models"), "apfs", true, home),
        VolumeKind::Local
    );
}

#[test]
fn watch_classifier_matches_no_alert_root_prefixes_on_the_root_only() {
    let home = Path::new("/Users/me");
    let prefixes = ["Library/CloudStorage/Example-"];
    let under = Path::new("/Users/me/Library/CloudStorage/Example-Account/Models");
    let outside = Path::new("/Users/me/Library/CloudStorage/Other-Account/Models");
    assert_eq!(
        classify_with(under, "apfs", true, home, &prefixes, &[]),
        VolumeKind::NoAlerts
    );
    assert_eq!(
        classify_with(outside, "apfs", true, home, &prefixes, &[]),
        VolumeKind::Local
    );
    // Outside the home folder, a relative prefix never matches.
    assert_eq!(
        classify_with(
            Path::new("/Library/CloudStorage/Example-x"),
            "apfs",
            true,
            home,
            &prefixes,
            &[]
        ),
        VolumeKind::Local
    );
}

#[test]
fn watch_classifier_treats_cloudmounter_volumes_as_no_alert() {
    // S4 2026-11-28: CloudMounter's Windows drive raised no change events.
    let home = Path::new(r"C:\Users\me");
    for name in ["CloudMounter/googledrive", "CloudMounter/dropbox"] {
        assert_eq!(
            classify(Path::new(r"Z:\Models"), name, false, home),
            VolumeKind::NoAlerts
        );
        assert_eq!(
            classify(Path::new(r"Z:\Models"), name, true, home),
            VolumeKind::NoAlerts
        );
    }
    assert_eq!(
        classify(Path::new(r"D:\Models"), "NTFS", true, home),
        VolumeKind::Local
    );
    // S2 2026-11-28: every macOS cloud service raised events.
    assert!(NO_ALERT_ROOT_PREFIXES.is_empty());
}

#[test]
fn watch_reason_is_transient_only_for_watch_failures() {
    for (reason, transient) in [
        (DegradeReason::WatchUnavailable, true),
        (DegradeReason::WatchError, true),
        (DegradeReason::VolumeNonLocal, false),
        (DegradeReason::VolumeNoAlerts, false),
        (DegradeReason::WatcherDisabled, false),
    ] {
        assert_eq!(reason_is_transient(reason), transient, "{reason:?}");
    }
}

#[test]
fn watch_signal_serializes_to_the_golden_json() {
    let changed = WatchSignal {
        token: 7,
        kind: SignalKind::Changed,
    };
    assert_eq!(
        serde_json::to_string(&changed).unwrap(),
        r#"{"token":7,"kind":"changed"}"#
    );
    for (reason, text) in [
        (DegradeReason::WatchUnavailable, "watch-unavailable"),
        (DegradeReason::WatchError, "watch-error"),
        (DegradeReason::VolumeNonLocal, "volume-non-local"),
        (DegradeReason::VolumeNoAlerts, "volume-no-alerts"),
        (DegradeReason::WatcherDisabled, "watcher-disabled"),
    ] {
        let degraded = WatchSignal {
            token: 8,
            kind: SignalKind::Degraded { reason },
        };
        assert_eq!(
            serde_json::to_string(&degraded).unwrap(),
            format!(r#"{{"token":8,"kind":"degraded","reason":"{text}"}}"#)
        );
    }
}

#[test]
fn watch_win32_root_strips_the_verbatim_prefix_for_drive_and_unc_roots() {
    let wide = |text: &str| text.encode_utf16().collect::<Vec<u16>>();
    for (volume, plain) in [
        (r"\\?\D:\", r"D:\"),
        (r"\\?\UNC\server\share\", r"\\server\share\"),
        (r"D:\", r"D:\"),
        (r"\\?\Volume{0b1c}\", r"\\?\Volume{0b1c}\"),
    ] {
        assert_eq!(win32_root(&wide(volume)), wide(plain), "{volume}");
    }
}

#[cfg(target_os = "macos")]
#[test]
fn watch_volume_info_reads_the_temp_volume() {
    let dir = tempfile::tempdir().unwrap();
    let (name, local) = volume_info(dir.path()).unwrap();
    assert!(!name.is_empty());
    assert!(local, "{name} temp volume should be local");
    assert_eq!(
        classify(dir.path(), &name, local, Path::new("/nonexistent-home")),
        VolumeKind::Local
    );
}

// T6: the watcher thread.

use std::sync::atomic::AtomicBool;
use std::sync::mpsc;

const FS_TIMEOUT: Duration = Duration::from_secs(if cfg!(windows) { 20 } else { 10 });

fn changed(token: u64) -> WatchSignal {
    WatchSignal {
        token,
        kind: SignalKind::Changed,
    }
}

/// A canonical temp root created a moment before watching starts, so its own
/// creation is in the past for the OS event stream.
fn settled_root() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(dir.path()).unwrap();
    std::thread::sleep(Duration::from_millis(1_000));
    (dir, root)
}

fn start(root: &Path, token: u64) -> (LibraryWatcher, mpsc::Receiver<WatchSignal>) {
    let (tx, rx) = mpsc::channel();
    let sink = move |signal| {
        let _ = tx.send(signal);
    };
    (
        LibraryWatcher::start(root, Vec::new(), token, sink).unwrap(),
        rx,
    )
}

#[test]
fn watch_watcher_reports_a_new_file() {
    let (_dir, root) = settled_root();
    let (_watcher, rx) = start(&root, 11);
    std::fs::write(root.join("model.stl"), b"asset").unwrap();
    assert_eq!(rx.recv_timeout(FS_TIMEOUT), Ok(changed(11)));
}

#[test]
fn watch_watcher_reports_a_sidecar_only_write() {
    let (_dir, root) = settled_root();
    let (_watcher, rx) = start(&root, 12);
    std::fs::write(root.join(".asset-tags.json"), b"{}").unwrap();
    assert_eq!(rx.recv_timeout(FS_TIMEOUT), Ok(changed(12)));
}

#[test]
fn watch_watcher_stays_armed_while_idle() {
    let (_dir, root) = settled_root();
    let (watcher, rx) = start(&root, 13);
    let deadline = Instant::now() + Duration::from_secs(2);
    while let Some(left) = deadline.checked_duration_since(Instant::now()) {
        if let Ok(signal) = rx.recv_timeout(left) {
            assert_eq!(signal.kind, SignalKind::Changed, "idle watcher degraded");
        }
    }
    assert!(watcher.is_running());
}

#[test]
fn watch_watcher_drop_joins_the_thread() {
    let (_dir, root) = settled_root();
    let (watcher, _rx) = start(&root, 14);
    let (done_tx, done_rx) = mpsc::channel();
    std::thread::spawn(move || {
        drop(watcher);
        let _ = done_tx.send(());
    });
    assert!(
        done_rx.recv_timeout(Duration::from_secs(5)).is_ok(),
        "drop did not join within 5 s"
    );
}

#[test]
fn watch_watcher_rejects_a_missing_root() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("missing");
    assert!(LibraryWatcher::start(&missing, Vec::new(), 15, |_| {}).is_err());
}

/// Runs `run_loop` on a thread with an injected event channel.
fn injected(
    token: u64,
) -> (
    mpsc::Sender<notify::Result<notify::Event>>,
    mpsc::Receiver<WatchSignal>,
    Arc<AtomicBool>,
    std::thread::JoinHandle<()>,
) {
    let (event_tx, event_rx) = mpsc::channel();
    let (signal_tx, signal_rx) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let excluded = vec![PathBuf::from("/App Data")];
    let thread = std::thread::spawn(move || {
        run_loop(&event_rx, &thread_stop, &excluded, token, &|signal| {
            let _ = signal_tx.send(signal);
        })
    });
    (event_tx, signal_rx, stop, thread)
}

fn joins_within(thread: std::thread::JoinHandle<()>, limit: Duration) -> bool {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = thread.join();
        let _ = tx.send(());
    });
    rx.recv_timeout(limit).is_ok()
}

#[test]
fn watch_run_loop_reports_a_watch_error_once_and_exits() {
    let (events, signals, _stop, thread) = injected(21);
    events
        .send(Err(notify::Error::generic("injected failure")))
        .unwrap();
    assert_eq!(
        signals.recv_timeout(Duration::from_secs(5)),
        Ok(WatchSignal {
            token: 21,
            kind: SignalKind::Degraded {
                reason: DegradeReason::WatchError
            }
        })
    );
    assert!(joins_within(thread, Duration::from_secs(5)));
    assert!(signals.try_recv().is_err(), "only one signal");
}

#[test]
fn watch_run_loop_treats_a_rescan_flag_as_a_change() {
    let (events, signals, _stop, _thread) = injected(22);
    let rescan = notify::Event::new(notify::EventKind::Other).set_flag(notify::event::Flag::Rescan);
    events.send(Ok(rescan)).unwrap();
    assert_eq!(
        signals.recv_timeout(Duration::from_secs(5)),
        Ok(changed(22))
    );
}

#[test]
fn watch_run_loop_ignores_junk_only_events() {
    let (events, signals, _stop, _thread) = injected(23);
    let junk = notify::Event::new(notify::EventKind::Any)
        .add_path(PathBuf::from("/Library Root/.DS_Store"))
        .add_path(PathBuf::from("/App Data/settings.json"));
    events.send(Ok(junk)).unwrap();
    assert!(signals.recv_timeout(Duration::from_secs(3)).is_err());
    let real = notify::Event::new(notify::EventKind::Any)
        .add_path(PathBuf::from("/Library Root/model.stl"));
    events.send(Ok(real)).unwrap();
    assert_eq!(
        signals.recv_timeout(Duration::from_secs(5)),
        Ok(changed(23))
    );
}

#[test]
fn watch_run_loop_exits_on_stop_or_a_closed_channel() {
    let (_events, _signals, stop, thread) = injected(24);
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    assert!(joins_within(thread, Duration::from_secs(2)));
    let (events, _signals, _stop, thread) = injected(25);
    drop(events);
    assert!(joins_within(thread, Duration::from_secs(2)));
}

#[test]
fn watch_watcher_matches_canonical_excluded_dirs_through_a_non_canonical_root() {
    // notify 9 reports event paths in the form passed to `watch()`; the
    // excluded folders arrive canonical, so the root must be canonical too.
    let dir = tempfile::tempdir().unwrap();
    let excluded = dir.path().join("app-data");
    std::fs::create_dir(&excluded).unwrap();
    let excluded = std::fs::canonicalize(&excluded).unwrap();
    std::thread::sleep(Duration::from_millis(1_000));
    let (tx, rx) = mpsc::channel();
    let _watcher = LibraryWatcher::start(dir.path(), vec![excluded.clone()], 16, move |signal| {
        let _ = tx.send(signal);
    })
    .unwrap();
    std::fs::write(excluded.join("settings.json"), b"{}").unwrap();
    assert!(
        rx.recv_timeout(Duration::from_secs(5)).is_err(),
        "a write in an excluded folder raised a signal"
    );
    std::fs::write(dir.path().join("model.stl"), b"asset").unwrap();
    assert_eq!(rx.recv_timeout(FS_TIMEOUT), Ok(changed(16)));
}

// T7: watch state, tokens and fences.

fn tempdir_watcher(token: u64) -> (tempfile::TempDir, LibraryWatcher) {
    let dir = tempfile::tempdir().unwrap();
    let watcher = LibraryWatcher::start(dir.path(), Vec::new(), token, |_| {}).unwrap();
    (dir, watcher)
}

fn active_watch(state: &WatchState) -> Option<(u64, String)> {
    state
        .lock()
        .active
        .as_ref()
        .map(|active| (active.token, active.library_id.clone()))
}

fn install_new(state: &WatchState, token: u64, library_id: &str) -> (bool, tempfile::TempDir) {
    let (dir, watcher) = tempdir_watcher(token);
    let (installed, leftover) = install(
        state,
        ActiveWatch {
            token,
            library_id: library_id.into(),
            watcher,
        },
    );
    drop(leftover);
    (installed, dir)
}

#[test]
fn watch_state_tokens_start_at_one() {
    let state = WatchState::default();
    assert_eq!(state.allocate(), 1);
    assert_eq!(state.allocate(), 2);
}

#[test]
fn watch_state_out_of_order_arms_keep_the_higher_token() {
    let state = WatchState::default();
    let first = state.allocate();
    let second = state.allocate();
    let (installed, _a) = install_new(&state, second, "A");
    assert!(installed);
    let (installed, _b) = install_new(&state, first, "A");
    assert!(!installed, "an older arm never replaces a newer one");
    assert_eq!(active_watch(&state), Some((second, "A".into())));
}

#[test]
fn watch_state_never_installs_at_or_below_the_fence() {
    let state = WatchState::default();
    let tokens: Vec<u64> = (0..3).map(|_| state.allocate()).collect();
    drop(unwatch(&state, tokens[1]));
    let (installed, _a) = install_new(&state, tokens[1], "A");
    assert!(!installed);
    let (installed, _b) = install_new(&state, tokens[0], "A");
    assert!(!installed);
    let (installed, _c) = install_new(&state, tokens[2], "A");
    assert!(installed);
}

#[test]
fn watch_state_unwatch_of_an_older_token_keeps_the_newer_watch() {
    let state = WatchState::default();
    let old = state.allocate();
    let newer = state.allocate();
    let (_, _dir) = install_new(&state, newer, "A");
    assert!(unwatch(&state, old).is_none());
    assert_eq!(active_watch(&state), Some((newer, "A".into())));
    assert!(unwatch(&state, newer).is_some());
    assert_eq!(active_watch(&state), None);
}

#[test]
fn watch_state_disarm_unless_keeps_the_matching_library() {
    let state = WatchState::default();
    let token = state.allocate();
    let (_, _dir) = install_new(&state, token, "A");
    assert!(disarm_unless(&state, Some("A")).is_none());
    assert_eq!(active_watch(&state), Some((token, "A".into())));
    assert!(disarm_unless(&state, Some("B")).is_some());
    assert_eq!(active_watch(&state), None);
}

#[test]
fn watch_state_disarm_unless_none_drops_any_watch() {
    let state = WatchState::default();
    let token = state.allocate();
    let (_, _dir) = install_new(&state, token, "A");
    assert!(disarm_unless(&state, None).is_some());
    assert_eq!(active_watch(&state), None);
}

#[test]
fn watch_state_fences_an_arm_allocated_before_a_library_switch() {
    // No watch installed: A's arm was allocated before the switch to B.
    let state = WatchState::default();
    let token = state.allocate();
    assert!(disarm_unless(&state, Some("B")).is_none());
    let (installed, _dir) = install_new(&state, token, "A");
    assert!(!installed);
}

#[test]
fn watch_state_fresh_disarm_then_first_arm_installs() {
    let state = WatchState::default();
    assert!(disarm_unless(&state, Some("C")).is_none());
    let token = state.allocate();
    assert_eq!(token, 1);
    let (installed, _dir) = install_new(&state, token, "C");
    assert!(installed);
}

#[test]
fn watch_arm_reports_a_fence_rejection_as_transient_and_signals_once() {
    let state = WatchState::default();
    let token = state.allocate();
    drop(disarm_unless(&state, None));
    let dir = tempfile::tempdir().unwrap();
    let (tx, rx) = mpsc::channel();
    let (arm_result, leftover) = arm(&state, token, "A", dir.path(), &[], move |signal| {
        let _ = tx.send(signal);
    });
    assert!(
        leftover.is_some(),
        "the rejected watcher comes back for dropping"
    );
    drop(leftover);
    assert_eq!(
        arm_result,
        WatchArm {
            token,
            healthy: false,
            reason: Some(DegradeReason::WatchUnavailable)
        }
    );
    assert!(reason_is_transient(DegradeReason::WatchUnavailable));
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(1)),
        Ok(WatchSignal {
            token,
            kind: SignalKind::Degraded {
                reason: DegradeReason::WatchUnavailable
            }
        })
    );
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    assert_eq!(active_watch(&state), None);
}

#[test]
fn watch_mac_watcher_flag_is_off_only_for_off() {
    assert!(mac_watcher_enabled(None));
    assert!(mac_watcher_enabled(Some("")));
    assert!(mac_watcher_enabled(Some(" on ")));
    assert!(!mac_watcher_enabled(Some("off")));
    assert!(!mac_watcher_enabled(Some(" OFF ")));
    // build.rs rejects anything else, using the same parser.
    assert_eq!(mac_watcher_setting(Some("maybe")), None);
    assert_eq!(mac_watcher_setting(Some(" Off\n")), Some(false));
    assert_eq!(mac_watcher_setting(None), Some(true));
}

#[test]
fn watch_normalize_dir_returns_a_missing_path_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("not-created-yet");
    assert_eq!(normalize_dir(&missing), missing);
    assert_eq!(
        normalize_dir(dir.path()),
        std::fs::canonicalize(dir.path()).unwrap()
    );
}

#[cfg(windows)]
#[test]
fn watch_normalize_dir_makes_verbatim_event_paths_match_excluded_folders() {
    let dir = tempfile::tempdir().unwrap();
    let excluded = normalize_dir(dir.path());
    assert!(excluded.to_string_lossy().starts_with(r"\\?\"));
    let event = std::fs::canonicalize(dir.path())
        .unwrap()
        .join("settings.json");
    assert!(!event_is_relevant(&[event], &[excluded]));
}

#[test]
fn watch_arm_and_refresh_outcome_serialize_to_the_golden_json() {
    let healthy = WatchArm {
        token: 3,
        healthy: true,
        reason: None,
    };
    assert_eq!(
        serde_json::to_string(&healthy).unwrap(),
        r#"{"token":3,"healthy":true,"reason":null}"#
    );
    let disabled = WatchArm {
        token: 4,
        healthy: false,
        reason: Some(DegradeReason::WatcherDisabled),
    };
    assert_eq!(
        serde_json::to_string(&disabled).unwrap(),
        r#"{"token":4,"healthy":false,"reason":"watcher-disabled"}"#
    );
    let outcome = crate::backend::RefreshOutcome {
        status: "changed",
        committed: true,
        result: Some(crate::backend::ScanResult {
            library_id: "lib".into(),
            scan_id: "scan".into(),
            assets: vec![],
            issues: vec![],
            scanned_at: "2026-11-28T00:00:00.000Z".into(),
            catalog_token: "token".into(),
        }),
        reconcile_in_ms: None,
    };
    assert_eq!(
        serde_json::to_string(&outcome).unwrap(),
        r#"{"status":"changed","committed":true,"result":{"libraryId":"lib","scanId":"scan","assets":[],"issues":[],"scannedAt":"2026-11-28T00:00:00.000Z","catalogToken":"token"}}"#
    );
}

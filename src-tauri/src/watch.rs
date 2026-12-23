//! Background refresh watching (docs/design/background-refresh.md), pure parts:
//! the event coalescer, the junk filter, the volume classifier and the signal
//! sent to the UI, the watcher thread, and the watch state and commands.
//!
//! Release builds abort on panic, so this module forbids the panicking
//! shortcuts outright, like `usage.rs`.
#![deny(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing
)]

use crate::backend::{approved_root, AppError, BackendState};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

type CommandResult<T> = Result<T, AppError>;

/// Quiet time after the last event before a signal.
const QUIET: Duration = Duration::from_secs(2);
/// Longest a pending change waits during a continuous stream of events.
const MAX_WAIT: Duration = Duration::from_secs(30);
/// Shortest gap between two signals during sustained activity.
const MIN_GAP: Duration = Duration::from_secs(30);
/// Shortest gap between the quick signals of a burst, so a few Finder changes each show within seconds.
const SHORT_GAP: Duration = Duration::from_secs(5);
/// Quick signals allowed before activity counts as sustained (T17: a short burst of user changes stays live).
const BURST: u32 = 4;
/// A signal this long after the previous one ends the activity: the burst count starts again.
const SUSTAINED_WINDOW: Duration = Duration::from_secs(60);

/// Turns a stream of file system events into signals sent `QUIET` after the last event or `MAX_WAIT` after the
/// first. The first `BURST` signals of an activity are at least `SHORT_GAP` apart; after that, or after a signal
/// forced by `MAX_WAIT`, activity is sustained and signals are at least `MIN_GAP` apart until a signal comes
/// `SUSTAINED_WINDOW` or more after the previous one.
#[derive(Debug, Default)]
pub(crate) struct Coalescer {
    last_event: Option<Instant>,
    pending_since: Option<Instant>,
    last_sent: Option<Instant>,
    /// Signals sent in the current activity.
    sent_in_activity: u32,
    sustained: bool,
}

impl Coalescer {
    pub(crate) fn on_event(&mut self, now: Instant) {
        self.last_event = Some(now);
        self.pending_since.get_or_insert(now);
    }

    /// True when a signal is due; it then counts as sent.
    pub(crate) fn poll(&mut self, now: Instant) -> bool {
        let Some(pending_since) = self.pending_since else {
            return false;
        };
        let gap = if self.sustained { MIN_GAP } else { SHORT_GAP };
        let gap_ok = self
            .last_sent
            .is_none_or(|sent| now.saturating_duration_since(sent) >= gap);
        let quiet = self
            .last_event
            .is_some_and(|last| now.saturating_duration_since(last) >= QUIET);
        let waited = now.saturating_duration_since(pending_since) >= MAX_WAIT;
        if gap_ok && (quiet || waited) {
            let continues = self
                .last_sent
                .is_some_and(|sent| now.saturating_duration_since(sent) < SUSTAINED_WINDOW);
            if !continues {
                self.sent_in_activity = 0;
                self.sustained = false;
            }
            self.sent_in_activity += 1;
            self.sustained = self.sustained || waited || self.sent_in_activity >= BURST;
            self.pending_since = None;
            self.last_sent = Some(now);
            return true;
        }
        false
    }
}

/// Folders that only ever hold trash or search indexes (compared ignoring ASCII case).
const JUNK_COMPONENTS: &[&str] = &["$RECYCLE.BIN", ".Spotlight-V100", ".Trashes"];
/// File names that never change the catalog (compared ignoring ASCII case).
const JUNK_NAMES: &[&str] = &[".DS_Store", "Thumbs.db"];
/// Our own temporary files: sidecar replacement and settings writes.
const JUNK_PREFIXES: &[&str] = &[".asset-tags.tmp-", ".settings-"];

fn is_junk(path: &Path, excluded_dirs: &[PathBuf]) -> bool {
    if excluded_dirs.iter().any(|dir| path.starts_with(dir)) {
        return true;
    }
    let junk_component = path.components().any(|component| match component {
        Component::Normal(part) => JUNK_COMPONENTS
            .iter()
            .any(|junk| part.eq_ignore_ascii_case(junk)),
        _ => false,
    });
    if junk_component {
        return true;
    }
    let name = path
        .file_name()
        .map(OsStr::to_string_lossy)
        .unwrap_or_default();
    JUNK_NAMES
        .iter()
        .any(|junk| name.eq_ignore_ascii_case(junk))
        || JUNK_PREFIXES.iter().any(|prefix| name.starts_with(prefix))
}

/// Whether an event batch can change the catalog. `excluded_dirs` (the app's
/// data, local-data and cache folders) are canonicalized by the caller, so
/// Windows `\\?\` paths match. An empty batch is relevant: the OS gave no paths.
pub(crate) fn event_is_relevant(paths: &[PathBuf], excluded_dirs: &[PathBuf]) -> bool {
    paths.is_empty() || paths.iter().any(|path| !is_junk(path, excluded_dirs))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum VolumeKind {
    Local,
    NonLocal,
    /// The volume or sync client never raises change events; rely on rescans.
    NoAlerts,
}

/// Approved-root prefixes, relative to the home folder, whose sync client
/// raises no change events. S2 (2026-11-28): every macOS cloud service tested
/// (OneDrive, Dropbox, CloudMounter Google Drive, iCloud Drive) raised events.
pub(crate) const NO_ALERT_ROOT_PREFIXES: &[&str] = &[];
/// File system name prefixes that raise no change events. S4 (2026-11-28):
/// CloudMounter's Windows drive (`CloudMounter/googledrive`) raised none; the
/// whole `CloudMounter/` family is matched.
pub(crate) const NO_ALERT_FS_NAMES: &[&str] = &["CloudMounter/"];

pub(crate) fn classify(root: &Path, fs_name: &str, local: bool, home: &Path) -> VolumeKind {
    classify_with(
        root,
        fs_name,
        local,
        home,
        NO_ALERT_ROOT_PREFIXES,
        NO_ALERT_FS_NAMES,
    )
}

/// Checks, in order: root prefixes (approved root only), file system names, `local`.
fn classify_with(
    root: &Path,
    fs_name: &str,
    local: bool,
    home: &Path,
    root_prefixes: &[&str],
    fs_prefixes: &[&str],
) -> VolumeKind {
    if let Ok(relative) = root.strip_prefix(home) {
        let relative = relative
            .components()
            .map(|component| component.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        if root_prefixes
            .iter()
            .any(|prefix| relative.starts_with(prefix))
        {
            return VolumeKind::NoAlerts;
        }
    }
    if fs_prefixes.iter().any(|prefix| fs_name.starts_with(prefix)) {
        return VolumeKind::NoAlerts;
    }
    if local {
        VolumeKind::Local
    } else {
        VolumeKind::NonLocal
    }
}

/// Why watching gave way to safety rescans.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum DegradeReason {
    WatchUnavailable,
    WatchError,
    VolumeNonLocal,
    VolumeNoAlerts,
    /// The macOS build-time kill switch turned the watcher off.
    WatcherDisabled,
}

/// Whether re-arming could help; volume and build reasons never change.
/// The UI keeps its own copy; this one pins the rule in tests.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn reason_is_transient(reason: DegradeReason) -> bool {
    matches!(
        reason,
        DegradeReason::WatchUnavailable | DegradeReason::WatchError
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum SignalKind {
    Changed,
    Degraded { reason: DegradeReason },
}

/// Sent to the UI over the watch channel. `token` identifies the arm.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct WatchSignal {
    pub token: u64,
    #[serde(flatten)]
    pub kind: SignalKind,
}

/// How long the watcher thread waits for an event before checking `stop`.
const RECEIVE_TICK: Duration = Duration::from_millis(250);

/// One library's OS watch plus the thread that turns its events into signals.
/// `excluded_dirs` must be canonical; the root is canonicalized here. Dropping
/// it stops the thread and joins it, so drop it off the main thread.
pub(crate) struct LibraryWatcher {
    stop: Arc<AtomicBool>,
    watcher: Option<notify::RecommendedWatcher>,
    thread: Option<JoinHandle<()>>,
}

impl LibraryWatcher {
    pub(crate) fn start(
        root: &Path,
        excluded_dirs: Vec<PathBuf>,
        token: u64,
        sink: impl Fn(WatchSignal) + Send + 'static,
    ) -> Result<Self, &'static str> {
        // notify 9 reports event paths in the form passed to `watch()`, and the
        // caller's `excluded_dirs` are canonical, so watch the canonical root.
        let root =
            std::fs::canonicalize(root).map_err(|_| "Could not resolve the library folder")?;
        let (events, receiver) = mpsc::channel();
        let mut watcher =
            notify::recommended_watcher(events).map_err(|_| "Could not create a file watcher")?;
        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(|_| "Could not watch the library folder")?;
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = stop.clone();
        let thread = std::thread::Builder::new()
            .name("library-watch".into())
            .spawn(move || run_loop(&receiver, &thread_stop, &excluded_dirs, token, &sink))
            .map_err(|_| "Could not start the watcher thread")?;
        Ok(Self {
            stop,
            watcher: Some(watcher),
            thread: Some(thread),
        })
    }

    #[cfg(test)]
    fn is_running(&self) -> bool {
        self.thread
            .as_ref()
            .is_some_and(|thread| !thread.is_finished())
    }
}

impl Drop for LibraryWatcher {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        // Dropping the OS watch also closes the event channel.
        drop(self.watcher.take());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The watcher thread: coalesces relevant events into `Changed` signals,
/// reports a watch error once as `Degraded` and exits, and exits on `stop` or
/// when the event channel closes. Split out so tests can inject events.
/// notify 9 delivers Windows read failures as `Err`; FSEvents has no error
/// channel after start, so safety rescans stay the backstop either way.
fn run_loop(
    events: &Receiver<notify::Result<notify::Event>>,
    stop: &AtomicBool,
    excluded_dirs: &[PathBuf],
    token: u64,
    sink: &dyn Fn(WatchSignal),
) {
    let mut coalescer = Coalescer::default();
    loop {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        match events.recv_timeout(RECEIVE_TICK) {
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
            Ok(Ok(event)) => {
                if event.need_rescan() || event_is_relevant(&event.paths, excluded_dirs) {
                    coalescer.on_event(Instant::now());
                }
            }
            Ok(Err(_)) => {
                sink(WatchSignal {
                    token,
                    kind: SignalKind::Degraded {
                        reason: DegradeReason::WatchError,
                    },
                });
                return;
            }
        }
        if coalescer.poll(Instant::now()) {
            sink(WatchSignal {
                token,
                kind: SignalKind::Changed,
            });
        }
    }
}

include!("watch_flag.rs");

/// The macOS kill switch: only `off` turns the watcher off.
pub(crate) fn mac_watcher_enabled(value: Option<&str>) -> bool {
    mac_watcher_setting(value) != Some(false)
}

/// What `watch_library` returns. `healthy` means armed, nothing more: the
/// safety rescans never depend on it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WatchArm {
    pub token: u64,
    pub healthy: bool,
    pub reason: Option<DegradeReason>,
}

/// The one active watch plus the token fence. Tokens come from `next`, which
/// starts at 1, so `next - 1` is the highest token handed out (0 before any).
#[derive(Clone)]
pub(crate) struct WatchState {
    watches: Arc<Mutex<Watches>>,
    next: Arc<AtomicU64>,
}

struct Watches {
    active: Option<ActiveWatch>,
    fence: u64,
}

/// An installed watch. Dropping it joins the watcher thread, so callers drop
/// it in `spawn_blocking`, never under the lock or on the main thread.
pub(crate) struct ActiveWatch {
    token: u64,
    library_id: String,
    /// Held only so dropping the `ActiveWatch` stops and joins the watcher.
    #[allow(dead_code)]
    watcher: LibraryWatcher,
}

impl Default for WatchState {
    fn default() -> Self {
        Self {
            watches: Arc::new(Mutex::new(Watches {
                active: None,
                fence: 0,
            })),
            next: Arc::new(AtomicU64::new(1)),
        }
    }
}

impl WatchState {
    pub(crate) fn allocate(&self) -> u64 {
        self.next.fetch_add(1, Ordering::SeqCst)
    }

    fn highest_allocated(&self) -> u64 {
        self.next.load(Ordering::SeqCst).saturating_sub(1)
    }

    fn lock(&self) -> MutexGuard<'_, Watches> {
        self.watches.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Installs `watch` only if its token is above the fence and above the active
/// watch's token. Returns whether it was installed, and what the caller must
/// drop: the replaced watch, or `watch` itself when rejected.
fn install(state: &WatchState, watch: ActiveWatch) -> (bool, Option<ActiveWatch>) {
    let mut watches = state.lock();
    let newest = watches
        .active
        .as_ref()
        .is_none_or(|active| watch.token > active.token);
    if watch.token > watches.fence && newest {
        let replaced = watches.active.replace(watch);
        (true, replaced)
    } else {
        (false, Some(watch))
    }
}

/// Fences `token` and every older one, and takes the active watch if it is
/// one of them.
pub(crate) fn unwatch(state: &WatchState, token: u64) -> Option<ActiveWatch> {
    let mut watches = state.lock();
    watches.fence = watches.fence.max(token);
    if watches
        .active
        .as_ref()
        .is_some_and(|active| active.token <= token)
    {
        watches.active.take()
    } else {
        None
    }
}

/// After the active library changed: fences every token handed out so far,
/// and takes the active watch unless it belongs to `active_library_id`.
/// Callers invoke it only when the active library ID actually changed, so an
/// in-flight arm for a library that stays active is never fenced.
pub(crate) fn disarm_unless(
    state: &WatchState,
    active_library_id: Option<&str>,
) -> Option<ActiveWatch> {
    let highest = state.highest_allocated();
    let mut watches = state.lock();
    watches.fence = watches.fence.max(highest);
    let keep = match (&watches.active, active_library_id) {
        (Some(active), Some(id)) => active.library_id == id,
        _ => false,
    };
    if keep {
        None
    } else {
        watches.active.take()
    }
}

/// Canonicalizes an excluded folder or `home` outside the locks so Windows
/// `\\?\` event paths match. A missing folder stays as given (and so stays
/// non-verbatim on Windows until the next arm).
pub(crate) fn normalize_dir(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn degrade(token: u64, reason: DegradeReason, sink: &impl Fn(WatchSignal)) -> WatchArm {
    sink(WatchSignal {
        token,
        kind: SignalKind::Degraded { reason },
    });
    WatchArm {
        token,
        healthy: false,
        reason: Some(reason),
    }
}

/// Starts a watcher on `root` and installs it. An unhealthy result sends one
/// `Degraded`. The returned watch (replaced or rejected) must be dropped by
/// the caller off the lock.
fn arm(
    state: &WatchState,
    token: u64,
    library_id: &str,
    root: &Path,
    excluded_dirs: &[PathBuf],
    sink: impl Fn(WatchSignal) + Send + Clone + 'static,
) -> (WatchArm, Option<ActiveWatch>) {
    let watcher = match LibraryWatcher::start(root, excluded_dirs.to_vec(), token, sink.clone()) {
        Ok(watcher) => watcher,
        Err(_) => return (degrade(token, DegradeReason::WatchUnavailable, &sink), None),
    };
    let (installed, leftover) = install(
        state,
        ActiveWatch {
            token,
            library_id: library_id.into(),
            watcher,
        },
    );
    if installed {
        let arm = WatchArm {
            token,
            healthy: true,
            reason: None,
        };
        (arm, leftover)
    } else {
        (
            degrade(token, DegradeReason::WatchUnavailable, &sink),
            leftover,
        )
    }
}

/// The blocking part of `watch_library`: kill switch, root check against the
/// stored text, volume class, then `arm`. Makes library-volume calls, so never
/// run it while holding the backend lock.
#[allow(clippy::too_many_arguments)]
pub(crate) fn arm_library(
    state: &WatchState,
    token: u64,
    library_id: &str,
    root_text: &str,
    excluded_dirs: &[PathBuf],
    home: &Path,
    watcher_enabled: bool,
    sink: impl Fn(WatchSignal) + Send + Clone + 'static,
) -> (WatchArm, Option<ActiveWatch>) {
    if !watcher_enabled {
        return (degrade(token, DegradeReason::WatcherDisabled, &sink), None);
    }
    let Ok(root) = approved_root(root_text) else {
        return (degrade(token, DegradeReason::WatchUnavailable, &sink), None);
    };
    let kind = match volume_info(&root) {
        Ok((fs_name, local)) => classify(&root, &fs_name, local, home),
        Err(_) => return (degrade(token, DegradeReason::WatchUnavailable, &sink), None),
    };
    match kind {
        VolumeKind::Local => arm(state, token, library_id, &root, excluded_dirs, sink),
        VolumeKind::NonLocal => (degrade(token, DegradeReason::VolumeNonLocal, &sink), None),
        VolumeKind::NoAlerts => (degrade(token, DegradeReason::VolumeNoAlerts, &sink), None),
    }
}

#[cfg(test)]
pub(crate) fn active_summary(state: &WatchState) -> Option<(u64, String)> {
    state
        .lock()
        .active
        .as_ref()
        .map(|active| (active.token, active.library_id.clone()))
}

/// Arms a watcher for a library. The token is allocated on entry; the root,
/// volume and watcher work runs in `spawn_blocking`.
#[tauri::command]
pub async fn watch_library(
    library_id: String,
    on_change: Channel<WatchSignal>,
    backend: State<'_, BackendState>,
    watch: State<'_, WatchState>,
    app: AppHandle,
) -> CommandResult<WatchArm> {
    let token = watch.allocate();
    let (root_text, settings_dir) = backend.watch_root_text(&library_id)?;
    let paths = app.path();
    let mut excluded_dirs = vec![settings_dir];
    excluded_dirs.extend(
        [
            paths.app_data_dir(),
            paths.app_local_data_dir(),
            paths.app_cache_dir(),
        ]
        .into_iter()
        .flatten(),
    );
    let home = paths.home_dir().ok();
    let watcher_enabled = !cfg!(target_os = "macos")
        || mac_watcher_enabled(option_env!("TAG_ASSET_MANAGER_MAC_WATCHER"));
    let state = watch.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let excluded_dirs: Vec<PathBuf> =
            excluded_dirs.iter().map(|dir| normalize_dir(dir)).collect();
        let home = home.map(|dir| normalize_dir(&dir)).unwrap_or_default();
        let sink = move |signal: WatchSignal| {
            let _ = on_change.send(signal);
        };
        let (arm, leftover) = arm_library(
            &state,
            token,
            &library_id,
            &root_text,
            &excluded_dirs,
            &home,
            watcher_enabled,
            sink,
        );
        // Off the lock, on this blocking thread.
        drop(leftover);
        arm
    })
    .await
    .map_err(|e| AppError::from(format!("Watch task failed: {e}")))
}

/// Stops the watch for `token` (and fences older arms).
#[tauri::command]
pub async fn unwatch_library(token: u64, watch: State<'_, WatchState>) -> CommandResult<()> {
    let taken = unwatch(&watch, token);
    tauri::async_runtime::spawn_blocking(move || drop(taken))
        .await
        .map_err(|e| AppError::from(format!("Unwatch task failed: {e}")))
}

/// The file system name and whether the volume is local, for `classify`.
#[cfg(target_os = "macos")]
pub(crate) fn volume_info(root: &Path) -> Result<(String, bool), String> {
    use std::ffi::{CStr, CString};
    use std::os::unix::ffi::OsStrExt;

    let path = CString::new(root.as_os_str().as_bytes())
        .map_err(|_| "Library root path contains a NUL byte".to_string())?;
    let mut stats = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: `path` is NUL-terminated and `stats` is valid for writes.
    if unsafe { libc::statfs(path.as_ptr(), stats.as_mut_ptr()) } != 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    // SAFETY: `statfs` returned 0, so it filled `stats`.
    let stats = unsafe { stats.assume_init() };
    let name_bytes: Vec<u8> = stats.f_fstypename.iter().map(|&c| c as u8).collect();
    let name = CStr::from_bytes_until_nul(&name_bytes)
        .map_err(|_| "File system name is not terminated".to_string())?
        .to_string_lossy()
        .into_owned();
    Ok((name, stats.f_flags & (libc::MNT_LOCAL as u32) != 0))
}

/// The file system name and whether the volume is local (`DRIVE_FIXED`), for `classify`.
#[cfg(windows)]
pub(crate) fn volume_info(root: &Path) -> Result<(String, bool), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        GetDriveTypeW, GetVolumeInformationW, GetVolumePathNameW,
    };
    const DRIVE_FIXED: u32 = 3;

    let path: Vec<u16> = root.as_os_str().encode_wide().chain([0]).collect();
    let mut volume = vec![0u16; 32_768];
    // SAFETY: `path` is NUL-terminated; `volume` holds its stated length.
    if unsafe { GetVolumePathNameW(path.as_ptr(), volume.as_mut_ptr(), volume.len() as u32) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let length = volume.iter().position(|&c| c == 0).unwrap_or(volume.len());
    let mut volume = win32_root(volume.get(..length).unwrap_or_default());
    volume.push(0);
    // SAFETY: `volume` is NUL-terminated.
    let drive_type = unsafe { GetDriveTypeW(volume.as_ptr()) };
    let mut fs_name = [0u16; 261];
    // SAFETY: `volume` is NUL-terminated; `fs_name` holds its stated length;
    // the other out-parameters are optional and passed as null.
    let ok = unsafe {
        GetVolumeInformationW(
            volume.as_ptr(),
            std::ptr::null_mut(),
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            fs_name.as_mut_ptr(),
            fs_name.len() as u32,
        )
    };
    if ok == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let length = fs_name
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(fs_name.len());
    let name = String::from_utf16_lossy(fs_name.get(..length).unwrap_or_default());
    Ok((name, drive_type == DRIVE_FIXED))
}

#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) fn volume_info(_root: &Path) -> Result<(String, bool), String> {
    Err("Volume checks are only implemented for macOS and Windows".into())
}

/// `GetVolumePathNameW` keeps a canonical root's `\\?\` prefix, but
/// `GetDriveTypeW` and `GetVolumeInformationW` want plain `D:\` or
/// `\\server\share\` roots. Volume GUID paths stay as they are.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn win32_root(volume: &[u16]) -> Vec<u16> {
    let wide = |text: &str| text.encode_utf16().collect::<Vec<u16>>();
    let verbatim = wide(r"\\?\");
    let unc = wide(r"\\?\UNC\");
    if let Some(rest) = volume.strip_prefix(unc.as_slice()) {
        return wide(r"\\")
            .into_iter()
            .chain(rest.iter().copied())
            .collect();
    }
    if let Some(rest) = volume.strip_prefix(verbatim.as_slice()) {
        let is_drive = matches!(rest, [letter, colon, ..]
            if *colon == u16::from(b':') && u8::try_from(*letter).is_ok_and(|b| b.is_ascii_alphabetic()));
        if is_drive {
            return rest.to_vec();
        }
    }
    volume.to_vec()
}

#[cfg(test)]
#[path = "watch_tests.rs"]
#[allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing
)]
mod tests;

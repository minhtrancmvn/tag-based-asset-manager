use crate::file_id::{self, FileId, RootVolume};
use crate::manifest;
use crate::reconcile_apply::record_scan;
use crate::usage::{self, UsageConsent};
use crate::watch::WatchState;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
#[cfg(feature = "refresh-debug-counter")]
use std::sync::atomic::AtomicU64;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Component, Path, PathBuf},
    rc::Rc,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard, PoisonError, TryLockError,
    },
    time::SystemTime,
};
use tauri::{ipc::Channel, State};
use tauri_plugin_dialog::DialogExt;
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

#[path = "milestone5.rs"]
mod milestone5;
pub use milestone5::*;

#[path = "backup_looks.rs"]
mod backup_looks;

#[path = "backup_settings.rs"]
mod backup_settings;

#[path = "backup_import.rs"]
mod backup_import;
pub use backup_import::{
    __cmd__apply_backup_import, __cmd__preview_backup_import, __cmd__undo_backup_import,
    __tauri_command_name_apply_backup_import, __tauri_command_name_preview_backup_import,
    __tauri_command_name_undo_backup_import, apply_backup_import, preview_backup_import,
    undo_backup_import, ImportState,
};

#[cfg(test)]
#[path = "backup_import_tests.rs"]
mod backup_import_tests;

#[path = "tag_rename.rs"]
mod tag_rename;
pub use tag_rename::{
    __cmd__apply_tag_rename, __cmd__preview_tag_rename, __tauri_command_name_apply_tag_rename,
    __tauri_command_name_preview_tag_rename, apply_tag_rename, preview_tag_rename,
};

#[cfg(test)]
#[path = "update_install_tests.rs"]
mod update_install_tests;

#[cfg(test)]
#[path = "reconcile_apply_tests.rs"]
mod reconcile_apply_tests;

#[cfg(test)]
#[path = "sidecar_lock_tests.rs"]
mod sidecar_lock_tests;

const SETTINGS_VERSION: u32 = 1;
const PROGRESS_INTERVAL: usize = 128;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub message: String,
    #[serde(serialize_with = "crate::shown_path::serialize_shown")]
    pub path: Option<String>,
    pub details: Option<String>,
}

impl From<String> for AppError {
    fn from(message: String) -> Self {
        Self {
            message,
            path: None,
            details: None,
        }
    }
}
impl From<&str> for AppError {
    fn from(message: &str) -> Self {
        message.to_string().into()
    }
}
type CommandResult<T> = Result<T, AppError>;

impl AppError {
    fn at_path(message: impl Into<String>, path: &Path) -> Self {
        Self {
            message: message.into(),
            path: path.to_str().map(str::to_string),
            details: None,
        }
    }

    fn scan(path: &Path, details: impl Into<String>) -> Self {
        Self {
            message: "Could not scan library".into(),
            path: Some(path.to_string_lossy().into_owned()),
            details: Some(details.into()),
        }
    }

    fn save(path: &Path, details: impl Into<String>) -> Self {
        Self {
            message: "Could not save library settings".into(),
            path: Some(path.to_string_lossy().into_owned()),
            details: Some(details.into()),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySummary {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub asset_count: usize,
    pub last_scan_at: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AppTheme {
    #[default]
    Workshop,
    Coral,
    Lavender,
    Ocean,
    Mint,
    Sunset,
    Stone,
    Midnight,
    Rose,
    Peach,
    Ember,
    Amber,
    Meadow,
    Lagoon,
    Glacier,
    Sky,
    Cobalt,
    Iris,
    Plum,
    Aurora,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryState {
    #[serde(serialize_with = "crate::shown_path::serialize_shown_roots")]
    pub libraries: Vec<LibrarySummary>,
    pub active_library_id: Option<String>,
    #[serde(default)]
    pub saved_searches: Vec<SavedSearch>,
    #[serde(default)]
    pub pinned_categories: Vec<PinnedCategory>,
    #[serde(default)]
    pub theme: AppTheme,
    #[serde(default)]
    pub usage: UsageSummary,
}

/// A sidebar category (the part of a tag before its first colon) the user pinned in one library. The name is
/// stored trimmed and lowercase. Pins live in app-data settings next to saved searches, never in library sidecars.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PinnedCategory {
    pub library_id: String,
    pub name: String,
}

/// Usage sharing as the UI should show it. `consent` is the effective choice:
/// `declined` while sharing is stopped but the opt-out isn't saved, which is
/// also the only case where `saved` is false. The client ID is never here.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    pub available: bool,
    pub consent: UsageConsent,
    pub saved: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchFilters {
    pub query: String,
    pub view: SearchView,
    pub match_mode: MatchMode,
    pub kind: SearchKind,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SearchView {
    All,
    Untagged,
    Attention,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MatchMode {
    All,
    Any,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SearchKind {
    All,
    File,
    Folder,
    /// From here on groups of file extensions. Only the page knows which; see `fileTypes.ts`.
    Model,
    Print,
    Picture,
    Document,
    Video,
    Archive,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedSearch {
    pub id: String,
    pub library_id: String,
    pub name: String,
    pub filters: SearchFilters,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BulkTagTarget {
    pub asset_id: String,
    pub expected_revision: String,
}

/// One item of `change_tags`, with its own tags to add and remove.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TagChange {
    pub asset_id: String,
    pub expected_revision: String,
    pub add_tags: Vec<String>,
    pub remove_tags: Vec<String>,
}

/// One item of `change_notes`, with its complete new notes; an empty text removes them.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NotesChange {
    pub asset_id: String,
    pub expected_revision: String,
    pub notes: String,
}

/// What an edit of several items' tags or notes saved, and why it stopped if it did.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BulkTagResult {
    pub assets: Vec<Asset>,
    pub error: Option<AppError>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub name: String,
    pub relative_path: String,
    pub kind: String,
    pub extension: Option<String>,
    pub modified_at: Option<String>,
    pub size_bytes: Option<u64>,
    pub tags: Vec<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub metadata_id: Option<String>,
    pub metadata_state: String,
    pub metadata_revision: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanIssue {
    pub message: String,
    pub path: String,
    pub details: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub library_id: String,
    pub scan_id: String,
    pub visited: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub library_id: String,
    pub scan_id: String,
    pub assets: Vec<Asset>,
    pub issues: Vec<ScanIssue>,
    pub scanned_at: String,
    /// Hex SHA-256 of the rows (`catalog_token`); ignores `scan_id` and `scanned_at`.
    pub catalog_token: String,
}

/// Identifies a catalog by content: hex SHA-256 over the (already sorted)
/// assets and the issues sorted by `(path, message, details)`, so two scans
/// of an unchanged tree give the same token whatever their scan ID or time.
pub(crate) fn catalog_token(assets: &[Asset], issues: &[ScanIssue]) -> String {
    let mut sorted = issues.to_vec();
    sorted
        .sort_by(|a, b| (&a.path, &a.message, &a.details).cmp(&(&b.path, &b.message, &b.details)));
    let mut hasher = Sha256::new();
    serde_json::to_writer(&mut hasher, &(assets, &sorted)).expect("catalog rows always serialize");
    format!("{:x}", hasher.finalize())
}

/// Recomputes `catalog_token` after a caller changes a result's rows.
pub(crate) fn seal_token(result: &mut ScanResult) {
    result.catalog_token = catalog_token(&result.assets, &result.issues);
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedSettings {
    version: u32,
    libraries: Vec<LibrarySummary>,
    active_library_id: Option<String>,
    #[serde(default)]
    saved_searches: Vec<StoredSearch>,
    #[serde(default)]
    pinned_categories: Vec<PinnedCategory>,
    #[serde(default)]
    theme: AppTheme,
    #[serde(default, deserialize_with = "lenient_usage_consent")]
    usage_consent: UsageConsent,
    #[serde(
        default,
        deserialize_with = "lenient_usage_client_id",
        skip_serializing_if = "Option::is_none"
    )]
    usage_client_id: Option<String>,
    #[serde(flatten)]
    extra: BTreeMap<String, serde_json::Value>,
}

/// A damaged saved search, or one from a newer version, must not make the whole settings file unreadable. It isn't
/// shown, and every save writes it back as it was.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
enum StoredSearch {
    Readable(SavedSearch),
    Unreadable(serde_json::Value),
}

/// Reads the whole value first, so an unrecognized consent (another version's
/// format, `null`, a number or an object) loads as undecided instead of
/// making the settings file unreadable.
fn lenient_usage_consent<'de, D>(deserializer: D) -> Result<UsageConsent, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

/// A non-string ID counts as no ID.
fn lenient_usage_client_id<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    match serde_json::Value::deserialize(deserializer)? {
        serde_json::Value::String(id) => Ok(Some(id)),
        _ => Ok(None),
    }
}

/// `granted` needs a canonical lowercase UUID, or it loads as undecided and
/// nothing is sent. An ID stored with any other choice is dropped.
fn normalize_usage(
    consent: UsageConsent,
    client_id: Option<String>,
) -> (UsageConsent, Option<String>) {
    match consent {
        UsageConsent::Granted => match client_id.filter(|id| is_canonical_uuid(id)) {
            Some(id) => (UsageConsent::Granted, Some(id)),
            None => (UsageConsent::Undecided, None),
        },
        other => (other, None),
    }
}

fn is_canonical_uuid(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|parsed| parsed.hyphenated().to_string() == id)
}

#[derive(Clone)]
pub struct BackendState {
    inner: Arc<Mutex<Inner>>,
    /// Saved catalogs for the next start. Its own lock; never taken with `inner` held.
    catalogs: crate::catalog_cache::CatalogCache,
    /// Card pictures for the next start. Its own lock; never taken with `inner` held.
    thumbnails: crate::thumbnail_cache::ThumbnailCache,
    /// Where films were stopped. Its own lock; never taken with `inner` held.
    watch_places: crate::watch_places::WatchPlaces,
    /// Held by every sidecar writer. Always taken before `inner`, never while `inner` is held.
    sidecar_writes: Arc<Mutex<()>>,
    /// The latest Delete, for its undo. Its own lock; never held together with `inner`.
    last_delete: Arc<Mutex<Option<undo_delete::LastDelete>>>,
    /// Moves to another library. Its own lock; never held together with `inner`.
    library_moves: Arc<Mutex<library_move::LibraryMoves>>,
    /// Working folders of copies under way, so that a crash leaves none behind.
    move_work: library_move_copy::WorkNotes,
    /// What was last seen of each tagged item. Its own lock; never taken with `inner` held.
    sightings: crate::sightings::SightingsStore,
}
struct Inner {
    settings_path: PathBuf,
    libraries: Vec<LibrarySummary>,
    active_library_id: Option<String>,
    saved_searches: Vec<SavedSearch>,
    /// See `StoredSearch`.
    unreadable_searches: Vec<serde_json::Value>,
    pinned_categories: Vec<PinnedCategory>,
    theme: AppTheme,
    usage_consent: UsageConsent,
    usage_client_id: Option<String>,
    /// "Stopped, not saved", shared with `UsageState`.
    usage_stopped: Arc<AtomicBool>,
    settings_extra: BTreeMap<String, serde_json::Value>,
    startup_issue: Option<AppError>,
    scan_snapshots: HashMap<String, EditSnapshot>,
    scan_cancellations: HashMap<(String, String), Arc<AtomicBool>>,
    rename: tag_rename::RenameState,
    /// Counts committed scans, so their saved catalogs are written in commit order.
    catalog_sequence: u64,
}

struct EditSnapshot {
    root: PathBuf,
    editable_ids: HashSet<String>,
    assets: HashMap<String, Asset>,
    /// `catalog_token` of the result this snapshot was built from.
    token: String,
}

fn record_edit_snapshot(inner: &mut Inner, root: &Path, result: &ScanResult) {
    inner.scan_snapshots.insert(
        result.library_id.clone(),
        EditSnapshot {
            root: root.to_path_buf(),
            editable_ids: result
                .assets
                .iter()
                .filter(|asset| asset.metadata_state != "blocked" && asset.status != "missing")
                .map(|asset| asset.id.clone())
                .collect(),
            assets: result
                .assets
                .iter()
                .map(|asset| (asset.id.clone(), asset.clone()))
                .collect(),
            token: result.catalog_token.clone(),
        },
    );
}

/// Persists a finished scan's library summary, then publishes its edit
/// snapshot and invalidates rename previews. Returns `Ok(false)`, changing
/// nothing, when the library is gone or its root changed since the scan began.
fn commit_scan(
    inner: &mut Inner,
    library_id: &str,
    root: &Path,
    result: &ScanResult,
) -> Result<bool, AppError> {
    let previous_libraries = inner.libraries.clone();
    let previous_active = inner.active_library_id.clone();
    let Some(library) = inner
        .libraries
        .iter_mut()
        .find(|l| l.id == library_id && l.root_path == root.to_string_lossy())
    else {
        return Ok(false);
    };
    library.asset_count = result.assets.len();
    library.last_scan_at = Some(result.scanned_at.clone());
    if let Err(error) = persist(inner) {
        inner.libraries = previous_libraries;
        inner.active_library_id = previous_active;
        return Err(AppError {
            message: "Could not save library settings".into(),
            path: Some(inner.settings_path.to_string_lossy().into_owned()),
            details: Some(error),
        });
    }
    record_edit_snapshot(inner, root, result);
    inner.rename.note_mutation();
    inner.catalog_sequence += 1;
    Ok(true)
}

/// The canonical root for stored root text, which must already be canonical.
/// Makes library-volume calls: never hold the backend lock around it.
pub(crate) fn approved_root(root_text: &str) -> Result<PathBuf, AppError> {
    let root = PathBuf::from(root_text);
    let canonical = validate_root(&root).map_err(|error| AppError::scan(&root, error))?;
    if canonical != root {
        return Err(AppError::scan(&root, "Approved library root path changed"));
    }
    Ok(canonical)
}

impl BackendState {
    /// Waits for other sidecar writers. Take it before the backend lock. The lock protects no
    /// data, so a writer that panicked doesn't block later ones.
    pub(crate) fn sidecar_write_guard(&self) -> MutexGuard<'_, ()> {
        self.sidecar_writes
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn last_delete(&self) -> MutexGuard<'_, Option<undo_delete::LastDelete>> {
        self.last_delete
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn with_update_install_lock<T>(
        &self,
        install: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        // Keep both locks through install/restart: the first covers every sidecar writer, the
        // second settings writers.
        let _sidecar_writes = match self.sidecar_writes.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(TryLockError::WouldBlock) => {
                return Err("Finish pending library operations before updating".into())
            }
        };
        let inner = self
            .inner
            .try_lock()
            .map_err(|_| "Finish pending library operations before updating".to_string())?;
        if !inner.scan_cancellations.is_empty() {
            return Err("Stop scans and wait for them to finish before updating".into());
        }
        // A restart would turn sharing back on, so an unsaved opt-out blocks installation
        // here too, not only in the UI.
        if inner.usage_consent == UsageConsent::Granted
            && inner.usage_stopped.load(Ordering::SeqCst)
        {
            return Err("Usage data is off but not saved. Choose Save \"off\" under Usage data first, or sharing will turn back on after the update restarts the app.".into());
        }
        let result = install();
        drop(inner);
        result
    }

    pub fn load(settings_path: PathBuf) -> Result<Self, String> {
        let mut libraries = Vec::new();
        let mut active_library_id = None;
        let mut saved_searches = Vec::new();
        let mut unreadable_searches = Vec::new();
        let mut pinned_categories = Vec::new();
        let mut theme = AppTheme::default();
        let mut usage_consent = UsageConsent::default();
        let mut usage_client_id = None;
        let mut settings_extra = BTreeMap::new();
        let mut startup_issue = None;
        if let Some(parent) = settings_path.parent() {
            if let Err(error) = fs::create_dir_all(parent) {
                startup_issue = Some(AppError {
                    message: "Could not initialize app data directory".into(),
                    path: Some(parent.to_string_lossy().into_owned()),
                    details: Some(error.to_string()),
                });
            }
        }
        let settings_read = if startup_issue.is_none() {
            match fs::symlink_metadata(&settings_path) {
                Ok(metadata) if reject_reparse_or_symlink(&metadata).is_err() => {
                    Err(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "Settings file is a symlink or reparse point",
                    ))
                }
                Ok(_) => fs::read(&settings_path),
                Err(error) => Err(error),
            }
        } else {
            Err(std::io::Error::other("App data directory unavailable"))
        };
        match settings_read {
            Ok(bytes) => match serde_json::from_slice::<PersistedSettings>(&bytes) {
                Ok(settings) if settings.version == SETTINGS_VERSION => {
                    libraries = settings.libraries;
                    active_library_id = settings.active_library_id;
                    for search in settings.saved_searches {
                        match search {
                            StoredSearch::Readable(search) => saved_searches.push(search),
                            StoredSearch::Unreadable(value) => unreadable_searches.push(value),
                        }
                    }
                    pinned_categories = settings.pinned_categories;
                    theme = settings.theme;
                    (usage_consent, usage_client_id) =
                        normalize_usage(settings.usage_consent, settings.usage_client_id);
                    settings_extra = settings.extra;
                }
                Ok(_) => {
                    startup_issue = Some(AppError::at_path(
                        "Unsupported library settings version",
                        &settings_path,
                    ))
                }
                Err(error) => {
                    startup_issue = Some(AppError {
                        message: "Could not load library settings".into(),
                        path: settings_path.to_str().map(str::to_string),
                        details: Some(error.to_string()),
                    })
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_error) if startup_issue.is_some() => {}
            Err(error) => {
                startup_issue = Some(AppError {
                    message: "Could not read library settings".into(),
                    path: settings_path.to_str().map(str::to_string),
                    details: Some(error.to_string()),
                })
            }
        }
        let app_data = settings_path.parent().unwrap_or_else(|| Path::new("."));
        let catalogs = crate::catalog_cache::CatalogCache::new(app_data);
        let sightings = crate::sightings::SightingsStore::new(app_data);
        Ok(Self {
            catalogs,
            thumbnails: crate::thumbnail_cache::ThumbnailCache::new(app_data),
            watch_places: crate::watch_places::WatchPlaces::new(app_data),
            sightings,
            sidecar_writes: Arc::new(Mutex::new(())),
            last_delete: Arc::default(),
            library_moves: Arc::default(),
            move_work: library_move_copy::WorkNotes::new(app_data),
            inner: Arc::new(Mutex::new(Inner {
                settings_path,
                libraries,
                active_library_id,
                saved_searches,
                unreadable_searches,
                pinned_categories,
                theme,
                usage_consent,
                usage_client_id,
                usage_stopped: Arc::new(AtomicBool::new(false)),
                settings_extra,
                startup_issue,
                scan_snapshots: HashMap::new(),
                scan_cancellations: HashMap::new(),
                rename: tag_rename::RenameState::default(),
                catalog_sequence: 0,
            })),
        })
    }

    fn snapshot(&self) -> CommandResult<LibraryState> {
        let inner = self
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        if let Some(issue) = &inner.startup_issue {
            return Err(issue.clone());
        }
        Ok(search_state(&inner))
    }

    /// The active library ID, for the watch disarm comparison.
    fn active_library_id(&self) -> Option<String> {
        self.inner
            .lock()
            .ok()
            .and_then(|inner| inner.active_library_id.clone())
    }

    /// A library's stored root text and the settings folder, read under the
    /// lock with no file system calls (the watch path validates outside it).
    pub(crate) fn watch_root_text(&self, library_id: &str) -> Result<(String, PathBuf), AppError> {
        let inner = self
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        if let Some(issue) = &inner.startup_issue {
            return Err(issue.clone());
        }
        let root_text = inner
            .libraries
            .iter()
            .find(|library| library.id == library_id)
            .map(|library| library.root_path.clone())
            .ok_or_else(|| AppError::from("Unknown library ID"))?;
        let settings_dir = inner
            .settings_path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();
        Ok((root_text, settings_dir))
    }

    fn mutate<T>(&self, f: impl FnOnce(&mut Inner) -> Result<T, String>) -> CommandResult<T> {
        let inner = self
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        update_locked(inner, |inner| f(inner).map(SettingsChange::Changed))
    }

    /// Like `mutate`, but never waits: `None` means another operation holds
    /// the lock and nothing was changed. The closure may report `Unchanged`,
    /// which skips the write.
    fn try_update<T>(
        &self,
        f: impl FnOnce(&mut Inner) -> Result<SettingsChange<T>, String>,
    ) -> Option<CommandResult<T>> {
        let inner = match self.inner.try_lock() {
            Ok(inner) => inner,
            Err(TryLockError::WouldBlock) => return None,
            Err(TryLockError::Poisoned(_)) => {
                return Some(Err(AppError::from("Library state unavailable")))
            }
        };
        Some(update_locked(inner, f))
    }

    /// The stored usage choice and ID, for startup.
    pub(crate) fn usage_settings(&self) -> (UsageConsent, Option<String>) {
        let inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        (inner.usage_consent, inner.usage_client_id.clone())
    }

    /// The "stopped, not saved" flag, shared with `UsageState`.
    pub(crate) fn usage_stop_flag(&self) -> Arc<AtomicBool> {
        let inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        Arc::clone(&inner.usage_stopped)
    }

    #[cfg(test)]
    pub(crate) fn current_state(&self) -> CommandResult<LibraryState> {
        self.snapshot()
    }

    /// Holds the backend lock on another thread until the returned value is dropped.
    #[cfg(test)]
    pub(crate) fn hold_lock_for_test(&self) -> LockHold {
        let (ready, is_ready) = std::sync::mpsc::channel();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let inner = Arc::clone(&self.inner);
        let thread = std::thread::spawn(move || {
            let _guard = inner.lock();
            let _ = ready.send(());
            let _ = released.recv();
        });
        is_ready.recv().unwrap();
        LockHold {
            release: Some(release),
            thread: Some(thread),
        }
    }
}

#[cfg(test)]
pub(crate) struct LockHold {
    release: Option<std::sync::mpsc::Sender<()>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

#[cfg(test)]
impl Drop for LockHold {
    fn drop(&mut self) {
        drop(self.release.take());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// What a settings closure did: `Unchanged` skips the write.
enum SettingsChange<T> {
    Changed(T),
    Unchanged(T),
}

/// The persisted fields, captured before a change so a failed closure or a
/// failed write can put them back.
struct PersistedFields {
    libraries: Vec<LibrarySummary>,
    active_library_id: Option<String>,
    saved_searches: Vec<SavedSearch>,
    unreadable_searches: Vec<serde_json::Value>,
    pinned_categories: Vec<PinnedCategory>,
    theme: AppTheme,
    usage_consent: UsageConsent,
    usage_client_id: Option<String>,
    settings_extra: BTreeMap<String, serde_json::Value>,
}

impl PersistedFields {
    fn capture(inner: &Inner) -> Self {
        Self {
            libraries: inner.libraries.clone(),
            active_library_id: inner.active_library_id.clone(),
            saved_searches: inner.saved_searches.clone(),
            unreadable_searches: inner.unreadable_searches.clone(),
            pinned_categories: inner.pinned_categories.clone(),
            theme: inner.theme,
            usage_consent: inner.usage_consent,
            usage_client_id: inner.usage_client_id.clone(),
            settings_extra: inner.settings_extra.clone(),
        }
    }

    fn restore(self, inner: &mut Inner) {
        inner.libraries = self.libraries;
        inner.active_library_id = self.active_library_id;
        inner.saved_searches = self.saved_searches;
        inner.unreadable_searches = self.unreadable_searches;
        inner.pinned_categories = self.pinned_categories;
        inner.theme = self.theme;
        inner.usage_consent = self.usage_consent;
        inner.usage_client_id = self.usage_client_id;
        inner.settings_extra = self.settings_extra;
    }
}

/// The one body shared by `mutate` and `try_update`.
fn update_locked<T>(
    mut inner: MutexGuard<'_, Inner>,
    f: impl FnOnce(&mut Inner) -> Result<SettingsChange<T>, String>,
) -> CommandResult<T> {
    if let Some(issue) = &inner.startup_issue {
        return Err(issue.clone());
    }
    // Tag-rename invalidation hook: runs at entry under the guard, so failed or rolled-back mutations also stale previews.
    inner.rename.note_mutation();
    let previous = PersistedFields::capture(&inner);
    let value = match f(&mut inner) {
        Ok(SettingsChange::Changed(value)) => value,
        Ok(SettingsChange::Unchanged(value)) => return Ok(value),
        Err(error) => {
            previous.restore(&mut inner);
            return Err(AppError::from(error));
        }
    };
    if let Err(error) = persist(&inner) {
        previous.restore(&mut inner);
        return Err(AppError::save(&inner.settings_path, error));
    }
    let approved: HashMap<_, _> = inner
        .libraries
        .iter()
        .map(|library| (library.id.clone(), PathBuf::from(&library.root_path)))
        .collect();
    inner
        .scan_snapshots
        .retain(|id, snapshot| approved.get(id) == Some(&snapshot.root));
    Ok(value)
}

fn persist(inner: &Inner) -> Result<(), String> {
    let settings = PersistedSettings {
        version: SETTINGS_VERSION,
        libraries: inner.libraries.clone(),
        active_library_id: inner.active_library_id.clone(),
        saved_searches: (inner.saved_searches.iter().cloned())
            .map(StoredSearch::Readable)
            .chain((inner.unreadable_searches.iter().cloned()).map(StoredSearch::Unreadable))
            .collect(),
        pinned_categories: inner.pinned_categories.clone(),
        theme: inner.theme,
        usage_consent: inner.usage_consent,
        usage_client_id: inner.usage_client_id.clone(),
        extra: inner.settings_extra.clone(),
    };
    let bytes = serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?;
    let parent = inner
        .settings_path
        .parent()
        .ok_or("Invalid settings path")?;
    fs::create_dir_all(parent).map_err(|e| format!("Could not create app data directory: {e}"))?;
    let temp = parent.join(format!(".settings-{}.tmp", Uuid::new_v4()));
    match fs::symlink_metadata(&inner.settings_path) {
        Ok(metadata) if reject_reparse_or_symlink(&metadata).is_err() => {
            return Err("Settings file cannot be a symlink or reparse point".into())
        }
        _ => {}
    }
    let result = (|| {
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| format!("Could not create temporary settings: {e}"))?;
        file.write_all(&bytes)
            .map_err(|e| format!("Could not write settings: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Could not flush settings: {e}"))?;
        replace_settings(&temp, &inner.settings_path)?;
        if let Ok(dir) = fs::File::open(parent) {
            let _ = dir.sync_all();
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

#[cfg(not(windows))]
fn replace_settings(temp: &Path, destination: &Path) -> Result<(), String> {
    fs::rename(temp, destination).map_err(|e| format!("Could not replace settings: {e}"))
}

#[cfg(windows)]
fn replace_settings(temp: &Path, destination: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let source: Vec<u16> = temp.as_os_str().encode_wide().chain(Some(0)).collect();
    let target: Vec<u16> = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let moved = unsafe {
        MoveFileExW(
            source.as_ptr(),
            target.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if moved == 0 {
        Err(format!(
            "Could not replace settings: {}",
            std::io::Error::last_os_error()
        ))
    } else {
        Ok(())
    }
}

#[tauri::command]
pub fn library_state(state: State<'_, BackendState>) -> CommandResult<LibraryState> {
    state.snapshot()
}

#[tauri::command]
pub fn set_app_theme(
    theme: AppTheme,
    state: State<'_, BackendState>,
) -> CommandResult<LibraryState> {
    set_app_theme_domain(&state, theme)
}

fn set_app_theme_domain(state: &BackendState, theme: AppTheme) -> CommandResult<LibraryState> {
    state.mutate(|inner| {
        inner.theme = theme;
        Ok(search_state(inner))
    })
}

#[tauri::command]
pub async fn choose_library(
    app: tauri::AppHandle,
    state: State<'_, BackendState>,
    watch: State<'_, WatchState>,
) -> CommandResult<Option<LibraryState>> {
    let before = state.active_library_id();
    let selected = app.dialog().file().blocking_pick_folder();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = selected
        .into_path()
        .map_err(|e| AppError::from(format!("Invalid selected library path: {e}")))?;
    let canonical = validate_root(&path).map_err(AppError::from)?;
    let name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Library")
        .to_string();
    state
        .mutate(|inner| {
            let root = canonical
                .to_str()
                .ok_or("Library path is not valid Unicode")?
                .to_string();
            if let Some(existing) = inner
                .libraries
                .iter()
                .find(|library| library.root_path == root)
            {
                inner.active_library_id = Some(existing.id.clone());
            } else {
                let summary = LibrarySummary {
                    id: Uuid::new_v4().to_string(),
                    name,
                    root_path: root,
                    asset_count: 0,
                    last_scan_at: None,
                };
                inner.active_library_id = Some(summary.id.clone());
                inner.libraries.push(summary);
            }
            Ok(search_state(inner))
        })
        .map(|chosen| {
            disarm_if_switched(
                &watch,
                before.as_deref(),
                chosen.active_library_id.as_deref(),
            );
            Some(chosen)
        })
}

#[tauri::command]
pub fn activate_library(
    library_id: String,
    state: State<'_, BackendState>,
    watch: State<'_, WatchState>,
) -> CommandResult<LibraryState> {
    activate_library_watched(&state, &watch, &library_id)
}

/// Commands that can change the active library disarm a watch for any other
/// library, but only after they succeed and only when the active ID changed.
fn disarm_if_switched(watch: &WatchState, before: Option<&str>, after: Option<&str>) {
    if before == after {
        return;
    }
    if let Some(stale) = crate::watch::disarm_unless(watch, after) {
        tauri::async_runtime::spawn_blocking(move || drop(stale));
    }
}

pub(crate) fn activate_library_watched(
    state: &BackendState,
    watch: &WatchState,
    library_id: &str,
) -> CommandResult<LibraryState> {
    let before = state.active_library_id();
    let result = activate_library_domain(state, library_id.to_owned())?;
    disarm_if_switched(
        watch,
        before.as_deref(),
        result.active_library_id.as_deref(),
    );
    Ok(result)
}

fn activate_library_domain(
    state: &BackendState,
    library_id: String,
) -> CommandResult<LibraryState> {
    state.mutate(|inner| {
        if !inner
            .libraries
            .iter()
            .any(|library| library.id == library_id)
        {
            return Err("Unknown library ID".into());
        }
        inner.active_library_id = Some(library_id);
        Ok(search_state(inner))
    })
}

#[tauri::command]
pub fn remove_library(
    library_id: String,
    state: State<'_, BackendState>,
    watch: State<'_, WatchState>,
) -> CommandResult<LibraryState> {
    remove_library_watched(&state, &watch, &library_id)
}

pub(crate) fn remove_library_watched(
    state: &BackendState,
    watch: &WatchState,
    library_id: &str,
) -> CommandResult<LibraryState> {
    let before = state.active_library_id();
    let result = remove_library_domain(state, library_id)?;
    disarm_if_switched(
        watch,
        before.as_deref(),
        result.active_library_id.as_deref(),
    );
    Ok(result)
}

fn remove_library_domain(state: &BackendState, library_id: &str) -> CommandResult<LibraryState> {
    let removed = state.mutate(|inner| {
        inner.rename.note_library_removed(library_id);
        inner.libraries.retain(|library| library.id != library_id);
        inner
            .saved_searches
            .retain(|search| search.library_id != library_id);
        inner.unreadable_searches.retain(|search| {
            search.get("libraryId").and_then(|id| id.as_str()) != Some(library_id)
        });
        inner
            .pinned_categories
            .retain(|pin| pin.library_id != library_id);
        if inner.active_library_id.as_deref() == Some(library_id) {
            inner.active_library_id = None;
        }
        Ok(search_state(inner))
    })?;
    // After the backend lock is released: the saved catalog lives in app data, and goes with the registration.
    state.catalogs.remove(library_id);
    state.thumbnails.remove_in_background(library_id);
    state.watch_places.remove(library_id);
    state.sightings.delete(library_id);
    Ok(removed)
}

fn search_state(inner: &Inner) -> LibraryState {
    LibraryState {
        libraries: inner.libraries.clone(),
        active_library_id: inner.active_library_id.clone(),
        saved_searches: inner.saved_searches.clone(),
        pinned_categories: inner.pinned_categories.clone(),
        theme: inner.theme,
        usage: usage_summary(inner),
    }
}

fn usage_summary(inner: &Inner) -> UsageSummary {
    let not_saved =
        inner.usage_consent == UsageConsent::Granted && inner.usage_stopped.load(Ordering::SeqCst);
    UsageSummary {
        available: usage::sharing_available(),
        consent: if not_saved {
            UsageConsent::Declined
        } else {
            inner.usage_consent
        },
        saved: !not_saved,
    }
}

/// A saved consent change, or the current state when nothing changed.
pub(crate) struct ConsentSaved {
    pub(crate) changed: bool,
    pub(crate) state: LibraryState,
    /// Set only when sharing was turned on: the new ID for `UsageState`.
    pub(crate) new_client_id: Option<String>,
}

pub(crate) enum ConsentWrite {
    Saved(ConsentSaved),
    /// Another operation held the lock; nothing changed.
    Busy,
    /// The choice was rejected or the write failed; nothing changed.
    Failed,
}

/// Saves the usage choice in one non-blocking settings update. Turning sharing
/// on always stores a new ID; turning it off removes the ID. Asking for the
/// choice that is both stored and in effect writes nothing.
pub(crate) fn set_usage_consent_domain(
    state: &BackendState,
    requested: UsageConsent,
) -> ConsentWrite {
    if requested == UsageConsent::Undecided {
        // Only on or off can be saved; "undecided" is never written.
        return ConsentWrite::Failed;
    }
    let outcome = state.try_update(|inner| {
        if requested == inner.usage_consent && requested == usage_summary(inner).consent {
            return Ok(SettingsChange::Unchanged(ConsentSaved {
                changed: false,
                state: search_state(inner),
                new_client_id: None,
            }));
        }
        let new_client_id =
            (requested == UsageConsent::Granted).then(|| Uuid::new_v4().to_string());
        inner.usage_consent = requested;
        inner.usage_client_id = new_client_id.clone();
        Ok(SettingsChange::Changed(ConsentSaved {
            changed: true,
            state: search_state(inner),
            new_client_id,
        }))
    });
    match outcome {
        None => ConsentWrite::Busy,
        Some(Ok(saved)) => ConsentWrite::Saved(saved),
        Some(Err(_)) => ConsentWrite::Failed,
    }
}

fn upsert_saved_search_domain(
    state: &BackendState,
    library_id: &str,
    name: &str,
    filters: SearchFilters,
    search_id: Option<&str>,
) -> CommandResult<LibraryState> {
    state.mutate(|inner| {
        if !inner
            .libraries
            .iter()
            .any(|library| library.id == library_id)
        {
            return Err("Unknown library ID".into());
        }
        let name = name.trim();
        if name.is_empty() {
            return Err("Saved search name cannot be empty".into());
        }
        let update_index = match search_id {
            Some(id) => Some(
                inner
                    .saved_searches
                    .iter()
                    .position(|search| search.id == id && search.library_id == library_id)
                    .ok_or("Unknown saved search ID for library")?,
            ),
            None => None,
        };
        if inner
            .saved_searches
            .iter()
            .enumerate()
            .any(|(index, search)| {
                search.library_id == library_id
                    && Some(index) != update_index
                    && search.name.to_lowercase() == name.to_lowercase()
            })
        {
            return Err("Saved search name already exists in library".into());
        }
        if let Some(index) = update_index {
            inner.saved_searches[index].name = name.into();
            inner.saved_searches[index].filters = filters;
        } else {
            inner.saved_searches.push(SavedSearch {
                id: Uuid::new_v4().to_string(),
                library_id: library_id.into(),
                name: name.into(),
                filters,
            });
        }
        Ok(search_state(inner))
    })
}

fn delete_saved_search_domain(
    state: &BackendState,
    library_id: &str,
    search_id: &str,
) -> CommandResult<LibraryState> {
    state.mutate(|inner| {
        if !inner
            .libraries
            .iter()
            .any(|library| library.id == library_id)
        {
            return Err("Unknown library ID".into());
        }
        let index = inner
            .saved_searches
            .iter()
            .position(|search| search.id == search_id && search.library_id == library_id)
            .ok_or("Unknown saved search ID for library")?;
        inner.saved_searches.remove(index);
        Ok(search_state(inner))
    })
}

#[tauri::command]
pub fn upsert_saved_search(
    library_id: String,
    name: String,
    filters: SearchFilters,
    search_id: Option<String>,
    state: State<'_, BackendState>,
) -> CommandResult<LibraryState> {
    upsert_saved_search_domain(&state, &library_id, &name, filters, search_id.as_deref())
}

#[tauri::command]
pub fn delete_saved_search(
    library_id: String,
    search_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<LibraryState> {
    delete_saved_search_domain(&state, &library_id, &search_id)
}

/// Longest category name a pin may carry, in bytes.
const MAX_CATEGORY_BYTES: usize = 256;

/// A category as stored: trimmed and lowercase, the same normalization tags get, and never a whole tag (no colon).
fn normalize_category(name: &str) -> Result<String, String> {
    let name = name.trim().to_lowercase();
    if name.is_empty() {
        return Err("Category name cannot be empty".into());
    }
    if name.contains(':') {
        return Err("A category name cannot contain a colon".into());
    }
    if name.len() > MAX_CATEGORY_BYTES {
        return Err("Category name is too long".into());
    }
    Ok(name)
}

fn require_library(inner: &Inner, library_id: &str) -> Result<(), String> {
    if inner
        .libraries
        .iter()
        .any(|library| library.id == library_id)
    {
        Ok(())
    } else {
        Err("Unknown library ID".into())
    }
}

/// Pins or unpins one category in one library. Asking for the state a category already has changes nothing.
fn set_category_pinned_domain(
    state: &BackendState,
    library_id: &str,
    category: &str,
    pinned: bool,
) -> CommandResult<LibraryState> {
    state.mutate(|inner| {
        require_library(inner, library_id)?;
        let name = normalize_category(category)?;
        let existing = inner
            .pinned_categories
            .iter()
            .position(|pin| pin.library_id == library_id && pin.name == name);
        match (pinned, existing) {
            (true, None) => inner.pinned_categories.push(PinnedCategory {
                library_id: library_id.into(),
                name,
            }),
            (false, Some(index)) => {
                inner.pinned_categories.remove(index);
            }
            _ => {}
        }
        Ok(search_state(inner))
    })
}

/// Moves a pin to a renamed category in one settings write. A category that wasn't pinned changes nothing; a
/// destination that is already pinned just loses the old pin.
fn rename_pinned_category_domain(
    state: &BackendState,
    library_id: &str,
    from: &str,
    to: &str,
) -> CommandResult<LibraryState> {
    state.mutate(|inner| {
        require_library(inner, library_id)?;
        let from = normalize_category(from)?;
        let to = normalize_category(to)?;
        let Some(index) = inner
            .pinned_categories
            .iter()
            .position(|pin| pin.library_id == library_id && pin.name == from)
        else {
            return Ok(search_state(inner));
        };
        if from == to {
            return Ok(search_state(inner));
        }
        let already = inner
            .pinned_categories
            .iter()
            .any(|pin| pin.library_id == library_id && pin.name == to);
        if already {
            inner.pinned_categories.remove(index);
        } else {
            inner.pinned_categories[index].name = to;
        }
        Ok(search_state(inner))
    })
}

#[tauri::command]
pub fn set_category_pinned(
    library_id: String,
    category: String,
    pinned: bool,
    state: State<'_, BackendState>,
) -> CommandResult<LibraryState> {
    set_category_pinned_domain(&state, &library_id, &category, pinned)
}

#[tauri::command]
pub fn rename_pinned_category(
    library_id: String,
    from: String,
    to: String,
    state: State<'_, BackendState>,
) -> CommandResult<LibraryState> {
    rename_pinned_category_domain(&state, &library_id, &from, &to)
}

#[tauri::command]
pub async fn bulk_edit_tags(
    library_id: String,
    targets: Vec<BulkTagTarget>,
    add_tags: Vec<String>,
    remove_tags: Vec<String>,
    state: State<'_, BackendState>,
) -> CommandResult<BulkTagResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        bulk_edit_tags_domain(&state, &library_id, &targets, &add_tags, &remove_tags)
    })
    .await
    .map_err(|error| AppError::from(format!("Bulk tag edit task failed: {error}")))?
}

/// Like `bulk_edit_tags`, but each item has its own tags to add and remove. Undo uses it to take back a tag edit.
#[tauri::command]
pub async fn change_tags(
    library_id: String,
    changes: Vec<TagChange>,
    state: State<'_, BackendState>,
) -> CommandResult<BulkTagResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || change_tags_domain(&state, &library_id, &changes))
        .await
        .map_err(|error| AppError::from(format!("Tag change task failed: {error}")))?
}

/// Replaces the notes of several items, each with its own text. Adds notes to a selection, and takes that back.
#[tauri::command]
pub async fn change_notes(
    library_id: String,
    changes: Vec<NotesChange>,
    state: State<'_, BackendState>,
) -> CommandResult<BulkTagResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || change_notes_domain(&state, &library_id, &changes))
        .await
        .map_err(|error| AppError::from(format!("Notes change task failed: {error}")))?
}

#[tauri::command]
pub async fn edit_notes(
    library_id: String,
    asset_id: String,
    expected_revision: String,
    notes: String,
    state: State<'_, BackendState>,
) -> CommandResult<Asset> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        edit_notes_domain(&state, &library_id, &asset_id, &expected_revision, &notes)
    })
    .await
    .map_err(|error| AppError::from(format!("Notes edit task failed: {error}")))?
}

fn edit_notes_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    expected_revision: &str,
    notes: &str,
) -> CommandResult<Asset> {
    let _sidecar_writes = state.sidecar_write_guard();
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    inner.rename.note_mutation();
    let root = approved_edit_root(&inner, library_id)?;
    let prepared = prepare_tag_target(&inner, library_id, &root, asset_id, expected_revision)?;
    let selected_entry = match &prepared.current.content {
        manifest::ReadManifest::Valid { manifest, .. } => {
            manifest.items.get(&prepared.key).cloned()
        }
        manifest::ReadManifest::Missing => None,
        manifest::ReadManifest::Blocked { error, .. } => {
            return Err(AppError::at_path(
                format!("Manifest is blocked: {error}"),
                &prepared.owner_dir.join(manifest::MANIFEST_NAME),
            ));
        }
    };
    let expected_target = manifest::revision(&(&selected_entry, prepared.key.as_str()));
    let (entry, _bytes, changed) =
        manifest::edit_notes(&prepared.owner_dir, &prepared.key, &expected_target, notes).map_err(
            |error| AppError::at_path(error, &prepared.owner_dir.join(manifest::MANIFEST_NAME)),
        )?;
    let asset = prepared.with_entry(&entry);
    if changed {
        if let Some(snapshot) = inner.scan_snapshots.get_mut(library_id) {
            if let Some(cached) = snapshot.assets.get_mut(asset_id) {
                *cached = asset.clone();
            }
        }
    }
    Ok(asset)
}

#[tauri::command]
pub async fn edit_tags(
    library_id: String,
    asset_id: String,
    expected_revision: String,
    add_tags: Vec<String>,
    remove_tags: Vec<String>,
    state: State<'_, BackendState>,
) -> CommandResult<Asset> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        edit_tags_domain(
            &state,
            &library_id,
            &asset_id,
            &expected_revision,
            &add_tags,
            &remove_tags,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Tag edit task failed: {error}")))?
}

fn edit_tags_domain(
    state: &BackendState,
    library_id: &str,
    asset_id: &str,
    expected_revision: &str,
    add_tags: &[String],
    remove_tags: &[String],
) -> CommandResult<Asset> {
    let _sidecar_writes = state.sidecar_write_guard();
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    inner.rename.note_mutation();
    let root = approved_edit_root(&inner, library_id)?;
    let prepared = prepare_tag_target(&inner, library_id, &root, asset_id, expected_revision)?;
    let selected_entry = match &prepared.current.content {
        manifest::ReadManifest::Valid { manifest, .. } => {
            manifest.items.get(&prepared.key).cloned()
        }
        _ => None,
    };
    let expected_target = manifest::revision(&(&selected_entry, prepared.key.as_str()));
    let (entry, _) = manifest::edit_entry(
        &prepared.owner_dir,
        &prepared.key,
        &expected_target,
        add_tags,
        remove_tags,
    )
    .map_err(|error| AppError::at_path(error, &prepared.owner_dir.join(manifest::MANIFEST_NAME)))?;
    Ok(prepared.with_entry(&entry))
}

struct PreparedTagTarget {
    asset: Asset,
    owner_dir: PathBuf,
    owner_relative: String,
    key: String,
    current: Rc<ReadSidecar>,
}

/// One sidecar as read, with how often each metadata ID is in it.
struct ReadSidecar {
    content: manifest::ReadManifest,
    id_uses: HashMap<Uuid, usize>,
}

/// The sidecars read for one command, so that many items of one folder cost one read and one parse. Only for checks
/// made in one go: the writer still compares the file's exact bytes right before it replaces them.
#[derive(Default)]
struct SidecarReads(HashMap<PathBuf, Rc<ReadSidecar>>);

#[cfg(test)]
thread_local! {
    static SIDECAR_READS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl SidecarReads {
    fn get(&mut self, directory: &Path) -> Rc<ReadSidecar> {
        if let Some(read) = self.0.get(directory) {
            return Rc::clone(read);
        }
        #[cfg(test)]
        SIDECAR_READS.with(|reads| reads.set(reads.get() + 1));
        let content = manifest::read(directory);
        let mut id_uses = HashMap::new();
        if let manifest::ReadManifest::Valid { manifest, .. } = &content {
            for entry in manifest.items.values() {
                let id = Uuid::parse_str(&entry.id).expect("parsed manifest has valid UUIDs");
                *id_uses.entry(id).or_default() += 1;
            }
        }
        let read = Rc::new(ReadSidecar { content, id_uses });
        self.0.insert(directory.to_path_buf(), Rc::clone(&read));
        read
    }
}

impl PreparedTagTarget {
    fn with_entry(&self, entry: &manifest::Entry) -> Asset {
        let mut asset = self.asset.clone();
        asset.tags = manifest::normalize_tags(entry.tags.iter().cloned());
        asset.status = if asset.tags.is_empty() {
            "untagged"
        } else {
            "ready"
        }
        .into();
        asset.notes = entry.notes.clone();
        asset.metadata_id = (!entry.id.is_empty()).then(|| entry.id.clone());
        asset.metadata_state = if entry.id.is_empty() { "none" } else { "valid" }.into();
        asset.metadata_revision = manifest::metadata_revision(
            (!entry.id.is_empty()).then_some(entry),
            &self.key,
            &asset.kind,
            &self.owner_relative,
            &asset.metadata_state,
        );
        asset
    }
}

fn approved_edit_root(inner: &Inner, library_id: &str) -> CommandResult<PathBuf> {
    if let Some(issue) = &inner.startup_issue {
        return Err(issue.clone());
    }
    let library = inner
        .libraries
        .iter()
        .find(|library| library.id == library_id)
        .ok_or_else(|| AppError::from("Unknown library ID"))?;
    let root = PathBuf::from(&library.root_path);
    let canonical = validate_root(&root).map_err(|error| AppError::scan(&root, error))?;
    if canonical != root {
        return Err(AppError::scan(&root, "Approved library root path changed"));
    }
    Ok(root)
}

fn prepare_tag_target(
    inner: &Inner,
    library_id: &str,
    root: &Path,
    asset_id: &str,
    expected_revision: &str,
) -> CommandResult<PreparedTagTarget> {
    prepare_tag_target_with(
        inner,
        library_id,
        root,
        asset_id,
        expected_revision,
        &mut SidecarReads::default(),
    )
}

fn prepare_tag_target_with(
    inner: &Inner,
    library_id: &str,
    root: &Path,
    asset_id: &str,
    expected_revision: &str,
    reads: &mut SidecarReads,
) -> CommandResult<PreparedTagTarget> {
    let snapshot = inner
        .scan_snapshots
        .get(library_id)
        .filter(|snapshot| snapshot.root == root)
        .ok_or_else(|| AppError::from("Scan library before editing metadata"))?;
    if !snapshot.editable_ids.contains(asset_id) {
        return Err(AppError::from(
            "Asset was blocked, missing or absent during scan; rescan before editing",
        ));
    }
    let relative = asset_id
        .strip_prefix("path:")
        .ok_or_else(|| AppError::from("Invalid asset ID"))?
        .to_string();
    let relative = relative.as_str();
    let asset_path = if relative == "." {
        root.to_path_buf()
    } else {
        let relative_path = Path::new(relative);
        if relative_path.is_absolute()
            || relative_path
                .components()
                .any(|component| !matches!(component, Component::Normal(_)))
        {
            return Err(AppError::from("Invalid asset ID path"));
        }
        root.join(relative_path)
    };
    // Deleted or renamed outside the app: the page reads the list again when it gets this message.
    if fs::symlink_metadata(&asset_path)
        .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
    {
        return Err(AppError::at_path(
            "Asset changed since scan; rescan before editing",
            &asset_path,
        ));
    }
    validate_inside_root(root, &asset_path)
        .map_err(|error| AppError::at_path(error, &asset_path))?;
    let asset_meta = fs::symlink_metadata(&asset_path).map_err(|error| {
        AppError::at_path(format!("Asset is unavailable: {error}"), &asset_path)
    })?;
    reject_reparse_or_symlink(&asset_meta).map_err(|_| {
        AppError::at_path(
            "Asset path contains a symlink or reparse point",
            &asset_path,
        )
    })?;
    if !asset_meta.is_file() && !asset_meta.is_dir() {
        return Err(AppError::at_path(
            "Asset is not a regular file or folder",
            &asset_path,
        ));
    }
    let canonical_asset = fs::canonicalize(&asset_path)
        .map_err(|error| AppError::at_path(error.to_string(), &asset_path))?;
    if !canonical_asset.starts_with(root) {
        return Err(AppError::at_path(
            "Asset is outside approved library",
            &asset_path,
        ));
    }
    let is_folder = asset_meta.is_dir();
    let (owner_dir, key) = if is_folder && relative != "." {
        let folder_manifest = reads.get(&asset_path);
        let parent = asset_path
            .parent()
            .ok_or_else(|| AppError::from("Invalid folder path"))?;
        let basename = asset_path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| AppError::from("Asset name is not Unicode"))?;
        let parent_manifest = reads.get(parent);
        let parent_has = matches!(&parent_manifest.content, manifest::ReadManifest::Valid { manifest, .. } if manifest.items.contains_key(basename));
        let own_has = matches!(&folder_manifest.content, manifest::ReadManifest::Valid { manifest, .. } if manifest.items.contains_key("."));
        if parent_has && own_has {
            return Err(AppError::at_path(
                "Conflicting folder metadata ownership",
                &asset_path,
            ));
        }
        if let manifest::ReadManifest::Blocked { error, .. } = &folder_manifest.content {
            return Err(AppError::at_path(
                format!("Folder manifest is blocked: {error}"),
                &asset_path,
            ));
        }
        if let manifest::ReadManifest::Blocked { error, .. } = &parent_manifest.content {
            return Err(AppError::at_path(
                format!("Parent manifest is blocked: {error}"),
                parent,
            ));
        }
        if own_has || !parent_has {
            (asset_path.clone(), ".".to_string())
        } else {
            (parent.to_path_buf(), basename.to_string())
        }
    } else if relative == "." {
        (root.to_path_buf(), ".".to_string())
    } else {
        let parent = asset_path
            .parent()
            .ok_or_else(|| AppError::from("Invalid asset path"))?;
        let key = asset_path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| AppError::from("Asset name is not Unicode"))?;
        (parent.to_path_buf(), key.to_string())
    };
    let owner_canonical = fs::canonicalize(&owner_dir)
        .map_err(|error| AppError::at_path(error.to_string(), &owner_dir))?;
    if !owner_canonical.starts_with(root) {
        return Err(AppError::at_path(
            "Metadata directory is outside approved library",
            &owner_dir,
        ));
    }
    validate_inside_root(root, &owner_canonical)
        .map_err(|error| AppError::at_path(error, &owner_canonical))?;
    manifest::validate_key(&key).map_err(AppError::from)?;
    let current = reads.get(&owner_canonical);
    let selected_entry = match &current.content {
        manifest::ReadManifest::Missing => None,
        manifest::ReadManifest::Valid { manifest, .. } => manifest.items.get(&key).cloned(),
        manifest::ReadManifest::Blocked { error, .. } => {
            return Err(AppError::at_path(
                format!("Manifest is blocked: {error}"),
                &owner_canonical.join(manifest::MANIFEST_NAME),
            ))
        }
    };
    if let Some(selected) = &selected_entry {
        let selected_id = Uuid::parse_str(&selected.id).expect("parsed manifest has valid UUIDs");
        if current.id_uses.get(&selected_id).copied().unwrap_or(0) > 1 {
            return Err(AppError::at_path(
                "Duplicate metadata UUID; rescan before editing",
                &owner_canonical.join(manifest::MANIFEST_NAME),
            ));
        }
    }
    let metadata_state = if selected_entry.is_some() {
        "valid"
    } else {
        "none"
    };
    let owner_relative = path_string(owner_dir.strip_prefix(root).unwrap_or(Path::new(".")))
        .filter(|owner| !owner.is_empty())
        .unwrap_or_else(|| ".".into());
    let actual_revision = manifest::metadata_revision(
        selected_entry.as_ref(),
        &key,
        if is_folder { "folder" } else { "file" },
        &owner_relative,
        metadata_state,
    );
    if actual_revision != expected_revision {
        return Err(AppError::from(
            "Metadata changed since scan; rescan before editing",
        ));
    }
    let entry = selected_entry.unwrap_or_else(manifest::Entry::absent);
    let asset = Asset {
        id: asset_id.into(),
        name: if relative == "." {
            root.file_name()
                .and_then(|name| name.to_str())
                .unwrap_or(".")
                .into()
        } else {
            asset_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default()
                .into()
        },
        relative_path: relative.into(),
        kind: if is_folder {
            "folder".into()
        } else {
            "file".into()
        },
        extension: if is_folder {
            None
        } else {
            asset_path
                .extension()
                .and_then(|extension| extension.to_str())
                .map(str::to_ascii_lowercase)
        },
        modified_at: asset_meta.modified().ok().and_then(system_time_string),
        size_bytes: asset_meta.is_file().then_some(asset_meta.len()),
        tags: manifest::normalize_tags(entry.tags.iter().cloned()),
        status: if entry.tags.is_empty() {
            "untagged".into()
        } else {
            "ready".into()
        },
        notes: entry.notes.clone(),
        metadata_id: (!entry.id.is_empty()).then(|| entry.id.clone()),
        metadata_state: metadata_state.into(),
        metadata_revision: actual_revision,
    };
    Ok(PreparedTagTarget {
        asset,
        owner_dir: owner_canonical,
        owner_relative,
        key,
        current,
    })
}

fn bulk_edit_tags_domain(
    state: &BackendState,
    library_id: &str,
    targets: &[BulkTagTarget],
    add_tags: &[String],
    remove_tags: &[String],
) -> CommandResult<BulkTagResult> {
    bulk_edit_tags_with_writer(
        state,
        library_id,
        targets,
        add_tags,
        remove_tags,
        manifest::write_atomic,
    )
}

fn change_tags_domain(
    state: &BackendState,
    library_id: &str,
    changes: &[TagChange],
) -> CommandResult<BulkTagResult> {
    change_tags_with_writer(state, library_id, changes, manifest::write_atomic)
}

fn change_tags_with_writer(
    state: &BackendState,
    library_id: &str,
    changes: &[TagChange],
    writer: impl FnMut(&Path, Option<&[u8]>, &[u8]) -> Result<(), String>,
) -> CommandResult<BulkTagResult> {
    let edits: Vec<_> = changes
        .iter()
        .map(|change| TagEdit {
            asset_id: &change.asset_id,
            expected_revision: &change.expected_revision,
            add_tags: &change.add_tags,
            remove_tags: &change.remove_tags,
        })
        .collect();
    write_tag_edits(state, library_id, &edits, writer)
}

fn change_notes_domain(
    state: &BackendState,
    library_id: &str,
    changes: &[NotesChange],
) -> CommandResult<BulkTagResult> {
    change_notes_with_writer(state, library_id, changes, manifest::write_atomic)
}

fn change_notes_with_writer(
    state: &BackendState,
    library_id: &str,
    changes: &[NotesChange],
    writer: impl FnMut(&Path, Option<&[u8]>, &[u8]) -> Result<(), String>,
) -> CommandResult<BulkTagResult> {
    if let Some(change) = changes
        .iter()
        .find(|change| change.notes.len() > manifest::MAX_NOTES_BYTES)
    {
        return Err(AppError {
            message: manifest::NOTES_TOO_LONG.into(),
            path: change.asset_id.strip_prefix("path:").map(str::to_string),
            details: None,
        });
    }
    let targets: Vec<_> = changes
        .iter()
        .map(|change| (change.asset_id.as_str(), change.expected_revision.as_str()))
        .collect();
    write_entries(
        state,
        library_id,
        "Bulk notes edit",
        &targets,
        |index, manifest, key| manifest::mutate_notes(manifest, key, &changes[index].notes),
        writer,
    )
}

struct TagEdit<'a> {
    asset_id: &'a str,
    expected_revision: &'a str,
    add_tags: &'a [String],
    remove_tags: &'a [String],
}

struct PreparedGroup {
    manifest: manifest::Manifest,
    original: Option<Vec<u8>>,
    assets: Vec<Asset>,
    changed: bool,
}

fn bulk_edit_tags_with_writer(
    state: &BackendState,
    library_id: &str,
    targets: &[BulkTagTarget],
    add_tags: &[String],
    remove_tags: &[String],
    writer: impl FnMut(&Path, Option<&[u8]>, &[u8]) -> Result<(), String>,
) -> CommandResult<BulkTagResult> {
    let edits: Vec<_> = targets
        .iter()
        .map(|target| TagEdit {
            asset_id: &target.asset_id,
            expected_revision: &target.expected_revision,
            add_tags,
            remove_tags,
        })
        .collect();
    write_tag_edits(state, library_id, &edits, writer)
}

/// Whether the sidecar at `path` still has exactly these bytes, or is still absent.
fn still_holds(path: &Path, original: Option<&[u8]>) -> bool {
    match fs::read(path) {
        Ok(bytes) => original == Some(bytes.as_slice()),
        Err(error) => error.kind() == std::io::ErrorKind::NotFound && original.is_none(),
    }
}

fn write_tag_edits(
    state: &BackendState,
    library_id: &str,
    edits: &[TagEdit<'_>],
    writer: impl FnMut(&Path, Option<&[u8]>, &[u8]) -> Result<(), String>,
) -> CommandResult<BulkTagResult> {
    if edits
        .iter()
        .flat_map(|edit| edit.add_tags.iter().chain(edit.remove_tags))
        .any(|tag| tag.trim().is_empty())
    {
        return Err(AppError::from("Tag cannot be empty"));
    }
    let targets: Vec<_> = edits
        .iter()
        .map(|edit| (edit.asset_id, edit.expected_revision))
        .collect();
    write_entries(
        state,
        library_id,
        "Bulk tag edit",
        &targets,
        |index, manifest, key| {
            manifest::mutate_tags(
                manifest,
                key,
                edits[index].add_tags,
                edits[index].remove_tags,
            )
        },
        writer,
    )
}

/// Changes the entries of `targets` (row ID and expected revision) with `mutate`, which gets each target's index and
/// says whether it changed anything. Checks every target before the first write, then writes each owning sidecar once
/// and stops at the first failure, which it reports under the name `what`.
fn write_entries(
    state: &BackendState,
    library_id: &str,
    what: &str,
    targets: &[(&str, &str)],
    mutate: impl Fn(usize, &mut manifest::Manifest, &str) -> (manifest::Entry, bool),
    mut writer: impl FnMut(&Path, Option<&[u8]>, &[u8]) -> Result<(), String>,
) -> CommandResult<BulkTagResult> {
    let _sidecar_writes = state.sidecar_write_guard();
    if targets.is_empty() {
        return Err(AppError::from("Select at least one asset"));
    }
    let mut seen = HashSet::new();
    for (asset_id, _) in targets {
        if !seen.insert(asset_id) {
            return Err(AppError::from("Duplicate bulk target asset ID"));
        }
    }
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    inner.rename.note_mutation();
    let root = approved_edit_root(&inner, library_id)?;
    let mut groups: BTreeMap<PathBuf, PreparedGroup> = BTreeMap::new();
    let mut selected_ids = HashSet::new();
    let mut reads = SidecarReads::default();
    for (index, (asset_id, expected_revision)) in targets.iter().enumerate() {
        let prepared = prepare_tag_target_with(
            &inner,
            library_id,
            &root,
            asset_id,
            expected_revision,
            &mut reads,
        )?;
        let source = match &prepared.current.content {
            manifest::ReadManifest::Missing => None,
            manifest::ReadManifest::Valid { manifest, bytes } => Some((manifest, bytes)),
            manifest::ReadManifest::Blocked { .. } => {
                unreachable!("preflight rejects blocked manifests")
            }
        };
        if let Some(entry) = source.and_then(|(manifest, _)| manifest.items.get(&prepared.key)) {
            let id = Uuid::parse_str(&entry.id).expect("parsed manifest UUID");
            if !selected_ids.insert(id) {
                return Err(AppError::at_path(
                    "Duplicate metadata UUID; rescan before editing",
                    &prepared.owner_dir.join(manifest::MANIFEST_NAME),
                ));
            }
        }
        let group = groups
            .entry(prepared.owner_dir.clone())
            .or_insert_with(|| PreparedGroup {
                manifest: source
                    .map_or_else(manifest::Manifest::empty, |(manifest, _)| manifest.clone()),
                original: source.map(|(_, bytes)| bytes.clone()),
                assets: Vec::new(),
                changed: false,
            });
        let (entry, changed) = mutate(index, &mut group.manifest, &prepared.key);
        group.changed |= changed;
        group.assets.push(prepared.with_entry(&entry));
    }
    let mut locations: HashMap<Uuid, usize> = HashMap::new();
    for group in groups.values() {
        for entry in group.manifest.items.values() {
            *locations
                .entry(Uuid::parse_str(&entry.id).expect("validated UUID"))
                .or_default() += 1;
        }
    }
    for group in groups.values() {
        if group
            .assets
            .iter()
            .filter_map(|asset| asset.metadata_id.as_ref())
            .any(|id| {
                locations
                    .get(&Uuid::parse_str(id).expect("validated UUID"))
                    .copied()
                    .unwrap_or_default()
                    > 1
            })
        {
            return Err(AppError::from(
                "Duplicate metadata UUID; rescan before editing",
            ));
        }
    }
    // Serialize every group before the first write; preflight errors cannot leave partial edits.
    let writes: Vec<_> = groups
        .into_iter()
        .map(|(directory, group)| {
            let bytes = group
                .changed
                .then(|| group.manifest.serialize())
                .transpose()
                .map_err(|error| {
                    AppError::at_path(error, &directory.join(manifest::MANIFEST_NAME))
                })?;
            Ok((directory, group, bytes))
        })
        .collect::<CommandResult<_>>()?;
    // The checks used each sidecar as first read. One that changed since stops everything while nothing is written.
    for (directory, group, _) in &writes {
        let path = directory.join(manifest::MANIFEST_NAME);
        if !still_holds(&path, group.original.as_deref()) {
            return Err(AppError::at_path(
                "Manifest changed during bulk preflight; rescan before editing",
                &path,
            ));
        }
    }
    let mut assets = Vec::new();
    for (directory, group, bytes) in writes {
        if let Some(bytes) = bytes {
            // Registration mutex remains held through every replacement; removal cannot race approval.
            if let Err(error) = validate_inside_root(&root, &directory).and_then(|()| {
                writer(
                    &directory.join(manifest::MANIFEST_NAME),
                    group.original.as_deref(),
                    &bytes,
                )
            }) {
                let message = format!("{what} partially applied: {} of {} selected assets completed; remaining changes were not applied", assets.len(), targets.len());
                return Ok(BulkTagResult {
                    assets,
                    error: Some(AppError {
                        message,
                        path: Some(
                            directory
                                .join(manifest::MANIFEST_NAME)
                                .to_string_lossy()
                                .into_owned(),
                        ),
                        details: Some(error),
                    }),
                });
            }
        }
        assets.extend(group.assets);
    }
    Ok(BulkTagResult {
        assets,
        error: None,
    })
}

/// The rows saved by this library's last committed scan, to show while a new scan runs, or none. Display only:
/// it records no edit snapshot, so no command can act on these rows. Reads only the app's data folder.
#[tauri::command]
pub async fn load_saved_catalog(
    library_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<Option<crate::catalog_cache::SavedCatalog>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || load_saved_catalog_domain(&state, &library_id))
        .await
        .map_err(|e| AppError::from(format!("Saved catalog task failed: {e}")))?
}

pub(crate) fn load_saved_catalog_domain(
    state: &BackendState,
    library_id: &str,
) -> CommandResult<Option<crate::catalog_cache::SavedCatalog>> {
    let root_text = {
        let inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        if let Some(issue) = &inner.startup_issue {
            return Err(issue.clone());
        }
        let Some(library) = inner
            .libraries
            .iter()
            .find(|library| library.id == library_id)
        else {
            return Ok(None);
        };
        library.root_path.clone()
    };
    Ok(state.catalogs.load(library_id, &root_text))
}

/// Where the film with this scanned size and time was stopped, or none. Reads only the app's data folder.
#[tauri::command]
pub async fn load_watch_place(
    library_id: String,
    size_bytes: u64,
    modified_at: String,
    state: State<'_, BackendState>,
) -> CommandResult<Option<crate::watch_places::WatchPlace>> {
    let places = state.watch_places.clone();
    let film = crate::watch_places::Film {
        size_bytes,
        modified_at,
    };
    tauri::async_runtime::spawn_blocking(move || places.load(&library_id, &film))
        .await
        .map_err(|e| AppError::from(format!("Watch place task failed: {e}")))
}

/// Keeps where a film was stopped, or forgets it without a place. Writes only to the app's data folder.
#[tauri::command]
pub async fn save_watch_place(
    library_id: String,
    size_bytes: u64,
    modified_at: String,
    place: Option<crate::watch_places::WatchPlace>,
    state: State<'_, BackendState>,
) -> CommandResult<()> {
    let state = state.inner().clone();
    let film = crate::watch_places::Film {
        size_bytes,
        modified_at,
    };
    tauri::async_runtime::spawn_blocking(move || {
        save_watch_place_domain(&state, &library_id, &film, place)
    })
    .await
    .map_err(|e| AppError::from(format!("Watch place task failed: {e}")))?
}

fn save_watch_place_domain(
    state: &BackendState,
    library_id: &str,
    film: &crate::watch_places::Film,
    place: Option<crate::watch_places::WatchPlace>,
) -> CommandResult<()> {
    let known = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?
        .libraries
        .iter()
        .any(|library| library.id == library_id);
    if !known {
        return Err(AppError::from("Unknown library"));
    }
    state
        .watch_places
        .save(library_id, film, place)
        .map_err(AppError::from)
}

/// The kept card picture of one file with this size and time, as a `data:` address, or none. The row may come from a
/// saved catalog, so this also works before the first scan. Reads only the app's cache folder, never the library.
#[tauri::command]
pub async fn load_saved_thumbnail(
    library_id: String,
    asset_id: String,
    size_bytes: u64,
    modified_at: String,
    state: State<'_, BackendState>,
) -> CommandResult<Option<String>> {
    let state = state.inner().clone();
    let drawing = crate::thumbnail_cache::Drawing {
        asset_id,
        size_bytes,
        modified_at,
    };
    tauri::async_runtime::spawn_blocking(move || {
        load_saved_thumbnail_domain(&state, &library_id, &drawing)
    })
    .await
    .map_err(|e| AppError::from(format!("Saved thumbnail task failed: {e}")))?
}

fn load_saved_thumbnail_domain(
    state: &BackendState,
    library_id: &str,
    drawing: &crate::thumbnail_cache::Drawing,
) -> CommandResult<Option<String>> {
    let root = {
        let inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        let mut libraries = inner.libraries.iter();
        libraries
            .find(|library| library.id == library_id)
            .map(|library| library.root_path.clone())
    };
    Ok(root.and_then(|root| state.thumbnails.load(library_id, &root, drawing)))
}

/// Keeps the card picture the page drew of one scanned file, if the file still has the size and time it had in the
/// scan. Returns whether it was kept. Writes only to the app's cache folder.
#[tauri::command]
pub async fn save_thumbnail(
    library_id: String,
    asset_id: String,
    size_bytes: u64,
    modified_at: String,
    picture: String,
    state: State<'_, BackendState>,
) -> CommandResult<bool> {
    let state = state.inner().clone();
    let drawing = crate::thumbnail_cache::Drawing {
        asset_id,
        size_bytes,
        modified_at,
    };
    tauri::async_runtime::spawn_blocking(move || {
        save_thumbnail_domain(&state, &library_id, &drawing, &picture)
    })
    .await
    .map_err(|e| AppError::from(format!("Thumbnail task failed: {e}")))?
}

fn save_thumbnail_domain(
    state: &BackendState,
    library_id: &str,
    drawing: &crate::thumbnail_cache::Drawing,
    picture: &str,
) -> CommandResult<bool> {
    let Some(bytes) = crate::thumbnail_cache::picture_bytes(picture) else {
        return Ok(false);
    };
    let root = asset_operations::root_of_unchanged_file(state, library_id, drawing)?;
    Ok(state.thumbnails.save(library_id, &root, drawing, &bytes))
}

/// What `scan_library` returns: the scan, and in how many milliseconds `reconcile_missing` has something to do.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryScan {
    #[serde(flatten)]
    result: ScanResult,
    #[serde(skip_serializing_if = "Option::is_none")]
    reconcile_in_ms: Option<u64>,
}

#[tauri::command]
pub async fn scan_library(
    library_id: String,
    scan_id: String,
    on_progress: Channel<ScanProgress>,
    state: State<'_, BackendState>,
) -> CommandResult<Option<LibraryScan>> {
    let (root_text, cancellation) = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        if let Some(issue) = &inner.startup_issue {
            return Err(issue.clone());
        }
        let root = inner
            .libraries
            .iter()
            .find(|library| library.id == library_id)
            .map(|library| library.root_path.clone())
            .ok_or_else(|| AppError::from("Unknown library ID"))?;
        let cancellation = Arc::new(AtomicBool::new(false));
        inner
            .scan_cancellations
            .insert((library_id.clone(), scan_id.clone()), cancellation.clone());
        (root, cancellation)
    };
    let backend = state.inner().clone();
    let state = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let sequence = backend.sightings.next_sequence();
        let root = PathBuf::from(&root_text);
        let outcome = (|| {
            let canonical = validate_root(&root).map_err(|error| AppError::scan(&root, error))?;
            if canonical != root {
                return Err(AppError::scan(&root, "Approved library root path changed"));
            }
            let progress_channel = on_progress.clone();
            let result = scan_tree_observed(
                &canonical,
                &library_id,
                &scan_id,
                move |progress| {
                    let _ = progress_channel.send(progress);
                },
                || cancellation.load(Ordering::Relaxed),
            );
            let (result, seen) = match result {
                Ok(result) => result,
                Err(error) if error == "SCAN_CANCELLED" => return Ok(None),
                Err(error) => return Err(AppError::scan(&root, error)),
            };
            let mut inner = state
                .lock()
                .map_err(|_| AppError::from("Library state unavailable"))?;
            if cancellation.load(Ordering::Relaxed) {
                return Ok(None);
            }
            let committed = commit_scan(&mut inner, &library_id, &root, &result)?;
            let catalog_sequence = inner.catalog_sequence;
            drop(inner);
            let mut reconcile_in_ms = None;
            if committed {
                backend
                    .catalogs
                    .save_in_background(catalog_sequence, &root_text, &result);
                backend.prune_thumbnails(catalog_sequence, &root_text, &result, &seen);
                let now = Utc::now().timestamp_millis();
                reconcile_in_ms = record_scan(&backend, &root_text, sequence, &result, &seen, now);
            }
            Ok(Some(LibraryScan {
                result,
                reconcile_in_ms,
            }))
        })();
        if let Ok(mut inner) = state.lock() {
            if inner
                .scan_cancellations
                .get(&(library_id.clone(), scan_id.clone()))
                .is_some_and(|current| Arc::ptr_eq(current, &cancellation))
            {
                inner
                    .scan_cancellations
                    .remove(&(library_id.clone(), scan_id.clone()));
            }
        }
        outcome
    })
    .await
    .map_err(|e| AppError::from(format!("Scanner task failed: {e}")))?
}

/// Async so a long-held backend lock (a commit or a settings write) never
/// blocks the IPC thread; the lookup itself runs in `spawn_blocking`.
#[tauri::command]
pub async fn cancel_scan(
    library_id: String,
    scan_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<bool> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || cancel_scan_domain(&state, &library_id, &scan_id))
        .await
        .map_err(|e| AppError::from(format!("Cancel task failed: {e}")))?
}

pub(crate) fn cancel_scan_domain(
    state: &BackendState,
    library_id: &str,
    scan_id: &str,
) -> CommandResult<bool> {
    let inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    let approved = inner
        .libraries
        .iter()
        .any(|library| library.id == library_id);
    let key = (library_id.to_owned(), scan_id.to_owned());
    // A refresh or scan of a library removed meanwhile is still registered and must stay cancellable.
    if !approved && !inner.scan_cancellations.contains_key(&key) {
        return Err(AppError::from("Unknown library ID"));
    }
    let Some(cancellation) = inner.scan_cancellations.get(&key) else {
        return Ok(false);
    };
    cancellation.store(true, Ordering::Relaxed);
    Ok(true)
}

/// Refresh starts, for the counts-only debug build (`refresh-debug-counter`).
#[cfg(feature = "refresh-debug-counter")]
static REFRESH_STARTS: AtomicU64 = AtomicU64::new(0);

fn note_refresh_start() {
    #[cfg(feature = "refresh-debug-counter")]
    {
        let starts = REFRESH_STARTS.fetch_add(1, Ordering::Relaxed) + 1;
        eprintln!("refresh-debug-counter: starts={starts}");
    }
}

/// What a background refresh found. `status` is `unchanged`, `changed`,
/// `stale` or `cancelled`; only `changed` carries the result. `committed`
/// means the scan summary and edit snapshot were replaced.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RefreshOutcome {
    pub status: &'static str,
    pub committed: bool,
    pub result: Option<ScanResult>,
    /// In how many milliseconds `reconcile_missing` has something to do.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reconcile_in_ms: Option<u64>,
}

impl RefreshOutcome {
    fn bare(status: &'static str) -> Self {
        Self {
            status,
            committed: false,
            result: None,
            reconcile_in_ms: None,
        }
    }
}

/// RAII owner of a refresh's `scan_cancellations` entry, like the rename
/// `ScanRegistration`. Deadlock rule: `Drop` takes the backend mutex, so
/// declare it BEFORE any `MutexGuard` in the same scope (locals drop in
/// reverse order). A poisoned mutex is recovered, never propagated.
struct RefreshRegistration {
    inner: Arc<Mutex<Inner>>,
    key: (String, String),
    flag: Arc<AtomicBool>,
}

impl Drop for RefreshRegistration {
    fn drop(&mut self) {
        let mut inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        // Only remove our own entry: a later scan may have replaced the key.
        if inner
            .scan_cancellations
            .get(&self.key)
            .is_some_and(|current| Arc::ptr_eq(current, &self.flag))
        {
            inner.scan_cancellations.remove(&self.key);
        }
    }
}

/// Rescans a library in the background and reports whether the catalog the
/// UI holds (`known_token`) is out of date. Root validation and traversal run
/// without the backend lock; only the commit (an app-data settings write)
/// holds it. `before_validate` and `after_scan` are test seams.
pub(crate) fn refresh_blocking(
    state: &BackendState,
    library_id: &str,
    scan_id: &str,
    known_token: Option<&str>,
    before_validate: impl FnOnce(),
    after_scan: impl FnOnce(),
) -> Result<RefreshOutcome, AppError> {
    let clock = || Utc::now().timestamp_millis();
    refresh_blocking_at(
        state,
        library_id,
        scan_id,
        known_token,
        &clock,
        before_validate,
        after_scan,
    )
}

/// `refresh_blocking` with a clock for tests.
fn refresh_blocking_at(
    state: &BackendState,
    library_id: &str,
    scan_id: &str,
    known_token: Option<&str>,
    clock: &dyn Fn() -> crate::sightings::Millis,
    before_validate: impl FnOnce(),
    after_scan: impl FnOnce(),
) -> Result<RefreshOutcome, AppError> {
    note_refresh_start();
    let sequence = state.sightings.next_sequence();
    let key = (library_id.to_owned(), scan_id.to_owned());
    let (root_text, generation, flag) = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        if let Some(issue) = &inner.startup_issue {
            return Err(issue.clone());
        }
        let root_text = inner
            .libraries
            .iter()
            .find(|library| library.id == library_id)
            .map(|library| library.root_path.clone())
            .ok_or_else(|| AppError::from("Unknown library ID"))?;
        let generation = inner.rename.current_generation();
        let flag = Arc::new(AtomicBool::new(false));
        inner.scan_cancellations.insert(key.clone(), flag.clone());
        (root_text, generation, flag)
    };
    let _registration = RefreshRegistration {
        inner: state.inner.clone(),
        key,
        flag: flag.clone(),
    };
    before_validate();
    let root = PathBuf::from(&root_text);
    let canonical = validate_root(&root).map_err(|error| AppError::scan(&root, error))?;
    if canonical != root {
        return Err(AppError::scan(&root, "Approved library root path changed"));
    }
    let (result, seen) = match scan_tree_observed(
        &canonical,
        library_id,
        scan_id,
        |_| {},
        || flag.load(Ordering::Relaxed),
    ) {
        Ok(result) => result,
        Err(error) if error == "SCAN_CANCELLED" => return Ok(RefreshOutcome::bare("cancelled")),
        Err(error) => return Err(AppError::scan(&root, error)),
    };
    after_scan();
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    if flag.load(Ordering::Relaxed) {
        return Ok(RefreshOutcome::bare("cancelled"));
    }
    let same_root = inner
        .libraries
        .iter()
        .any(|library| library.id == library_id && library.root_path == root_text);
    if !same_root || inner.rename.current_generation() != generation {
        return Ok(RefreshOutcome::bare("stale"));
    }
    // In-place edits (notes, Trash, rename apply) patch the snapshot rows but keep its token, so the rows
    // must match too before the snapshot counts as current.
    let snapshot_current = inner
        .scan_snapshots
        .get(library_id)
        .is_some_and(|snapshot| {
            snapshot.root == root
                && snapshot.token == result.catalog_token
                && snapshot.assets.len() == result.assets.len()
                && result
                    .assets
                    .iter()
                    .all(|asset| snapshot.assets.get(&asset.id) == Some(asset))
        });
    let committed = !snapshot_current;
    if committed {
        if !commit_scan(&mut inner, library_id, &root, &result)? {
            return Ok(RefreshOutcome::bare("stale"));
        }
        let catalog_sequence = inner.catalog_sequence;
        drop(inner);
        state
            .catalogs
            .save_in_background(catalog_sequence, &root_text, &result);
        state.prune_thumbnails(catalog_sequence, &root_text, &result, &seen);
    } else {
        drop(inner);
    }
    // Also when nothing changed: a wait may be over by now.
    let reconcile_in_ms = record_scan(state, &root_text, sequence, &result, &seen, clock());
    if known_token == Some(result.catalog_token.as_str()) {
        return Ok(RefreshOutcome {
            status: "unchanged",
            committed,
            result: None,
            reconcile_in_ms,
        });
    }
    Ok(RefreshOutcome {
        status: "changed",
        committed,
        result: Some(result),
        reconcile_in_ms,
    })
}

/// A cleanup run that `cancel_scan` can stop. It is unregistered when dropped.
pub(crate) struct CleanupRun {
    pub(crate) root: PathBuf,
    flag: Arc<AtomicBool>,
    _registration: RefreshRegistration,
}

impl CleanupRun {
    pub(crate) fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::Relaxed)
    }
}

/// For `reconcile_apply`: short looks at the backend state. None makes a library-volume call under the lock.
impl BackendState {
    pub(crate) fn sightings(&self) -> &crate::sightings::SightingsStore {
        &self.sightings
    }

    pub(crate) fn begin_cleanup(
        &self,
        library_id: &str,
        run_id: &str,
    ) -> CommandResult<CleanupRun> {
        let key = (library_id.to_owned(), run_id.to_owned());
        let flag = Arc::new(AtomicBool::new(false));
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        if let Some(issue) = &inner.startup_issue {
            return Err(issue.clone());
        }
        let root = inner
            .libraries
            .iter()
            .find(|library| library.id == library_id)
            .map(|library| PathBuf::from(&library.root_path))
            .ok_or_else(|| AppError::from("Unknown library ID"))?;
        inner.scan_cancellations.insert(key.clone(), flag.clone());
        drop(inner);
        Ok(CleanupRun {
            root,
            flag: flag.clone(),
            _registration: RefreshRegistration {
                inner: self.inner.clone(),
                key,
                flag,
            },
        })
    }

    /// Whether the library is still approved at this root.
    pub(crate) fn has_library(&self, library_id: &str, root: &Path) -> bool {
        self.inner.lock().is_ok_and(|inner| {
            inner
                .libraries
                .iter()
                .any(|library| library.id == library_id && Path::new(&library.root_path) == root)
        })
    }

    /// Deletes leftovers of libraries that are no longer in the app. Call it once, at the start. Without readable
    /// settings nobody knows which libraries those are, so nothing is deleted.
    pub(crate) fn sweep_sightings(&self) {
        if let Some(library_ids) = self.known_libraries() {
            self.sightings.sweep(&library_ids);
        }
    }

    /// Forgets where films of unknown libraries were stopped, by the same rule. Call it once, at the start.
    pub(crate) fn sweep_watch_places(&self) {
        if let Some(library_ids) = self.known_libraries() {
            let places = self.watch_places.clone();
            std::thread::spawn(move || places.sweep(&library_ids));
        }
    }

    /// Deletes the working folders of moves that a crash or a restart cut off. They hold only copies. Call it once, at
    /// the start.
    pub(crate) fn sweep_move_work(&self) {
        let work = self.move_work.clone();
        std::thread::spawn(move || work.sweep());
    }

    /// Every library's ID, or none while the settings can't be read.
    fn known_libraries(&self) -> Option<Vec<String>> {
        let inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if inner.startup_issue.is_some() {
            return None;
        }
        let libraries = inner.libraries.iter();
        Some(libraries.map(|library| library.id.clone()).collect())
    }

    /// Keeps card pictures in `cache_folder` from now on, and deletes leftovers there on a thread of its own, by the
    /// same rule as `sweep_sightings`. Call it once, at the start.
    pub(crate) fn keep_thumbnails_in(&mut self, cache_folder: &Path) {
        self.thumbnails = crate::thumbnail_cache::ThumbnailCache::new(cache_folder);
        if let Some(library_ids) = self.known_libraries() {
            let thumbnails = self.thumbnails.clone();
            std::thread::spawn(move || thumbnails.sweep(&library_ids));
        }
    }

    /// Deletes pictures of files that are gone or changed, unless some folder couldn't be read in this scan.
    fn prune_thumbnails(
        &self,
        sequence: u64,
        root: &str,
        result: &ScanResult,
        seen: &ScanObservations,
    ) {
        let mut folders = seen.folders.iter();
        if folders.all(|(path, folder)| folder.listed || in_system_folder(path)) {
            self.thumbnails
                .prune_in_background(sequence, &result.library_id, root, &result.assets);
        }
    }

    /// Voids rename previews and scans that started before a sidecar was written.
    pub(crate) fn note_sidecar_written(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        inner.rename.note_mutation();
    }
}

/// One folder as it is on disk now, listed the way a scan does.
pub(crate) struct FreshFolder {
    pub(crate) path: PathBuf,
    /// Exact names, also of entries a scan skips.
    pub(crate) names: HashSet<String>,
    /// Files and folders by name.
    pub(crate) items: HashMap<String, (Asset, Option<FileId>)>,
}

/// Checks that `folder` (relative, `.` for the root) is still a real folder inside the approved root.
pub(crate) fn checked_folder(root: &Path, folder: &str) -> Result<PathBuf, String> {
    if validate_root(root)? != root {
        return Err("Approved library root path changed".into());
    }
    let path = if folder == "." {
        root.to_path_buf()
    } else {
        root.join(folder)
    };
    validate_inside_root(root, &path)?;
    if !fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_dir()) {
        return Err("Folder is not a directory".into());
    }
    Ok(path)
}

/// An error if anything in the folder could not be read.
pub(crate) fn fresh_folder(
    root: &Path,
    folder: &str,
    volume: &RootVolume,
) -> Result<FreshFolder, String> {
    let path = checked_folder(root, folder)?;
    let listing = list_directory(root, &path, Path::new(folder), &|| false, Some(volume));
    if listing.incomplete || listing.root_error.is_some() {
        return Err("Folder could not be listed".into());
    }
    let items = listing.entries.into_iter().filter_map(|entry| match entry {
        ListedEntry::Row { asset, file_id, .. } => Some((asset.name.clone(), (*asset, file_id))),
        ListedEntry::Issue(_) => None,
    });
    Ok(FreshFolder {
        path,
        names: listing.names,
        items: items.collect(),
    })
}

/// Background refresh command.
#[tauri::command]
pub async fn refresh_library(
    library_id: String,
    scan_id: String,
    known_token: Option<String>,
    state: State<'_, BackendState>,
) -> CommandResult<RefreshOutcome> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        refresh_blocking(
            &state,
            &library_id,
            &scan_id,
            known_token.as_deref(),
            || {},
            || {},
        )
    })
    .await
    .map_err(|e| AppError::from(format!("Refresh task failed: {e}")))?
}

#[tauri::command]
pub async fn delete_assets(
    library_id: String,
    targets: Vec<BulkTagTarget>,
    keep: Option<Vec<String>>,
    state: State<'_, BackendState>,
) -> CommandResult<asset_operations::TrashResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let keep = keep.unwrap_or_default();
        asset_operations::delete_assets_domain(&state, &library_id, &targets, &keep)
    })
    .await
    .unwrap_or_else(|error| {
        // It stopped somewhere in the middle, so this can't be an `Err`, which means that nothing moved.
        Ok(asset_operations::TrashResult {
            completed_ids: Vec::new(),
            error: Some(format!("Trash task failed: {error}").into()),
            metadata_left: Vec::new(),
            maybe_moved: true,
            undo_id: None,
        })
    })
}

#[tauri::command]
pub async fn preview_asset(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<asset_operations::PreviewResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        asset_operations::preview_asset_domain(&state, &library_id, &asset_id)
    })
    .await
    .map_err(|error| AppError::from(format!("Asset preview task failed: {error}")))?
}

/// Meshes STEP bytes in a helper process that is stopped after `timeout`.
fn mesh_step_within(
    timeout: std::time::Duration,
    source: &[u8],
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<u8>, crate::model_mesh::ModelError> {
    crate::step_helper::mesh_in_helper(
        &crate::step_helper::HelperCommand::this_executable()?,
        source,
        timeout,
        &crate::model_mesh::Limits::default(),
        cancelled,
    )
}

/// Latest model preview request; a running parse stops once a newer request takes this number.
static LATEST_MODEL_PREVIEW: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Reads one 3MF, STL or OBJ asset and returns its triangle mesh in the `model_mesh::encode` layout, as raw bytes
/// (an `ArrayBuffer` in the webview). Only the newest request runs to the end.
#[tauri::command]
pub async fn preview_model(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<tauri::ipc::Response> {
    use std::sync::atomic::Ordering;
    let state = state.inner().clone();
    let request = LATEST_MODEL_PREVIEW.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let superseded = || LATEST_MODEL_PREVIEW.load(Ordering::SeqCst) != request;
        let step = |source: &[u8], cancelled: &dyn Fn() -> bool| {
            mesh_step_within(crate::step_helper::TIMEOUT, source, cancelled)
        };
        asset_operations::preview_model_domain(&state, &library_id, &asset_id, &superseded, &step)
            .map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|error| AppError::from(format!("Model preview task failed: {error}")))?
}

/// Reads one 3MF, STL, OBJ or STEP asset for a card thumbnail. Unlike `preview_model` it never stops, or is stopped by, another
/// request, so drawing a grid can't cancel the model the details panel is loading (the webview asks for one STEP
/// file and one other model at a time). STEP files get less time and a smaller size limit than in the details panel.
#[tauri::command]
pub async fn preview_model_thumbnail(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<tauri::ipc::Response> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let never = || false;
        let step = |source: &[u8], cancelled: &dyn Fn() -> bool| {
            mesh_step_within(crate::step_helper::THUMBNAIL_TIMEOUT, source, cancelled)
        };
        asset_operations::model_thumbnail_domain(&state, &library_id, &asset_id, &never, &step)
            .map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|error| AppError::from(format!("Model thumbnail task failed: {error}")))?
}

/// Latest document preview request; a running read stops once a newer request takes this number.
static LATEST_DOCUMENT_PREVIEW: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Reads one Word, Excel or PowerPoint asset and returns its text preview as JSON (`document_preview`). Only the
/// newest request runs to the end.
#[tauri::command]
pub async fn preview_document(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<crate::document_preview::DocumentPreview> {
    use std::sync::atomic::Ordering;
    let state = state.inner().clone();
    let request = LATEST_DOCUMENT_PREVIEW.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let superseded = || LATEST_DOCUMENT_PREVIEW.load(Ordering::SeqCst) != request;
        asset_operations::preview_document_domain(&state, &library_id, &asset_id, &superseded)
    })
    .await
    .map_err(|error| AppError::from(format!("Document preview task failed: {error}")))?
}

/// Latest ZIP contents request; a running read stops once a newer request takes this number.
static LATEST_ZIP_PREVIEW: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Lists what is in one ZIP asset (`zip_contents`). Nothing is unpacked. Only the newest request runs to the end.
#[tauri::command]
pub async fn preview_zip(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<zip_contents::ZipContents> {
    use std::sync::atomic::Ordering;
    let state = state.inner().clone();
    let request = LATEST_ZIP_PREVIEW.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let superseded = || LATEST_ZIP_PREVIEW.load(Ordering::SeqCst) != request;
        let downloads = &asset_operations::reading_downloads;
        asset_operations::preview_zip_domain(&state, &library_id, &asset_id, downloads, &superseded)
    })
    .await
    .map_err(|error| AppError::from(format!("ZIP preview task failed: {error}")))?
}

/// Reads what a 3MF, FreeCAD or Blender file says about itself (`model_facts`). Apart from the mesh, so it can't stop
/// one that is being read.
#[tauri::command]
pub async fn preview_model_facts(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<crate::model_facts::ModelFacts> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let downloads = &asset_operations::reading_downloads;
        asset_operations::preview_model_facts_domain(&state, &library_id, &asset_id, downloads)
    })
    .await
    .map_err(|error| AppError::from(format!("Model preview task failed: {error}")))?
}

/// Reads what a slicer wrote into a print file (`print_facts`). Only a few MiB at both ends, so a newer request needs
/// not stop it.
#[tauri::command]
pub async fn preview_print(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<crate::print_facts::PrintFacts> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let downloads = &asset_operations::reading_downloads;
        asset_operations::preview_print_domain(&state, &library_id, &asset_id, downloads)
    })
    .await
    .map_err(|error| AppError::from(format!("Print file preview task failed: {error}")))?
}

/// Latest request for a file in a ZIP, of both commands below.
static LATEST_ZIP_ITEM: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// True once a newer file in a ZIP, another ZIP or a model was asked for. Never for a card, which stops no other either.
fn zip_item_superseded(for_card: bool) -> impl Fn() -> bool {
    use std::sync::atomic::Ordering;
    let request = if for_card {
        0
    } else {
        LATEST_ZIP_ITEM.fetch_add(1, Ordering::SeqCst) + 1
    };
    let others = || {
        (
            LATEST_ZIP_PREVIEW.load(Ordering::SeqCst),
            LATEST_MODEL_PREVIEW.load(Ordering::SeqCst),
        )
    };
    let before = others();
    move || !for_card && (LATEST_ZIP_ITEM.load(Ordering::SeqCst) != request || others() != before)
}

/// Reads one picture or text file in a ZIP asset for the preview. `inside` is a path as `preview_zip` lists it.
#[tauri::command]
pub async fn preview_zip_item(
    library_id: String,
    asset_id: String,
    inside: String,
    for_card: bool,
    state: State<'_, BackendState>,
) -> CommandResult<asset_operations::PreviewResult> {
    let state = state.inner().clone();
    let superseded = zip_item_superseded(for_card);
    tauri::async_runtime::spawn_blocking(move || {
        let downloads = &asset_operations::reading_downloads;
        asset_operations::preview_zip_item_domain(
            &state,
            &library_id,
            &asset_id,
            &inside,
            downloads,
            &superseded,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("ZIP preview task failed: {error}")))?
}

/// Reads one 3D model in a ZIP asset, as `preview_model` does for an asset.
#[tauri::command]
pub async fn preview_zip_model(
    library_id: String,
    asset_id: String,
    inside: String,
    for_card: bool,
    state: State<'_, BackendState>,
) -> CommandResult<tauri::ipc::Response> {
    let state = state.inner().clone();
    let superseded = zip_item_superseded(for_card);
    tauri::async_runtime::spawn_blocking(move || {
        let step = |source: &[u8], cancelled: &dyn Fn() -> bool| {
            mesh_step_within(crate::step_helper::TIMEOUT, source, cancelled)
        };
        asset_operations::preview_zip_model_domain(
            &state,
            &library_id,
            &asset_id,
            &inside,
            &asset_operations::reading_downloads,
            &superseded,
            &step,
        )
        .map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|error| AppError::from(format!("ZIP preview task failed: {error}")))?
}

/// Lists what is in up to 20 ZIP assets, for the search. Nothing is unpacked or downloaded.
#[tauri::command]
pub async fn zip_names(
    library_id: String,
    asset_ids: Vec<String>,
    state: State<'_, BackendState>,
) -> CommandResult<Vec<asset_operations::ZipNames>> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let downloads = &asset_operations::reading_downloads;
        asset_operations::zip_names_domain(&state, &library_id, asset_ids, downloads)
    })
    .await
    .map_err(|error| AppError::from(format!("Reading ZIP files failed: {error}")))?
}

/// Reads one PDF asset and returns its bytes as raw bytes (an `ArrayBuffer` in the webview) for the PDF viewer.
#[tauri::command]
pub async fn preview_pdf(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<tauri::ipc::Response> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        asset_operations::preview_pdf_domain(&state, &library_id, &asset_id)
            .map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|error| AppError::from(format!("PDF preview task failed: {error}")))?
}

/// Latest video request; reading an MKV file for its index stops once a newer request takes this number.
static LATEST_VIDEO: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static LATEST_SUBTITLES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Prepares one video for playback and returns the token the webview plays it from (`media_stream`), or why it can't
/// be played here. `read_all` allows reading a very large MKV file once.
#[tauri::command]
pub async fn prepare_video(
    library_id: String,
    asset_id: String,
    read_all: bool,
    state: State<'_, BackendState>,
    registry: State<'_, crate::media_stream::MediaRegistry>,
) -> CommandResult<crate::media_stream::VideoSource> {
    use std::sync::atomic::Ordering;
    let request = LATEST_VIDEO.fetch_add(1, Ordering::SeqCst) + 1;
    let state = state.inner().clone();
    let registry = registry.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let superseded = || LATEST_VIDEO.load(Ordering::SeqCst) != request;
        asset_operations::prepare_video_domain(
            &state,
            &registry,
            &library_id,
            &asset_id,
            read_all,
            &superseded,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Video preview task failed: {error}")))?
}

/// Like `prepare_video`, for a card thumbnail: remembered apart from the video the details panel plays.
#[tauri::command]
pub async fn prepare_video_thumbnail(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
    registry: State<'_, crate::media_stream::MediaRegistry>,
) -> CommandResult<crate::media_stream::VideoSource> {
    let state = state.inner().clone();
    let registry = registry.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        asset_operations::prepare_video_thumbnail_domain(&state, &registry, &library_id, &asset_id)
    })
    .await
    .map_err(|error| AppError::from(format!("Video thumbnail task failed: {error}")))?
}

/// Reads the subtitle files beside one video (`subtitles`).
#[tauri::command]
pub async fn load_subtitles(
    library_id: String,
    asset_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<crate::subtitles::Subtitles> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        asset_operations::load_subtitles_domain(&state, &library_id, &asset_id)
    })
    .await
    .map_err(|error| AppError::from(format!("Subtitle task failed: {error}")))?
}

/// Reads one subtitle track stored inside a video (`mkv_subtitles`, `mp4_subtitles`). A newer request stops an older
/// one, and one without a track only does that.
#[tauri::command]
pub async fn load_inside_subtitles(
    library_id: String,
    asset_id: String,
    track: Option<u64>,
    read_all: bool,
    state: State<'_, BackendState>,
) -> CommandResult<crate::mkv_subtitles::Loaded> {
    use std::sync::atomic::Ordering;
    let request = LATEST_SUBTITLES.fetch_add(1, Ordering::SeqCst) + 1;
    let Some(track) = track else {
        return Ok(crate::mkv_subtitles::Loaded::Stopped);
    };
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let superseded = || LATEST_SUBTITLES.load(Ordering::SeqCst) != request;
        asset_operations::load_inside_subtitles_domain(
            &state,
            &library_id,
            &asset_id,
            track,
            read_all,
            &superseded,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Subtitle task failed: {error}")))?
}

/// Answers one request to `tam-media://`: a token, an optional `Range` header, and nothing else is read from it.
pub(crate) fn serve_media_request(
    state: &BackendState,
    registry: &crate::media_stream::MediaRegistry,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let head = request.method() == tauri::http::Method::HEAD;
    let answered = if head || request.method() == tauri::http::Method::GET {
        let range = request
            .headers()
            .get(tauri::http::header::RANGE)
            .and_then(|value| value.to_str().ok());
        asset_operations::serve_media_domain(
            state,
            registry,
            request.uri().path().trim_start_matches('/'),
            range,
            head,
        )
    } else {
        crate::media_stream::MediaResponse::plain(405, "Method not allowed")
    };
    let mut response = tauri::http::Response::builder().status(answered.status);
    for (name, value) in answered.headers {
        response = response.header(name, value);
    }
    response
        .body(answered.body)
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

#[path = "asset_operations.rs"]
mod asset_operations;

#[path = "duplicates.rs"]
mod duplicates;
pub use duplicates::{
    __cmd__find_duplicates, __tauri_command_name_find_duplicates, find_duplicates,
};

#[path = "drag_out.rs"]
mod drag_out;
pub(crate) use drag_out::SYSTEM_DRAGS;
pub use drag_out::{__cmd__drag_out, __tauri_command_name_drag_out, drag_out};

#[path = "copy_files.rs"]
mod copy_files;

#[path = "file_source.rs"]
mod file_source;
pub use copy_files::{__cmd__copy_files, __tauri_command_name_copy_files, copy_files};
pub use file_source::{__cmd__file_source, __tauri_command_name_file_source, file_source};
#[path = "paste_files.rs"]
mod paste_files;
pub use paste_files::{__cmd__paste_files, __tauri_command_name_paste_files, paste_files};

#[path = "open_with.rs"]
mod open_with;
pub use open_with::{
    __cmd__choose_program, __cmd__list_programs, __cmd__open_with,
    __tauri_command_name_choose_program, __tauri_command_name_list_programs,
    __tauri_command_name_open_with, choose_program, list_programs, open_with, ListedPrograms,
};

#[path = "library_move.rs"]
mod library_move;
pub use library_move::{
    __cmd__create_move_folder, __cmd__list_move_folders, __cmd__move_to_library,
    __cmd__undo_library_move, __tauri_command_name_create_move_folder,
    __tauri_command_name_list_move_folders, __tauri_command_name_move_to_library,
    __tauri_command_name_undo_library_move, create_move_folder, list_move_folders, move_to_library,
    undo_library_move,
};

#[path = "library_move_copy.rs"]
mod library_move_copy;

#[path = "unpack.rs"]
mod unpack;

#[path = "zip_contents.rs"]
mod zip_contents;

#[path = "drop_add.rs"]
mod drop_add;
pub use drop_add::{
    __cmd__add_dropped, __cmd__choose_files, __cmd__preview_drop, __cmd__wait_for_unpacking,
    __tauri_command_name_add_dropped, __tauri_command_name_choose_files,
    __tauri_command_name_preview_drop, __tauri_command_name_wait_for_unpacking, add_dropped,
    choose_files, preview_drop, wait_for_unpacking,
};

#[path = "undo_delete.rs"]
mod undo_delete;
pub use undo_delete::{__cmd__undo_delete, __tauri_command_name_undo_delete, undo_delete};

#[path = "asset_move.rs"]
mod asset_move;
pub use asset_move::{
    __cmd__create_folder, __cmd__move_assets, __cmd__rename_assets,
    __tauri_command_name_create_folder, __tauri_command_name_move_assets,
    __tauri_command_name_rename_assets, create_folder, move_assets, rename_assets,
};
pub(crate) use asset_move::{rename_new, RenameError};

fn validate_inside_root(root: &Path, path: &Path) -> Result<(), String> {
    let relative = path
        .strip_prefix(root)
        .map_err(|_| "Path is outside approved library".to_string())?;
    if relative.as_os_str().is_empty() {
        return Ok(());
    }
    let mut current = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(part) = component else {
            return Err("Path contains traversal".into());
        };
        current.push(part);
        let metadata = fs::symlink_metadata(&current)
            .map_err(|error| format!("Could not inspect path component: {error}"))?;
        reject_reparse_or_symlink(&metadata)
            .map_err(|_| "Path contains a symlink or reparse point".to_string())?;
        if fs::canonicalize(&current).ok().as_deref() != Some(current.as_path()) {
            return Err("Path component changed or escaped approved library".into());
        }
    }
    if fs::canonicalize(path).ok().as_deref() != Some(path) {
        return Err("Path changed or escaped approved library".into());
    }
    Ok(())
}

fn validate_root(path: &Path) -> Result<PathBuf, String> {
    let metadata =
        fs::symlink_metadata(path).map_err(|e| format!("Library root unavailable: {e}"))?;
    reject_reparse_or_symlink(&metadata)
        .map_err(|_| "Library root cannot be a symlink or reparse point".to_string())?;
    if !metadata.is_dir() {
        return Err("Library root is not a directory".into());
    }
    fs::canonicalize(path).map_err(|e| format!("Library root unavailable: {e}"))
}

#[cfg(unix)]
fn reject_reparse_or_symlink(meta: &fs::Metadata) -> Result<(), ()> {
    use std::os::unix::fs::FileTypeExt;
    let ty = meta.file_type();
    if ty.is_symlink()
        || ty.is_block_device()
        || ty.is_char_device()
        || ty.is_socket()
        || ty.is_fifo()
    {
        Err(())
    } else {
        Ok(())
    }
}
#[cfg(windows)]
fn reject_reparse_or_symlink(meta: &fs::Metadata) -> Result<(), ()> {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    if meta.file_type().is_symlink() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        Err(())
    } else {
        Ok(())
    }
}
#[cfg(not(any(unix, windows)))]
fn reject_reparse_or_symlink(meta: &fs::Metadata) -> Result<(), ()> {
    if meta.file_type().is_symlink() {
        Err(())
    } else {
        Ok(())
    }
}

/// Folders listed at once during a scan. Local disks gain a little; cloud and network volumes, where each listing
/// can wait on the network, gain the most.
const SCAN_THREADS: usize = 8;

/// One folder's entries, listed by a scan worker.
struct DirListing {
    issues: Vec<ScanIssue>,
    /// In the order the folder listed them.
    entries: Vec<ListedEntry>,
    /// The library root itself could not be read, which fails the whole scan.
    root_error: Option<String>,
    cancelled: bool,
    /// Something in this folder could not be read, so its rows may not be everything in it.
    incomplete: bool,
    /// Every Unicode name the folder listed, also of entries without a row. Only when observing.
    names: HashSet<String>,
    /// Only when observing.
    ids_are_lasting: bool,
    /// Windows could not list this folder's file IDs, or not all of them.
    ids_missing: bool,
}

impl DirListing {
    fn empty() -> Self {
        Self {
            issues: Vec::new(),
            entries: Vec::new(),
            root_error: None,
            cancelled: false,
            incomplete: false,
            names: HashSet::new(),
            ids_are_lasting: false,
            ids_missing: false,
        }
    }

    fn cancelled() -> Self {
        Self {
            cancelled: true,
            ..Self::empty()
        }
    }

    /// The folder was not listed.
    fn with_issue(issue: ScanIssue) -> Self {
        Self {
            issues: vec![issue],
            incomplete: true,
            ..Self::empty()
        }
    }
}

enum ListedEntry {
    Issue(ScanIssue),
    Row {
        asset: Box<Asset>,
        relative: PathBuf,
        /// Set for a folder: what to list next.
        folder: Option<(PathBuf, PathBuf)>,
        /// Only when observing, and only on the library root's volume.
        file_id: Option<FileId>,
    },
}

/// What a scan saw besides rows and issues, for telling a renamed file from a deleted one. Never sent to the
/// frontend and no part of the catalog token.
pub(crate) struct ScanObservations {
    /// Every folder was listed and every sidecar was read or found absent. System folders directly under the
    /// library root don't count.
    pub(crate) complete: bool,
    /// Some file IDs could not be listed, so an ID that is nowhere may still exist.
    pub(crate) ids_missing: bool,
    /// Identity of the library root's volume.
    pub(crate) volume: Option<String>,
    /// By relative path, for rows on that volume. They last only in folders with `ids_are_lasting`.
    pub(crate) file_ids: HashMap<String, FileId>,
    /// By relative path, `.` for the root.
    pub(crate) folders: HashMap<String, FolderObservation>,
}

pub(crate) struct FolderObservation {
    /// All its entries were listed and inspected.
    pub(crate) listed: bool,
    pub(crate) sidecar: SidecarObservation,
    /// The exact names listed, also those without a row. Empty if the folder has no sidecar.
    pub(crate) names: HashSet<String>,
    pub(crate) ids_are_lasting: bool,
}

pub(crate) enum SidecarObservation {
    Valid(manifest::Manifest),
    Absent,
    Blocked,
    /// The folder changed between its listing and the read.
    NotRead,
}

/// Folders the system keeps at the top of a volume and users usually can't open.
const SYSTEM_FOLDERS: [&str; 7] = [
    ".Spotlight-V100",
    ".Trashes",
    ".fseventsd",
    ".DocumentRevisions-V100",
    ".TemporaryItems",
    "System Volume Information",
    "$RECYCLE.BIN",
];

/// Whether `folder` is one of them directly under the library root, or inside one.
fn in_system_folder(folder: &str) -> bool {
    let top = folder.split('/').next().unwrap_or_default();
    SYSTEM_FOLDERS.contains(&top)
}

/// The name of an entry as the drive stores it. macOS lists the names on exFAT and FAT drives decomposed (`o` and
/// two accents) whatever is stored, but resolves a path to the stored spelling, which other computers and sidecars
/// use too. Any other answer, such as the target of a link, leaves the listed name.
pub(crate) fn stored_name(dir: &Path, listed: &str) -> String {
    if !cfg!(target_os = "macos") || unicode_normalization::is_nfc(listed) {
        return listed.to_string();
    }
    stored_spelling(dir, listed, fs::canonicalize(dir.join(listed)).ok())
        .unwrap_or_else(|| listed.to_string())
}

fn stored_spelling(dir: &Path, listed: &str, resolved: Option<PathBuf>) -> Option<String> {
    let resolved = resolved?;
    let name = resolved.file_name()?.to_str()?;
    (resolved.parent() == Some(dir) && name.nfc().eq(listed.nfc())).then(|| name.to_string())
}

/// Lists one folder the way a scan does. `dir` is checked again here, right before it is read. Each entry is
/// inspected without following links: symlinks, reparse points and other special entries are reported and skipped.
/// An entry's own path needs no further check, because its folder was just verified and a listed name never holds
/// a separator or `..`. `observe` also collects names and file IDs.
fn list_directory(
    root: &Path,
    dir: &Path,
    relative_dir: &Path,
    stopped: &dyn Fn() -> bool,
    observe: Option<&RootVolume>,
) -> DirListing {
    let metadata = match fs::symlink_metadata(dir) {
        Ok(metadata) => metadata,
        Err(error) => {
            return DirListing::with_issue(issue(
                "Could not inspect directory",
                relative_dir,
                Some(error),
            ))
        }
    };
    if reject_reparse_or_symlink(&metadata).is_err() || !metadata.is_dir() {
        return DirListing::with_issue(issue_text(
            "Directory changed to symlink or non-directory; not scanned",
            relative_dir,
        ));
    }
    if fs::canonicalize(dir).ok().as_deref() != Some(dir) {
        return DirListing::with_issue(issue_text(
            "Directory path changed; not scanned",
            relative_dir,
        ));
    }
    let read = match fs::read_dir(dir) {
        Ok(read) => read,
        Err(error) if dir == root => {
            return DirListing {
                root_error: Some(format!("Could not read library root: {error}")),
                ..DirListing::empty()
            }
        }
        Err(error) => {
            return DirListing::with_issue(issue(
                "Could not read directory",
                relative_dir,
                Some(error),
            ))
        }
    };
    let mut listing = DirListing::empty();
    let device = file_id::device_and_id(&metadata).0;
    let on_root_volume = observe.is_some_and(|volume| volume.contains(device));
    listing.ids_are_lasting = observe.is_some_and(|volume| volume.ids_are_lasting(dir, device));
    #[cfg(windows)]
    let listed_ids = if on_root_volume {
        let (ids, all) = file_id::ids_in_folder(dir);
        listing.ids_missing = !all;
        ids
    } else {
        HashMap::new()
    };
    for entry in read {
        if stopped() {
            return DirListing::cancelled();
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                listing.incomplete = true;
                listing.entries.push(ListedEntry::Issue(issue(
                    "Could not read directory entry",
                    relative_dir,
                    Some(error),
                )));
                continue;
            }
        };
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            listing.incomplete = true;
            listing.entries.push(ListedEntry::Issue(issue_text(
                "Skipped entry with non-Unicode name",
                relative_dir,
            )));
            continue;
        };
        let name = stored_name(dir, name);
        let name = name.as_str();
        if observe.is_some() {
            listing.names.insert(name.to_string());
        }
        let child_relative = if relative_dir == Path::new(".") {
            PathBuf::from(name)
        } else {
            relative_dir.join(name)
        };
        if metadata_conflict_copy(name) {
            listing.entries.push(ListedEntry::Issue(ScanIssue {
                message: "Possible metadata conflict copy".into(),
                path: path_string(&child_relative).unwrap_or_default(),
                details: "Noncanonical .asset-tags JSON preserved; no automatic merge or deletion"
                    .into(),
            }));
            continue;
        }
        if ignored(name) {
            continue;
        }
        let path = dir.join(name);
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) => {
                listing.incomplete = true;
                listing.entries.push(ListedEntry::Issue(issue(
                    "Could not inspect entry",
                    &child_relative,
                    Some(error),
                )));
                continue;
            }
        };
        if reject_reparse_or_symlink(&metadata).is_err() {
            listing.entries.push(ListedEntry::Issue(issue_text(
                "Skipped symlink or reparse point",
                &child_relative,
            )));
            continue;
        }
        let ty = metadata.file_type();
        if !ty.is_dir() && !ty.is_file() {
            listing.entries.push(ListedEntry::Issue(issue_text(
                "Skipped non-regular filesystem entry",
                &child_relative,
            )));
            continue;
        }
        // macOS keeps an item's extra attributes in such a file on drives that can't hold them, such as exFAT.
        if ty.is_file() && name.starts_with("._") {
            continue;
        }
        let modified_at = metadata.modified().ok().and_then(system_time_string);
        let relative_text = path_string(&child_relative).unwrap_or_else(|| name.to_string());
        let asset = Asset {
            id: format!("path:{relative_text}"),
            name: name.to_string(),
            relative_path: relative_text.clone(),
            kind: if ty.is_dir() { "folder" } else { "file" }.into(),
            extension: if ty.is_file() {
                Path::new(name)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(str::to_ascii_lowercase)
            } else {
                None
            },
            modified_at,
            size_bytes: ty.is_file().then_some(metadata.len()),
            tags: Vec::new(),
            status: "untagged".into(),
            notes: None,
            metadata_id: None,
            metadata_state: "none".into(),
            metadata_revision: manifest::revision(&(
                None::<String>,
                relative_text.as_str(),
                "none",
            )),
        };
        let folder = ty.is_dir().then(|| (path, child_relative.clone()));
        #[cfg(not(windows))]
        let file_id = {
            let (entry_device, id) = file_id::device_and_id(&metadata);
            // A folder that is a mount point has its ID on the other volume.
            id.filter(|_| on_root_volume && entry_device == device)
        };
        #[cfg(windows)]
        let file_id = listed_ids.get(&name_os).copied();
        listing.entries.push(ListedEntry::Row {
            asset: Box::new(asset),
            relative: child_relative,
            folder,
            file_id,
        });
    }
    listing
}

fn scan_tree(
    root: &Path,
    library_id: &str,
    scan_id: &str,
    progress: impl FnMut(ScanProgress),
) -> Result<ScanResult, String> {
    scan_tree_cancellable(root, library_id, scan_id, progress, || false)
}

fn scan_tree_cancellable(
    root: &Path,
    library_id: &str,
    scan_id: &str,
    progress: impl FnMut(ScanProgress),
    is_cancelled: impl Fn() -> bool + Sync,
) -> Result<ScanResult, String> {
    scan_tree_with(root, library_id, scan_id, progress, is_cancelled, None)
        .map(|(result, _)| result)
}

/// `scan_tree_cancellable` that also returns what it saw. Rows, issues and the token are the same.
fn scan_tree_observed(
    root: &Path,
    library_id: &str,
    scan_id: &str,
    progress: impl FnMut(ScanProgress),
    is_cancelled: impl Fn() -> bool + Sync,
) -> Result<(ScanResult, ScanObservations), String> {
    let volume = RootVolume::read(root);
    let (result, observations) = scan_tree_with(
        root,
        library_id,
        scan_id,
        progress,
        is_cancelled,
        Some(&volume),
    )?;
    let observations = observations.ok_or("Scanner stopped unexpectedly")?;
    Ok((result, observations))
}

/// Observations are collected only when `observe` holds the root's volume.
fn scan_tree_with(
    root: &Path,
    library_id: &str,
    scan_id: &str,
    mut progress: impl FnMut(ScanProgress),
    is_cancelled: impl Fn() -> bool + Sync,
    observe: Option<&RootVolume>,
) -> Result<(ScanResult, Option<ScanObservations>), String> {
    let root_meta =
        fs::symlink_metadata(root).map_err(|e| format!("Library root unavailable: {e}"))?;
    reject_reparse_or_symlink(&root_meta)
        .map_err(|_| "Library root cannot be a symlink or reparse point".to_string())?;
    if !root_meta.is_dir() || fs::canonicalize(root).map_err(|e| e.to_string())? != root {
        return Err("Approved library root path changed".into());
    }
    let mut assets = Vec::new();
    let mut issues = Vec::new();
    let mut visited = 0usize;
    let mut seen = HashSet::new();
    let mut file_ids = HashMap::new();
    let mut ids_missing = false;
    let mut folders: HashMap<String, FolderObservation> = HashMap::new();
    // Folders are listed on worker threads, because on a cloud or network volume each listing can wait on the
    // network. This thread alone counts entries, reports progress and decides what to list next, so progress and
    // cancellation behave as in a one-thread walk. The order folders finish in doesn't matter: rows are sorted
    // below, and issues before the token.
    let stop = AtomicBool::new(false);
    let stopped = || stop.load(Ordering::Relaxed) || is_cancelled();
    let (job_sender, job_receiver) = std::sync::mpsc::channel::<(PathBuf, PathBuf)>();
    let job_receiver = Mutex::new(job_receiver);
    let (listing_sender, listings) = std::sync::mpsc::channel::<(PathBuf, DirListing)>();
    let outcome = std::thread::scope(|scope| -> Result<(), String> {
        for _ in 0..SCAN_THREADS {
            let job_receiver = &job_receiver;
            let listing_sender = listing_sender.clone();
            let stopped = &stopped;
            scope.spawn(move || loop {
                let job = job_receiver
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .recv();
                let Ok((dir, relative_dir)) = job else { break };
                let listing = if stopped() {
                    DirListing::cancelled()
                } else {
                    list_directory(root, &dir, &relative_dir, stopped, observe)
                };
                if listing_sender.send((relative_dir, listing)).is_err() {
                    break;
                }
            });
        }
        drop(listing_sender);
        let unexpected = || "Scanner stopped unexpectedly".to_string();
        let result = (|| {
            job_sender
                .send((root.to_path_buf(), PathBuf::from(".")))
                .map_err(|_| unexpected())?;
            let mut outstanding = 1usize;
            while outstanding > 0 {
                let (relative_dir, listing) = listings.recv().map_err(|_| unexpected())?;
                outstanding -= 1;
                if listing.cancelled || is_cancelled() {
                    return Err("SCAN_CANCELLED".to_string());
                }
                if let Some(error) = listing.root_error {
                    return Err(error);
                }
                issues.extend(listing.issues);
                ids_missing |= listing.ids_missing;
                if observe.is_some() {
                    let folder = path_string(&relative_dir)
                        .filter(|path| !path.is_empty())
                        .unwrap_or_else(|| ".".into());
                    folders.insert(
                        folder,
                        FolderObservation {
                            listed: !listing.incomplete,
                            sidecar: SidecarObservation::NotRead,
                            names: listing.names,
                            ids_are_lasting: listing.ids_are_lasting,
                        },
                    );
                }
                for entry in listing.entries {
                    if is_cancelled() {
                        return Err("SCAN_CANCELLED".to_string());
                    }
                    match entry {
                        ListedEntry::Issue(issue) => issues.push(issue),
                        ListedEntry::Row {
                            asset,
                            relative,
                            folder,
                            file_id,
                        } => {
                            if !seen.insert(relative) {
                                continue;
                            }
                            if let Some(id) = file_id {
                                file_ids.insert(asset.relative_path.clone(), id);
                            }
                            assets.push(*asset);
                            if let Some(job) = folder {
                                job_sender.send(job).map_err(|_| unexpected())?;
                                outstanding += 1;
                            }
                            visited += 1;
                            if visited.is_multiple_of(PROGRESS_INTERVAL) {
                                progress(ScanProgress {
                                    library_id: library_id.into(),
                                    scan_id: scan_id.into(),
                                    visited,
                                });
                            }
                        }
                    }
                }
            }
            Ok(())
        })();
        // Workers skip whatever is still queued and end once the job channel closes.
        stop.store(true, Ordering::Relaxed);
        drop(job_sender);
        result
    });
    outcome?;
    if is_cancelled() {
        return Err("SCAN_CANCELLED".into());
    }
    assets.push(Asset {
        id: "path:.".into(),
        name: root
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(".")
            .into(),
        relative_path: ".".into(),
        kind: "folder".into(),
        extension: None,
        modified_at: fs::metadata(root)
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(system_time_string),
        size_bytes: None,
        tags: Vec::new(),
        status: "untagged".into(),
        notes: None,
        metadata_id: None,
        metadata_state: "none".into(),
        metadata_revision: manifest::revision(&(None::<String>, ".", "none")),
    });
    let manifests =
        merge_manifest_metadata_cancellable(root, &mut assets, &mut issues, &is_cancelled)?;
    if is_cancelled() {
        return Err("SCAN_CANCELLED".into());
    }
    assets.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    if is_cancelled() {
        return Err("SCAN_CANCELLED".into());
    }
    let scanned_at = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    progress(ScanProgress {
        library_id: library_id.into(),
        scan_id: scan_id.into(),
        visited,
    });
    // Folders finish in any order, so issues get a fixed one (the token sorts them the same way).
    issues
        .sort_by(|a, b| (&a.path, &a.message, &a.details).cmp(&(&b.path, &b.message, &b.details)));
    let catalog_token = catalog_token(&assets, &issues);
    let observations =
        observe.map(|volume| scan_observations(volume, file_ids, ids_missing, folders, manifests));
    let result = ScanResult {
        library_id: library_id.into(),
        scan_id: scan_id.into(),
        assets,
        issues,
        scanned_at,
        catalog_token,
    };
    Ok((result, observations))
}

/// Joins each listed folder with its sidecar. A folder without one in `manifests` failed its check right before
/// the read and stays `NotRead`.
fn scan_observations(
    volume: &RootVolume,
    file_ids: HashMap<String, FileId>,
    ids_missing: bool,
    mut folders: HashMap<String, FolderObservation>,
    manifests: HashMap<String, manifest::ReadManifest>,
) -> ScanObservations {
    use manifest::ReadManifest;
    for (path, state) in manifests {
        let Some(folder) = folders.get_mut(&path) else {
            continue;
        };
        folder.sidecar = match state {
            ReadManifest::Valid { manifest, .. } => SidecarObservation::Valid(manifest),
            ReadManifest::Blocked { .. } => SidecarObservation::Blocked,
            // It exists, but only online.
            ReadManifest::Missing if folder.names.contains(manifest::MANIFEST_STAND_IN) => {
                SidecarObservation::Blocked
            }
            ReadManifest::Missing => {
                folder.names = HashSet::new();
                SidecarObservation::Absent
            }
        };
    }
    let complete = folders.iter().all(|(path, folder)| {
        in_system_folder(path)
            || (folder.listed
                && matches!(
                    folder.sidecar,
                    SidecarObservation::Valid(_) | SidecarObservation::Absent
                ))
    });
    ScanObservations {
        complete,
        ids_missing,
        volume: volume.identity.clone(),
        file_ids,
        folders,
    }
}

/// `f` applied to every item on up to `threads` threads, with the results in item order.
fn parallel_map<T: Sync, R: Send>(
    items: &[T],
    threads: usize,
    f: impl Fn(&T) -> R + Sync,
) -> Vec<R> {
    if items.len() < 2 || threads < 2 {
        return items.iter().map(f).collect();
    }
    let next = std::sync::atomic::AtomicUsize::new(0);
    let mut results: Vec<(usize, R)> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..threads.min(items.len()))
            .map(|_| {
                scope.spawn(|| {
                    let mut done = Vec::new();
                    loop {
                        let index = next.fetch_add(1, Ordering::Relaxed);
                        let Some(item) = items.get(index) else { break };
                        done.push((index, f(item)));
                    }
                    done
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| {
                worker
                    .join()
                    .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
            })
            .collect()
    });
    results.sort_by_key(|(index, _)| *index);
    results.into_iter().map(|(_, result)| result).collect()
}

#[cfg(test)]
fn merge_manifest_metadata(root: &Path, assets: &mut Vec<Asset>, issues: &mut Vec<ScanIssue>) {
    merge_manifest_metadata_cancellable(root, assets, issues, &|| false)
        .expect("uncancelled metadata merge");
}

/// Returns the sidecar state of every folder that could still be checked right before the read.
fn merge_manifest_metadata_cancellable(
    root: &Path,
    assets: &mut Vec<Asset>,
    issues: &mut Vec<ScanIssue>,
    is_cancelled: &(impl Fn() -> bool + Sync),
) -> Result<HashMap<String, manifest::ReadManifest>, String> {
    use manifest::ReadManifest;
    let mut dirs: Vec<String> = assets
        .iter()
        .filter(|asset| asset.kind == "folder")
        .map(|asset| asset.relative_path.clone())
        .collect();
    dirs.sort();
    dirs.dedup();
    // Each folder's manifest is read on a worker thread: on a cloud or network volume even a folder without one
    // costs a round trip. The scan just listed these folders, so each is only checked again right before its read.
    let read = parallel_map(&dirs, SCAN_THREADS, |relative| {
        if is_cancelled() {
            return None;
        }
        let absolute = if relative == "." {
            root.to_path_buf()
        } else {
            root.join(relative)
        };
        match fs::symlink_metadata(&absolute) {
            Ok(meta) if reject_reparse_or_symlink(&meta).is_ok() && meta.is_dir() => {}
            _ => return None,
        }
        let canonical = match fs::canonicalize(&absolute) {
            Ok(path) if path == absolute && path.starts_with(root) => path,
            _ => return None,
        };
        Some(manifest::read(&canonical))
    });
    if is_cancelled() {
        return Err("SCAN_CANCELLED".into());
    }
    let mut manifests: HashMap<String, ReadManifest> = HashMap::new();
    for (relative, state) in dirs.into_iter().zip(read) {
        let Some(state) = state else { continue };
        if let ReadManifest::Blocked { error, .. } = &state {
            issues.push(ScanIssue {
                message: "Metadata manifest is blocked".into(),
                path: if relative == "." {
                    manifest::MANIFEST_NAME.into()
                } else {
                    format!("{relative}/{}", manifest::MANIFEST_NAME)
                },
                details: error.clone(),
            });
        }
        manifests.insert(relative, state);
    }

    let mut by_uuid: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for (directory, state) in &manifests {
        if let ReadManifest::Valid { manifest, .. } = state {
            for (key, entry) in &manifest.items {
                if is_cancelled() {
                    return Err("SCAN_CANCELLED".into());
                }
                let canonical_id = Uuid::parse_str(&entry.id)
                    .expect("parsed manifest has valid UUIDs")
                    .to_string();
                by_uuid
                    .entry(canonical_id)
                    .or_default()
                    .push((directory.clone(), key.clone()));
            }
        }
    }
    let mut duplicate_locations = HashSet::new();
    for locations in by_uuid.values().filter(|locations| locations.len() > 1) {
        for location in locations {
            duplicate_locations.insert(location.clone());
        }
        issues.push(ScanIssue {
            message: "Duplicate metadata UUID".into(),
            path: locations
                .first()
                .map(|(dir, key)| metadata_display_path(dir, key))
                .unwrap_or_default(),
            details: format!("UUID is shared by {} metadata entries", locations.len()),
        });
    }

    for asset in assets.iter_mut() {
        if is_cancelled() {
            return Err("SCAN_CANCELLED".into());
        }
        let (directory, key) = if asset.relative_path == "." {
            (".".to_string(), ".".to_string())
        } else if asset.kind == "folder" {
            (asset.relative_path.clone(), ".".to_string())
        } else {
            let path = Path::new(&asset.relative_path);
            let parent = path
                .parent()
                .and_then(path_string)
                .filter(|parent| !parent.is_empty())
                .unwrap_or_else(|| ".".into());
            (
                parent,
                path.file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or_default()
                    .to_string(),
            )
        };
        let selected = if asset.kind == "folder" && asset.relative_path != "." {
            let parent_path = Path::new(&asset.relative_path)
                .parent()
                .and_then(path_string)
                .filter(|parent| !parent.is_empty())
                .unwrap_or_else(|| ".".into());
            let basename = Path::new(&asset.relative_path)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default()
                .to_string();
            let parent_entry = manifest_entry(&manifests, &parent_path, &basename);
            let own_entry = manifest_entry(&manifests, &directory, ".");
            if (parent_entry.is_none()
                && matches!(
                    manifests.get(&parent_path),
                    Some(ReadManifest::Blocked { .. })
                ))
                || (own_entry.is_none()
                    && matches!(
                        manifests.get(&directory),
                        Some(ReadManifest::Blocked { .. })
                    ))
            {
                asset.metadata_state = "blocked".into();
                asset.status = "warning".into();
                asset.metadata_revision =
                    manifest::metadata_revision(None, &basename, "folder", &directory, "blocked");
                continue;
            }
            if parent_entry.is_some() && own_entry.is_some() {
                asset.metadata_state = "blocked".into();
                asset.status = "warning".into();
                asset.metadata_revision = manifest::revision(&(
                    parent_entry,
                    own_entry,
                    asset.relative_path.as_str(),
                    "conflict",
                ));
                issues.push(ScanIssue {
                    message: "Conflicting folder metadata ownership".into(),
                    path: asset.relative_path.clone(),
                    details: "Both parent entry and folder manifest `.` describe this folder"
                        .into(),
                });
                continue;
            }
            if own_entry.is_some() || parent_entry.is_none() {
                (directory.clone(), ".".to_string(), own_entry)
            } else {
                (parent_path, basename, parent_entry)
            }
        } else {
            let entry = manifest_entry(&manifests, &directory, &key);
            if entry.is_none()
                && matches!(
                    manifests.get(&directory),
                    Some(ReadManifest::Blocked { .. })
                )
            {
                asset.metadata_state = "blocked".into();
                asset.status = "warning".into();
                asset.metadata_revision = manifest::metadata_revision(
                    None,
                    &key,
                    if asset.kind == "folder" {
                        "folder"
                    } else {
                        "file"
                    },
                    &directory,
                    "blocked",
                );
                continue;
            }
            (directory.clone(), key.clone(), entry)
        };
        let (owner, item_key, entry) = selected;
        let source_state = manifests.get(&owner);
        let blocked = matches!(source_state, Some(ReadManifest::Blocked { .. }));
        let duplicate = entry
            .as_ref()
            .is_some_and(|_| duplicate_locations.contains(&(owner.clone(), item_key.clone())));
        let state = if blocked {
            "blocked"
        } else if duplicate {
            "duplicate"
        } else if entry.is_some() {
            "valid"
        } else {
            "none"
        };
        let revision = manifest::metadata_revision(
            entry.as_ref(),
            &item_key,
            if asset.kind == "folder" {
                "folder"
            } else {
                "file"
            },
            &owner,
            state,
        );
        asset.metadata_revision = revision;
        if blocked || duplicate {
            asset.metadata_state = "blocked".into();
            asset.status = "warning".into();
            if let Some(entry) = entry {
                asset.metadata_id = Some(entry.id);
                asset.tags = manifest::normalize_tags(entry.tags);
                asset.notes = entry.notes;
            }
            continue;
        }
        if let Some(entry) = entry {
            asset.metadata_state = "valid".into();
            asset.metadata_id = Some(entry.id);
            asset.tags = manifest::normalize_tags(entry.tags);
            asset.notes = entry.notes;
            asset.status = if asset.tags.is_empty() {
                "untagged".into()
            } else {
                "ready".into()
            };
        }
    }

    for (directory, state) in &manifests {
        let ReadManifest::Valid { manifest, .. } = state else {
            continue;
        };
        for key in manifest.items.keys() {
            if is_cancelled() {
                return Err("SCAN_CANCELLED".into());
            }
            if key == "." {
                continue;
            }
            let target = if directory == "." {
                key.clone()
            } else {
                format!("{directory}/{key}")
            };
            let child = if directory == "." {
                root.join(key)
            } else {
                root.join(directory).join(key)
            };
            match fs::symlink_metadata(&child) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    let entry = manifest.items.get(key).expect("key belongs to manifest");
                    let id = format!("path:{target}");
                    assets.push(Asset {
                        id,
                        name: key.clone(),
                        relative_path: target.clone(),
                        kind: "file".into(),
                        extension: Path::new(key)
                            .extension()
                            .and_then(|extension| extension.to_str())
                            .map(str::to_ascii_lowercase),
                        modified_at: None,
                        size_bytes: None,
                        tags: manifest::normalize_tags(entry.tags.iter().cloned()),
                        status: "missing".into(),
                        notes: entry.notes.clone(),
                        metadata_id: Some(entry.id.clone()),
                        metadata_state: if duplicate_locations
                            .contains(&(directory.clone(), key.clone()))
                        {
                            "blocked".into()
                        } else {
                            "valid".into()
                        },
                        metadata_revision: manifest::metadata_revision(
                            Some(entry),
                            key,
                            "file",
                            directory,
                            if duplicate_locations.contains(&(directory.clone(), key.clone())) {
                                "duplicate"
                            } else {
                                "valid"
                            },
                        ),
                    });
                    issues.push(ScanIssue {
                        message: "Metadata reference is missing".into(),
                        path: metadata_display_path(directory, key),
                        details: "Stale entry preserved; no matching direct child exists".into(),
                    });
                }
                Err(error) => issues.push(ScanIssue {
                    message: "Could not inspect metadata reference".into(),
                    path: metadata_display_path(directory, key),
                    details: error.to_string(),
                }),
                Ok(_) => {}
            }
        }
    }
    Ok(manifests)
}

fn metadata_display_path(directory: &str, key: &str) -> String {
    if directory == "." {
        format!("{}/{}", directory, key)
    } else {
        format!("{directory}/{}", key)
    }
}

fn manifest_entry(
    manifests: &HashMap<String, manifest::ReadManifest>,
    directory: &str,
    key: &str,
) -> Option<manifest::Entry> {
    match manifests.get(directory) {
        Some(manifest::ReadManifest::Valid { manifest, .. }) => manifest.items.get(key).cloned(),
        _ => None,
    }
}

fn metadata_conflict_copy(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with(".asset-tags") && lower.ends_with(".json") && name != manifest::MANIFEST_NAME
}

fn ignored(name: &str) -> bool {
    metadata_conflict_copy(name)
        || name == ".asset-tags.json"
        || name == ".DS_Store"
        || name == "Thumbs.db"
        || name == "$RECYCLE.BIN"
        || name.starts_with(".asset-tags.tmp-")
}
fn path_string(path: &Path) -> Option<String> {
    if path.components().any(|c| {
        matches!(
            c,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return None;
    }
    let parts: Vec<String> = path
        .components()
        .filter_map(|component| match component {
            Component::CurDir => None,
            Component::Normal(part) => part.to_str().map(str::to_string),
            _ => None,
        })
        .collect();
    if parts.len()
        != path
            .components()
            .filter(|c| matches!(c, Component::Normal(_)))
            .count()
    {
        return None;
    }
    Some(parts.join("/"))
}
fn issue<E: std::fmt::Display>(message: &str, path: &Path, details: Option<E>) -> ScanIssue {
    ScanIssue {
        message: message.into(),
        path: path_string(path).unwrap_or_default(),
        details: details.map(|e| e.to_string()).unwrap_or_default(),
    }
}
fn issue_text(message: &str, path: &Path) -> ScanIssue {
    ScanIssue {
        message: message.into(),
        path: path_string(path).unwrap_or_default(),
        details: String::new(),
    }
}
fn system_time_string(time: SystemTime) -> Option<String> {
    let dt: DateTime<Utc> = time.into();
    Some(dt.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

#[cfg(test)]
#[path = "kept_thumbnail_tests.rs"]
mod kept_thumbnail_tests;

#[cfg(test)]
#[path = "theme_tests.rs"]
mod theme_tests;

#[cfg(test)]
#[path = "pinned_category_tests.rs"]
mod pinned_category_tests;

#[cfg(test)]
#[path = "milestone4_tests.rs"]
mod milestone4_tests;

#[cfg(test)]
#[path = "milestone5_tests.rs"]
mod milestone5_tests;

#[cfg(test)]
#[path = "refresh_tests.rs"]
mod refresh_tests;

#[cfg(test)]
#[path = "saved_catalog_tests.rs"]
mod saved_catalog_tests;

#[cfg(test)]
#[path = "scan_observation_tests.rs"]
mod scan_observation_tests;

#[cfg(test)]
#[path = "tag_rename_tests.rs"]
mod tag_rename_tests;

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::{
        ffi::OsString,
        os::unix::{ffi::OsStringExt, fs::symlink},
    };
    use tempfile::tempdir;

    fn tag_test_library() -> (tempfile::TempDir, PathBuf, BackendState) {
        let dir = tempdir().unwrap();
        let root = dir.path().join("library");
        fs::create_dir(&root).unwrap();
        let root = fs::canonicalize(root).unwrap();
        let state = BackendState::load(dir.path().join("settings.json")).unwrap();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "library".into(),
                    name: "library".into(),
                    root_path: root.to_str().unwrap().into(),
                    asset_count: 0,
                    last_scan_at: None,
                });
                Ok(())
            })
            .unwrap();
        (dir, root, state)
    }

    fn scanned_asset(root: &Path, state: &BackendState, relative: &str) -> Asset {
        let result = scan_tree(root, "library", "scan", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), root, &result);
        result
            .assets
            .into_iter()
            .find(|asset| asset.relative_path == relative)
            .unwrap()
    }

    fn edit_scanned(
        state: &BackendState,
        asset: &Asset,
        adds: &[&str],
        removes: &[&str],
    ) -> CommandResult<Asset> {
        edit_tags_domain(
            state,
            "library",
            &asset.id,
            &asset.metadata_revision,
            &adds.iter().map(|tag| tag.to_string()).collect::<Vec<_>>(),
            &removes
                .iter()
                .map(|tag| tag.to_string())
                .collect::<Vec<_>>(),
        )
    }

    #[test]
    fn every_kind_the_page_offers_can_be_saved() {
        // `fileTypes.test.ts` pins the same file.
        let kinds = include_str!("../../fixtures/search-kinds.json");
        let parsed: Vec<SearchKind> = serde_json::from_str(kinds).unwrap();
        assert_eq!(
            serde_json::to_value(&parsed).unwrap(),
            serde_json::from_str::<serde_json::Value>(kinds).unwrap()
        );
    }

    #[test]
    fn a_stored_name_differs_from_the_listed_one_only_in_its_unicode_form() {
        let dir = Path::new("/library");
        let listed = "ro\u{302}\u{300}ng.stl";
        let spelled = |resolved: &str| stored_spelling(dir, listed, Some(resolved.into()));
        assert_eq!(
            spelled("/library/r\u{1ed3}ng.stl").as_deref(),
            Some("r\u{1ed3}ng.stl")
        );
        assert_eq!(
            spelled("/library/ro\u{302}\u{300}ng.stl").as_deref(),
            Some(listed)
        );
        for elsewhere in [
            "/library/rong.stl",
            "/library/R\u{1ed3}ng.stl",
            "/library/sub/r\u{1ed3}ng.stl",
            "/outside/r\u{1ed3}ng.stl",
            "/",
        ] {
            assert_eq!(spelled(elsewhere), None, "{elsewhere}");
        }
        assert_eq!(stored_spelling(dir, listed, None), None);
    }

    /// Needs a drive whose names macOS lists decomposed: `TAM_OTHER_VOLUME=/Volumes/X cargo test -- --ignored`.
    #[test]
    #[ignore = "needs an exFAT or FAT drive"]
    fn accented_names_on_an_exfat_drive_are_scanned_and_edited() {
        let volume = std::env::var("TAM_OTHER_VOLUME").unwrap();
        for form in ["r\u{1ed3}ng", "ro\u{302}\u{300}ng"] {
            let folder = tempfile::tempdir_in(&volume).unwrap();
            let root = fs::canonicalize(folder.path()).unwrap();
            let (_dir, _, state) = tag_test_library();
            state
                .mutate(|inner| {
                    inner.libraries[0].root_path = root.to_str().unwrap().into();
                    Ok(())
                })
                .unwrap();
            fs::create_dir(root.join(form)).unwrap();
            fs::write(root.join(form).join("in.txt"), b"inside").unwrap();
            let file = format!("{form}.txt");
            fs::write(root.join(&file), b"text").unwrap();
            let id = "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e";
            fs::write(
                root.join(manifest::MANIFEST_NAME),
                format!(r#"{{"schemaVersion":1,"updatedAt":"2026-12-01T00:00:00.000Z","items":{{"{file}":{{"id":"{id}","tags":["old"]}}}}}}"#),
            )
            .unwrap();

            let result = scan_tree(&root, "library", "scan", |_| {}).unwrap();
            assert!(result.issues.is_empty(), "{:?}", result.issues);
            let mut paths: Vec<_> = result
                .assets
                .iter()
                .filter(|asset| !asset.name.starts_with("._"))
                .map(|asset| (asset.relative_path.clone(), asset.status.clone()))
                .collect();
            paths.sort();
            let mut expected = vec![
                (".".to_string(), "untagged".to_string()),
                (form.to_string(), "untagged".into()),
                (format!("{form}/in.txt"), "untagged".into()),
                (file.clone(), "ready".into()),
            ];
            expected.sort();
            assert_eq!(paths, expected);

            for path in [file.clone(), form.to_string(), format!("{form}/in.txt")] {
                let asset = scanned_asset(&root, &state, &path);
                let edited = edit_scanned(&state, &asset, &["new"], &[]).unwrap();
                assert!(edited.tags.contains(&"new".to_string()));
                assert!(scanned_asset(&root, &state, &path)
                    .tags
                    .contains(&"new".to_string()));
            }
            let kept = scanned_asset(&root, &state, &file);
            assert_eq!(kept.tags, ["new", "old"]);
            assert_eq!(kept.metadata_id.as_deref(), Some(id));
            let preview = asset_operations::preview_asset_domain(&state, "library", &kept.id);
            assert_eq!(preview.unwrap().content.as_deref(), Some("text"));
        }
    }

    #[test]
    fn notes_edit_updates_one_scanned_asset_and_noop_preserves_bytes() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("asset.stl"), b"asset bytes").unwrap();
        let mut manifest = manifest::Manifest::empty();
        manifest
            .extra
            .insert("future".into(), serde_json::Value::from(8));
        manifest.items.insert(
            "asset.stl".into(),
            manifest::Entry {
                id: "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e".into(),
                tags: vec!["Style:KeepCase".into()],
                notes: Some("old".into()),
                extra: BTreeMap::from([("custom".into(), serde_json::Value::Bool(true))]),
            },
        );
        fs::write(
            root.join(manifest::MANIFEST_NAME),
            manifest.serialize().unwrap(),
        )
        .unwrap();
        let asset = scanned_asset(&root, &state, "asset.stl");
        let updated = edit_notes_domain(
            &state,
            "library",
            &asset.id,
            &asset.metadata_revision,
            "  revised\\nexact  ",
        )
        .unwrap();
        assert_eq!(updated.notes.as_deref(), Some("  revised\\nexact  "));
        assert_eq!(
            updated.metadata_id.as_deref(),
            Some("76bfd01c-2055-43b1-996a-c3f9f4ab8f7e")
        );
        assert_ne!(updated.metadata_revision, asset.metadata_revision);
        let written = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
        let parsed = manifest::Manifest::parse(&written).unwrap();
        assert_eq!(parsed.extra["future"], 8);
        assert_eq!(parsed.items["asset.stl"].tags, vec!["Style:KeepCase"]);
        assert_eq!(parsed.items["asset.stl"].extra["custom"], true);
        let asset_bytes = fs::read(root.join("asset.stl")).unwrap();
        assert_eq!(asset_bytes, b"asset bytes");

        let no_op = edit_notes_domain(
            &state,
            "library",
            &updated.id,
            &updated.metadata_revision,
            "  revised\\nexact  ",
        )
        .unwrap();
        assert_eq!(no_op, updated);
        assert_eq!(
            fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(),
            written
        );
        assert!(edit_notes_domain(
            &state,
            "library",
            &updated.id,
            &asset.metadata_revision,
            "stale"
        )
        .is_err());
        assert_eq!(
            fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(),
            written
        );
    }

    #[test]
    fn notes_edit_clear_missing_blocked_and_disk_conflict_behaviors() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("asset.stl"), b"asset bytes").unwrap();
        let asset = scanned_asset(&root, &state, "asset.stl");
        let tagged = edit_tags_domain(
            &state,
            "library",
            &asset.id,
            &asset.metadata_revision,
            &["seed".into()],
            &[],
        )
        .unwrap();
        let created = edit_notes_domain(
            &state,
            "library",
            &tagged.id,
            &tagged.metadata_revision,
            "first",
        )
        .unwrap();
        let cleared = edit_notes_domain(
            &state,
            "library",
            &created.id,
            &created.metadata_revision,
            "",
        )
        .unwrap();
        assert_eq!(cleared.notes, None);
        let bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
        assert!(!String::from_utf8(bytes.clone()).unwrap().contains("notes"));
        assert!(edit_notes_domain(
            &state,
            "library",
            "path:gone.stl",
            &asset.metadata_revision,
            "x"
        )
        .is_err());

        let blocked = root.join("blocked");
        fs::create_dir(&blocked).unwrap();
        fs::write(blocked.join(manifest::MANIFEST_NAME), b"{broken").unwrap();
        fs::write(blocked.join("blocked.stl"), b"asset").unwrap();
        let blocked_asset = scanned_asset(&root, &state, "blocked/blocked.stl");
        assert_eq!(blocked_asset.metadata_state, "blocked");
        assert!(edit_notes_domain(
            &state,
            "library",
            &blocked_asset.id,
            &blocked_asset.metadata_revision,
            "x"
        )
        .is_err());
        assert_eq!(
            fs::read(blocked.join(manifest::MANIFEST_NAME)).unwrap(),
            b"{broken"
        );

        let expected = cleared.metadata_revision.clone();
        let manifest_path = root.join(manifest::MANIFEST_NAME);
        fs::write(&manifest_path, b"{external edit").unwrap();
        assert!(edit_notes_domain(&state, "library", &cleared.id, &expected, "conflict").is_err());
        assert_eq!(fs::read(&manifest_path).unwrap(), b"{external edit");
    }

    #[test]
    #[ignore = "165,540-entry phase benchmark; run explicitly with --ignored --nocapture"]
    fn large_catalog_finalization_phase_benchmark() {
        use std::time::Instant;
        let (_dir, root, state) = tag_test_library();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/sample-library");
        fn copy_fixture(source: &Path, destination: &Path) {
            for entry in fs::read_dir(source).unwrap() {
                let entry = entry.unwrap();
                let target = destination.join(entry.file_name());
                if entry.file_type().unwrap().is_dir() {
                    fs::create_dir(&target).unwrap();
                    copy_fixture(&entry.path(), &target);
                } else {
                    fs::copy(entry.path(), target).unwrap();
                }
            }
        }
        copy_fixture(&fixture, &root);
        let mut result = scan_tree(&root, "library", "benchmark", |_| {}).unwrap();
        let template = result
            .assets
            .iter()
            .find(|asset| asset.kind == "file" && asset.status != "missing")
            .unwrap()
            .clone();
        let baseline: Vec<_> = result.assets.clone();
        for index in 0..165_540 {
            let name = format!("synthetic-{index:06}.stl");
            result.assets.push(Asset {
                id: format!("path:{name}"),
                relative_path: name.clone(),
                name,
                tags: Vec::new(),
                status: "untagged".into(),
                metadata_id: None,
                metadata_state: "none".into(),
                notes: None,
                ..template.clone()
            });
        }
        let start = Instant::now();
        result.issues.clear();
        // Remove stale rows before merging; scan_tree adds these after traversal.
        result.assets.retain(|asset| asset.status != "missing");
        merge_manifest_metadata(&root, &mut result.assets, &mut result.issues);
        let merge = start.elapsed();
        let start = Instant::now();
        result
            .assets
            .sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
        let sort = start.elapsed();
        let start = Instant::now();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &result);
        let snapshot = start.elapsed();
        let start = Instant::now();
        let bytes = serde_json::to_vec(&result).unwrap();
        let serialize = start.elapsed();
        eprintln!("assets={} merge={merge:?} sort={sort:?} snapshot={snapshot:?} serialize={serialize:?} bytes={}", result.assets.len(), bytes.len());
        assert_eq!(result.assets.len(), baseline.len() + 165_540);
        for asset in baseline {
            assert_eq!(
                result.assets.iter().find(|item| item.id == asset.id),
                Some(&asset)
            );
        }
        assert_eq!(
            serde_json::from_slice::<ScanResult>(&bytes).unwrap(),
            result
        );
        let inner = state.inner.lock().unwrap();
        let snapshot = &inner.scan_snapshots["library"];
        assert_eq!(snapshot.assets.len(), result.assets.len());
        assert_eq!(
            snapshot.editable_ids.len(),
            result
                .assets
                .iter()
                .filter(|asset| asset.metadata_state != "blocked" && asset.status != "missing")
                .count()
        );
    }

    #[test]
    fn legacy_tags_display_normalized_without_noop_rewriting_sidecar() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("model.stl"), b"asset").unwrap();
        let bytes = br#"{"schemaVersion":1,"updatedAt":"2026-10-05T00:00:00Z","items":{"model.stl":{"id":"76bfd01c-2055-43b1-996a-c3f9f4ab8f7e","tags":[" Favorite ","FAVORITE"]}}}"#;
        fs::write(root.join(manifest::MANIFEST_NAME), bytes).unwrap();
        let scanned = scanned_asset(&root, &state, "model.stl");
        assert_eq!(scanned.tags, vec!["favorite"]);
        let noop = edit_scanned(&state, &scanned, &["favorite"], &[]).unwrap();
        assert_eq!(noop.tags, vec!["favorite"]);
        assert_eq!(noop.metadata_revision, scanned.metadata_revision);
        assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
        let removed = edit_scanned(&state, &noop, &[], &[" FAVORITE "]).unwrap();
        assert!(removed.tags.is_empty());
        assert_eq!(removed.metadata_id, scanned.metadata_id);
    }

    #[test]
    fn command_first_folder_edit_uses_own_manifest_and_round_trips_revision() {
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("Folder")).unwrap();
        let before = scanned_asset(&root, &state, "Folder");
        let edited = edit_scanned(&state, &before, &[" Folder "], &[]).unwrap();
        assert!(!root.join(manifest::MANIFEST_NAME).exists());
        assert!(root.join("Folder").join(manifest::MANIFEST_NAME).exists());
        let after = scanned_asset(&root, &state, "Folder");
        assert_eq!(edited.metadata_revision, after.metadata_revision);
        assert_eq!(edited.metadata_id, after.metadata_id);
        assert_eq!(after.tags, vec!["folder"]);
        edit_scanned(&state, &edited, &[], &["folder"]).unwrap();
    }

    #[test]
    fn command_independent_sibling_edits_accept_original_absent_entry_revision() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.stl"), b"one").unwrap();
        fs::write(root.join("two.stl"), b"two").unwrap();
        let one = scanned_asset(&root, &state, "one.stl");
        let two = scanned_asset(&root, &state, "two.stl");
        edit_scanned(&state, &one, &["one"], &[]).unwrap();
        let two_edited = edit_scanned(&state, &two, &["two"], &[]).unwrap();
        assert_eq!(
            two_edited.metadata_revision,
            scanned_asset(&root, &state, "two.stl").metadata_revision
        );
        assert_eq!(fs::read(root.join("one.stl")).unwrap(), b"one");
        assert_eq!(fs::read(root.join("two.stl")).unwrap(), b"two");
    }

    #[test]
    fn command_existing_manifest_without_target_accepts_scan_revision_and_noop() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("new.stl"), b"asset").unwrap();
        let bytes = manifest::Manifest::empty().serialize().unwrap();
        fs::write(root.join(manifest::MANIFEST_NAME), &bytes).unwrap();
        let before = scanned_asset(&root, &state, "new.stl");
        let noop = edit_scanned(&state, &before, &[], &["absent"]).unwrap();
        assert_eq!(noop.metadata_revision, before.metadata_revision);
        assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
        assert!(noop.metadata_id.is_none());
        edit_scanned(&state, &before, &["new"], &[]).unwrap();
    }

    #[test]
    fn command_rejects_changed_target_changed_owner_unknown_library_and_traversal() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.stl"), b"asset").unwrap();
        let before = scanned_asset(&root, &state, "one.stl");
        let edited = edit_scanned(&state, &before, &["one"], &[]).unwrap();
        let bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
        assert!(edit_scanned(&state, &before, &["stale"], &[]).is_err());
        assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
        assert!(edit_tags_domain(
            &state,
            "unknown",
            &edited.id,
            &edited.metadata_revision,
            &[],
            &[]
        )
        .is_err());
        for id in [
            "path:../escape",
            "path:/tmp/escape",
            "path:Folder/../one.stl",
            "bad",
        ] {
            assert!(
                edit_tags_domain(&state, "library", id, "revision", &["x".into()], &[]).is_err()
            );
        }
        fs::create_dir(root.join("Folder")).unwrap();
        let folder = scanned_asset(&root, &state, "Folder");
        let expected = manifest::revision(&(None::<manifest::Entry>, "Folder"));
        manifest::edit_entry(&root, "Folder", &expected, &["legacy".into()], &[]).unwrap();
        assert!(edit_scanned(&state, &folder, &["stale"], &[]).is_err());
        let legacy = scanned_asset(&root, &state, "Folder");
        let updated = edit_scanned(&state, &legacy, &["new"], &[]).unwrap();
        assert_eq!(updated.metadata_id, legacy.metadata_id);
        assert!(!root.join("Folder").join(manifest::MANIFEST_NAME).exists());
        assert_eq!(
            updated.metadata_revision,
            scanned_asset(&root, &state, "Folder").metadata_revision
        );
    }

    #[test]
    fn command_requires_scan_and_rejects_cached_blocked_assets_with_forged_revision() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.stl"), b"one").unwrap();
        fs::write(root.join("two.stl"), b"two").unwrap();
        assert!(edit_tags_domain(
            &state,
            "library",
            "path:one.stl",
            "revision",
            &["x".into()],
            &[]
        )
        .is_err());
        let mut metadata = manifest::Manifest::empty();
        let entry = manifest::Entry {
            id: "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e".into(),
            tags: vec!["one".into()],
            notes: None,
            extra: Default::default(),
        };
        metadata.items.insert("one.stl".into(), entry.clone());
        metadata.items.insert(
            "two.stl".into(),
            manifest::Entry {
                id: entry.id.to_uppercase(),
                ..entry.clone()
            },
        );
        let bytes = metadata.serialize().unwrap();
        fs::write(root.join(manifest::MANIFEST_NAME), &bytes).unwrap();
        let one = scanned_asset(&root, &state, "one.stl");
        assert_eq!(one.metadata_state, "blocked");
        let forged = manifest::metadata_revision(Some(&entry), "one.stl", "file", ".", "valid");
        assert!(edit_tags_domain(&state, "library", &one.id, &forged, &["x".into()], &[]).is_err());
        assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
    }

    #[test]
    fn command_fresh_folder_conflict_and_malformed_manifest_preserve_bytes() {
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("Folder")).unwrap();
        let folder = scanned_asset(&root, &state, "Folder");
        let empty = manifest::revision(&(None::<manifest::Entry>, "."));
        manifest::edit_entry(&root.join("Folder"), ".", &empty, &["own".into()], &[]).unwrap();
        let empty = manifest::revision(&(None::<manifest::Entry>, "Folder"));
        manifest::edit_entry(&root, "Folder", &empty, &["parent".into()], &[]).unwrap();
        let own_bytes = fs::read(root.join("Folder").join(manifest::MANIFEST_NAME)).unwrap();
        let parent_bytes = fs::read(root.join(manifest::MANIFEST_NAME)).unwrap();
        assert!(edit_scanned(&state, &folder, &["x"], &[]).is_err());
        assert_eq!(
            fs::read(root.join("Folder").join(manifest::MANIFEST_NAME)).unwrap(),
            own_bytes
        );
        assert_eq!(
            fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(),
            parent_bytes
        );
        fs::write(root.join("model.stl"), b"asset").unwrap();
        let file = scanned_asset(&root, &state, "model.stl");
        fs::write(root.join(manifest::MANIFEST_NAME), b"{broken").unwrap();
        assert!(edit_scanned(&state, &file, &["x"], &[]).is_err());
        assert_eq!(
            fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(),
            b"{broken"
        );
    }

    #[test]
    fn command_root_tag_edit_and_fresh_local_duplicate_guard() {
        let (_dir, root, state) = tag_test_library();
        let root_asset = scanned_asset(&root, &state, ".");
        let root_edited = edit_scanned(&state, &root_asset, &["library"], &[]).unwrap();
        assert_eq!(
            root_edited.metadata_revision,
            scanned_asset(&root, &state, ".").metadata_revision
        );
        fs::write(root.join("model.stl"), b"asset").unwrap();
        let model = scanned_asset(&root, &state, "model.stl");
        let edited = edit_scanned(&state, &model, &["model"], &[]).unwrap();
        let entry = manifest_entry_from(&root, "model.stl");
        let mut current = match manifest::read(&root) {
            manifest::ReadManifest::Valid { manifest, .. } => manifest,
            _ => panic!("expected manifest"),
        };
        current.items.insert("gone.stl".into(), entry.clone());
        let bytes = current.serialize().unwrap();
        fs::write(root.join(manifest::MANIFEST_NAME), &bytes).unwrap();
        assert!(edit_scanned(&state, &edited, &["x"], &[])
            .unwrap_err()
            .message
            .contains("Duplicate metadata UUID"));
        assert_eq!(fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(), bytes);
    }

    #[cfg(unix)]
    #[test]
    fn command_rejects_symlink_ancestor_after_scan_without_touching_outside_assets() {
        let (_dir, root, state) = tag_test_library();
        let folder = root.join("Folder");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("model.stl"), b"inside").unwrap();
        let model = scanned_asset(&root, &state, "Folder/model.stl");
        let outside = tempdir().unwrap();
        fs::write(outside.path().join("model.stl"), b"outside").unwrap();
        fs::remove_file(folder.join("model.stl")).unwrap();
        fs::remove_dir(&folder).unwrap();
        symlink(outside.path(), &folder).unwrap();
        assert!(edit_scanned(&state, &model, &["x"], &[]).is_err());
        assert!(!outside.path().join(manifest::MANIFEST_NAME).exists());
        assert_eq!(
            fs::read(outside.path().join("model.stl")).unwrap(),
            b"outside"
        );
    }

    fn bulk_targets(assets: &[Asset]) -> Vec<BulkTagTarget> {
        assets
            .iter()
            .map(|asset| BulkTagTarget {
                asset_id: asset.id.clone(),
                expected_revision: asset.metadata_revision.clone(),
            })
            .collect()
    }

    #[test]
    fn bulk_same_manifest_writes_once_preserves_entry_data_and_returns_scan_revision() {
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("Folder")).unwrap();
        fs::write(root.join("Folder/one.stl"), b"one").unwrap();
        fs::write(root.join("Folder/two.stl"), b"two").unwrap();
        let mut original = manifest::Manifest::empty();
        original
            .extra
            .insert("future".into(), serde_json::json!(42));
        for (name, id) in [
            ("one.stl", "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e"),
            ("two.stl", "bb4e208d-7415-4ba7-9d7d-92192611f6f8"),
            ("stale.stl", "12fd779a-2055-43b1-996a-c3f9f4ab8f7e"),
        ] {
            original.items.insert(
                name.into(),
                manifest::Entry {
                    id: id.into(),
                    tags: vec![" Existing ".into()],
                    notes: (name == "one.stl").then(|| "keep note".into()),
                    extra: [("custom".into(), serde_json::json!(true))]
                        .into_iter()
                        .collect(),
                },
            );
        }
        fs::write(
            root.join("Folder").join(manifest::MANIFEST_NAME),
            original.serialize().unwrap(),
        )
        .unwrap();
        let scanned = scan_tree(&root, "library", "scan", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &scanned);
        let targets = bulk_targets(
            &scanned
                .assets
                .iter()
                .filter(|asset| {
                    asset.relative_path.starts_with("Folder/") && asset.status != "missing"
                })
                .cloned()
                .collect::<Vec<_>>(),
        );
        let writes = std::cell::Cell::new(0usize);
        let result = bulk_edit_tags_with_writer(
            &state,
            "library",
            &targets,
            &[" Added ".into()],
            &["existing".into()],
            |path, expected, bytes| {
                writes.set(writes.get() + 1);
                manifest::write_atomic(path, expected, bytes)
            },
        )
        .unwrap();
        assert_eq!(writes.get(), 1);
        assert!(result.error.is_none());
        assert_eq!(result.assets.len(), 2);
        for asset in result.assets {
            let rescanned = scan_tree(&root, "library", "again", |_| {})
                .unwrap()
                .assets
                .into_iter()
                .find(|item| item.id == asset.id)
                .unwrap();
            assert_eq!(asset.metadata_revision, rescanned.metadata_revision);
            assert_eq!(asset.tags, vec!["added"]);
        }
        let updated = match manifest::read(&root.join("Folder")) {
            manifest::ReadManifest::Valid { manifest, .. } => manifest,
            other => panic!("expected updated manifest, got {other:?}"),
        };
        assert_eq!(updated.extra["future"], 42);
        assert_eq!(updated.items["one.stl"].id, original.items["one.stl"].id);
        assert_eq!(updated.items["one.stl"].notes.as_deref(), Some("keep note"));
        assert_eq!(updated.items["one.stl"].extra["custom"], true);
        assert!(updated.items.contains_key("stale.stl"));
        assert_eq!(fs::read(root.join("Folder/one.stl")).unwrap(), b"one");
    }

    #[test]
    fn bulk_preflight_rejects_stale_missing_blocked_and_duplicate_before_any_write() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("one.stl"), b"one").unwrap();
        fs::write(root.join("two.stl"), b"two").unwrap();
        let scanned = scan_tree(&root, "library", "scan", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &scanned);
        let one = scanned
            .assets
            .iter()
            .find(|asset| asset.relative_path == "one.stl")
            .unwrap()
            .clone();
        let two = scanned
            .assets
            .iter()
            .find(|asset| asset.relative_path == "two.stl")
            .unwrap()
            .clone();
        let writes = std::cell::Cell::new(0usize);
        let writer = |_: &Path, _: Option<&[u8]>, _: &[u8]| -> Result<(), String> {
            writes.set(writes.get() + 1);
            Ok(())
        };
        let mut stale = bulk_targets(&[one.clone(), two.clone()]);
        stale[1].expected_revision = "stale".into();
        assert!(bulk_edit_tags_with_writer(
            &state,
            "library",
            &stale,
            &["tag".into()],
            &[],
            writer
        )
        .is_err());
        assert_eq!(writes.get(), 0);
        let mut missing = two.clone();
        missing.id = "path:gone.stl".into();
        assert!(bulk_edit_tags_with_writer(
            &state,
            "library",
            &bulk_targets(&[one.clone(), missing]),
            &["tag".into()],
            &[],
            writer
        )
        .is_err());
        assert_eq!(writes.get(), 0);
        let duplicate = bulk_targets(&[one.clone(), one.clone()]);
        assert!(bulk_edit_tags_with_writer(
            &state,
            "library",
            &duplicate,
            &["tag".into()],
            &[],
            writer
        )
        .is_err());
        assert_eq!(writes.get(), 0);
        fs::write(root.join(manifest::MANIFEST_NAME), b"{broken").unwrap();
        let after_block = scan_tree(&root, "library", "blocked", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &after_block);
        let blocked = after_block
            .assets
            .iter()
            .find(|asset| asset.relative_path == "one.stl")
            .unwrap()
            .clone();
        assert!(bulk_edit_tags_with_writer(
            &state,
            "library",
            &bulk_targets(&[blocked]),
            &["tag".into()],
            &[],
            writer
        )
        .is_err());
        assert_eq!(writes.get(), 0);
        assert_eq!(
            fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(),
            b"{broken"
        );
    }

    #[test]
    fn bulk_partial_failure_reports_committed_assets_and_cleans_failed_temp() {
        let (_dir, root, state) = tag_test_library();
        fs::create_dir(root.join("a")).unwrap();
        fs::create_dir(root.join("b")).unwrap();
        fs::write(root.join("a/one.stl"), b"one").unwrap();
        fs::write(root.join("b/two.stl"), b"two").unwrap();
        let scanned = scan_tree(&root, "library", "scan", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &scanned);
        let targets = bulk_targets(
            &scanned
                .assets
                .iter()
                .filter(|asset| asset.kind == "file")
                .cloned()
                .collect::<Vec<_>>(),
        );
        let mut attempts = 0usize;
        let result = bulk_edit_tags_with_writer(
            &state,
            "library",
            &targets,
            &["bulk".into()],
            &[],
            |path, expected, bytes| {
                attempts += 1;
                manifest::write_atomic_with_replace(path, expected, bytes, |temp, destination| {
                    if attempts == 2 {
                        Err("injected replacement failure".into())
                    } else {
                        fs::rename(temp, destination).map_err(|error| error.to_string())
                    }
                })
            },
        )
        .unwrap();
        assert_eq!(attempts, 2);
        assert_eq!(result.assets.len(), 1);
        assert!(result.error.as_ref().unwrap().message.contains("partial"));
        assert_eq!(
            result.error.unwrap().details.as_deref(),
            Some("injected replacement failure")
        );
        assert!(
            matches!(manifest::read(&root.join("a")), manifest::ReadManifest::Valid { manifest, .. } if manifest.items["one.stl"].tags == ["bulk"])
        );
        assert!(matches!(
            manifest::read(&root.join("b")),
            manifest::ReadManifest::Missing
        ));
        assert_eq!(fs::read_dir(root.join("b")).unwrap().count(), 1);
    }

    #[test]
    fn saved_search_migrates_persists_updates_deletes_and_isolates_library_ids() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, r#"{"version":1,"libraries":[{"id":"one","name":"One","rootPath":"/one","assetCount":0,"lastScanAt":null},{"id":"two","name":"Two","rootPath":"/two","assetCount":0,"lastScanAt":null}],"activeLibraryId":"one","futureField":{"keep":7}}"#).unwrap();
        let state = BackendState::load(path.clone()).unwrap();
        let filters = SearchFilters {
            query: "favorite".into(),
            view: SearchView::Attention,
            match_mode: MatchMode::Any,
            kind: SearchKind::Folder,
        };
        let created =
            upsert_saved_search_domain(&state, "one", "  Favorites  ", filters.clone(), None)
                .unwrap();
        let saved = created.saved_searches[0].clone();
        assert_eq!(saved.name, "Favorites");
        assert!(
            upsert_saved_search_domain(&state, "one", "favorites", filters.clone(), None).is_err()
        );
        assert!(upsert_saved_search_domain(&state, "one", "  ", filters.clone(), None).is_err());
        assert!(
            upsert_saved_search_domain(&state, "unknown", "Other", filters.clone(), None).is_err()
        );
        assert!(upsert_saved_search_domain(
            &state,
            "two",
            "Wrong owner",
            filters.clone(),
            Some(&saved.id)
        )
        .is_err());
        let changed = SearchFilters {
            query: "status:printed".into(),
            view: SearchView::All,
            match_mode: MatchMode::All,
            kind: SearchKind::File,
        };
        let renamed =
            upsert_saved_search_domain(&state, "one", "Renamed", changed.clone(), Some(&saved.id))
                .unwrap();
        assert_eq!(renamed.saved_searches[0].filters, changed);
        let persisted: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(persisted["futureField"]["keep"], 7);
        assert_eq!(
            BackendState::load(path.clone())
                .unwrap()
                .snapshot()
                .unwrap()
                .saved_searches,
            renamed.saved_searches
        );
        let removed = delete_saved_search_domain(&state, "one", &saved.id).unwrap();
        assert!(removed.saved_searches.is_empty());
        assert!(delete_saved_search_domain(&state, "one", &saved.id).is_err());
    }

    #[test]
    fn remove_library_deletes_only_its_saved_searches_and_persist_failure_rolls_back() {
        let (dir, root, state) = tag_test_library();
        fs::create_dir(root.join("sidecar")).unwrap();
        let filters = SearchFilters {
            query: "x".into(),
            view: SearchView::All,
            match_mode: MatchMode::All,
            kind: SearchKind::All,
        };
        let first = upsert_saved_search_domain(&state, "library", "First", filters.clone(), None)
            .unwrap()
            .saved_searches[0]
            .clone();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "other".into(),
                    name: "other".into(),
                    root_path: root.to_string_lossy().into_owned(),
                    asset_count: 0,
                    last_scan_at: None,
                });
                inner.active_library_id = Some("other".into());
                Ok(())
            })
            .unwrap();
        let second = upsert_saved_search_domain(&state, "other", "Second", filters, None)
            .unwrap()
            .saved_searches[1]
            .clone();
        let result = remove_library_domain(&state, "library").unwrap();
        assert_eq!(result.saved_searches, vec![second.clone()]);
        assert!(root.join("sidecar").exists());
        let settings_path = dir.path().join("settings.json");
        fs::remove_file(&settings_path).unwrap();
        fs::create_dir(&settings_path).unwrap();
        let failed = state.mutate(|inner| {
            inner.saved_searches.clear();
            inner.active_library_id = None;
            Ok(())
        });
        assert!(failed.is_err());
        assert_eq!(state.inner.lock().unwrap().saved_searches, vec![second]);
        assert_eq!(
            state.inner.lock().unwrap().active_library_id.as_deref(),
            Some("other")
        );
        assert!(first.id != state.inner.lock().unwrap().saved_searches[0].id);
    }

    #[test]
    fn a_damaged_saved_search_hides_only_itself_and_stays_in_the_file() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let library = |id: &str| serde_json::json!({"id":id,"name":id,"rootPath":format!("/{id}"),"assetCount":0,"lastScanAt":null});
        let search = |id: &str, library: &str, view: &str| serde_json::json!({"id":id,"libraryId":library,"name":id,"filters":{"query":"x","view":view,"matchMode":"all","kind":"all"}});
        let damaged = [
            search("future", "one", "future"),
            serde_json::json!({"id":"half","libraryId":"two"}),
            serde_json::Value::Null,
        ];
        let original = serde_json::to_vec(&serde_json::json!({
            "version": 1,
            "libraries": [library("one"), library("two")],
            "activeLibraryId": "one",
            "savedSearches": [damaged[0], search("good", "one", "all"), damaged[1], damaged[2]],
        }))
        .unwrap();
        fs::write(&path, &original).unwrap();
        let ids = |state: &BackendState| -> Vec<String> {
            let state = state.snapshot().unwrap();
            state.saved_searches.into_iter().map(|s| s.id).collect()
        };
        let stored = || -> Vec<serde_json::Value> {
            let settings: serde_json::Value =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            settings["savedSearches"].as_array().unwrap().clone()
        };

        let state = BackendState::load(path.clone()).unwrap();
        assert_eq!(state.snapshot().unwrap().libraries.len(), 2);
        assert_eq!(ids(&state), ["good"]);
        assert_eq!(fs::read(&path).unwrap(), original);

        // Any later save keeps what could not be read.
        set_app_theme_domain(&state, AppTheme::Ocean).unwrap();
        assert_eq!(stored().len(), 4);
        assert!(damaged.iter().all(|value| stored().contains(value)));
        let state = BackendState::load(path.clone()).unwrap();
        assert_eq!(ids(&state), ["good"]);

        // A removed library takes its own with it.
        remove_library_domain(&state, "one").unwrap();
        assert_eq!(stored(), damaged[1..]);
    }

    #[test]
    fn only_films_of_known_libraries_are_kept_and_go_with_their_library() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let state = BackendState::load(path.clone()).unwrap();
        state
            .mutate(|inner| {
                for id in ["one", "two"] {
                    inner.libraries.push(LibrarySummary {
                        id: id.into(),
                        name: id.into(),
                        root_path: format!("/tmp/{id}"),
                        asset_count: 0,
                        last_scan_at: None,
                    });
                }
                Ok(())
            })
            .unwrap();
        let film = crate::watch_places::Film {
            size_bytes: 5,
            modified_at: "2026-12-28T06:00:00.000Z".into(),
        };
        let place: crate::watch_places::WatchPlace =
            serde_json::from_str(include_str!("../../fixtures/watch-place.json")).unwrap();
        for id in ["one", "two"] {
            save_watch_place_domain(&state, id, &film, Some(place)).unwrap();
        }
        assert!(save_watch_place_domain(&state, "other", &film, Some(place)).is_err());
        remove_library_domain(&state, "one").unwrap();
        assert!(save_watch_place_domain(&state, "one", &film, Some(place)).is_err());
        let next = BackendState::load(path).unwrap().watch_places;
        assert_eq!(next.load("one", &film), None);
        assert_eq!(next.load("two", &film), Some(place));
    }

    #[test]
    fn settings_round_trip_and_malformed_file_is_preserved() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let state = BackendState::load(path.clone()).unwrap();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "id1".into(),
                    name: "x".into(),
                    root_path: "/tmp/x".into(),
                    asset_count: 0,
                    last_scan_at: None,
                });
                inner.active_library_id = Some("id1".into());
                Ok(())
            })
            .unwrap();
        assert_eq!(
            BackendState::load(path.clone())
                .unwrap()
                .snapshot()
                .unwrap()
                .active_library_id
                .as_deref(),
            Some("id1")
        );
        fs::write(&path, b"{broken").unwrap();
        let malformed = BackendState::load(path.clone()).unwrap();
        assert!(malformed
            .snapshot()
            .unwrap_err()
            .message
            .contains("Could not load library settings"));
        assert_eq!(fs::read(path).unwrap(), b"{broken");
    }

    /// macOS writes such a file beside an item on drives that can't hold its extra attributes, such as exFAT.
    #[test]
    fn scan_leaves_out_mac_helper_files_but_keeps_their_entries() {
        let dir = tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::write(root.join("photo.jpg"), b"photo").unwrap();
        fs::write(root.join("._photo.jpg"), b"helper").unwrap();
        fs::write(root.join("._.asset-tags.json"), b"helper").unwrap();
        fs::create_dir(root.join("._folder")).unwrap();
        let sidecar = br#"{"schemaVersion":1,"updatedAt":"2026-12-01T00:00:00.000Z","items":{"._photo.jpg":{"id":"76bfd01c-2055-43b1-996a-c3f9f4ab8f7e","tags":["x"]}}}"#;
        fs::write(root.join(manifest::MANIFEST_NAME), sidecar).unwrap();
        let result = scan_tree(&root, "library", "scan", |_| {}).unwrap();
        let paths: Vec<_> = result
            .assets
            .iter()
            .map(|asset| asset.relative_path.as_str())
            .collect();
        assert_eq!(paths, [".", "._folder", "photo.jpg"]);
        assert!(result.issues.is_empty(), "{:?}", result.issues);
        assert_eq!(fs::read(root.join("._photo.jpg")).unwrap(), b"helper");
        assert_eq!(
            fs::read(root.join(manifest::MANIFEST_NAME)).unwrap(),
            sidecar
        );
    }

    #[test]
    fn scan_filters_junk_and_preserves_files_and_manifest() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("library");
        fs::create_dir(&root).unwrap();
        fs::create_dir(root.join("folder")).unwrap();
        fs::write(root.join("猫 space.stl"), b"asset bytes").unwrap();
        fs::write(root.join(".asset-tags.json"), b"manifest bytes").unwrap();
        for junk in [
            ".DS_Store",
            "Thumbs.db",
            "$RECYCLE.BIN",
            ".asset-tags.tmp-private",
        ] {
            fs::write(root.join(junk), b"junk").unwrap();
        }
        let before_asset = fs::read(root.join("猫 space.stl")).unwrap();
        let before_manifest = fs::read(root.join(".asset-tags.json")).unwrap();
        let root = fs::canonicalize(root).unwrap();
        let mut progress = Vec::new();
        let result =
            scan_tree(&root, "library-id", "scan-id", |event| progress.push(event)).unwrap();
        assert_eq!(
            result
                .assets
                .iter()
                .map(|a| a.relative_path.as_str())
                .collect::<Vec<_>>(),
            vec![".", "folder", "猫 space.stl"]
        );
        assert_eq!(result.assets[0].id, "path:.");
        assert_eq!(result.assets[2].id, "path:猫 space.stl");
        assert_eq!(result.assets[2].size_bytes, Some(before_asset.len() as u64));
        assert_eq!(result.assets[2].extension.as_deref(), Some("stl"));
        assert_eq!(progress.last().unwrap().visited, 2);
        assert_eq!(fs::read(root.join("猫 space.stl")).unwrap(), before_asset);
        assert_eq!(
            fs::read(root.join(".asset-tags.json")).unwrap(),
            before_manifest
        );
    }

    #[test]
    fn fixture_scan_finds_expected_entries_and_unicode() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/sample-library");
        let root = fs::canonicalize(root).unwrap();
        let result = scan_tree(&root, "fixture", "scan", |_| {}).unwrap();
        assert_eq!(result.assets.len(), 9);
        assert!(result
            .assets
            .iter()
            .any(|a| a.relative_path == "参考資料/猫と狐.txt"));
        assert!(result
            .assets
            .iter()
            .all(|a| !a.relative_path.contains(".asset-tags.json")));
        assert_eq!(result.assets[0].relative_path, ".");
    }

    #[test]
    fn mutate_errors_roll_back_state() {
        let dir = tempdir().unwrap();
        let state = BackendState::load(dir.path().join("settings.json")).unwrap();
        assert!(state
            .mutate(|inner| {
                inner.active_library_id = Some("bad".into());
                Err::<(), _>("expected".into())
            })
            .is_err());
        assert_eq!(state.snapshot().unwrap().active_library_id, None);
    }

    #[test]
    fn scanning_empty_library_returns_root_only() {
        let dir = tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let result = scan_tree(&root, "empty", "scan-empty", |_| {}).unwrap();
        assert_eq!(result.assets.len(), 1);
        assert_eq!(result.assets[0].relative_path, ".");
        assert_eq!(result.assets[0].kind, "folder");
    }

    #[test]
    fn missing_root_returns_scan_error() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("removed-library");
        let error = validate_root(&root).unwrap_err();
        let command_error = AppError::scan(&root, error);
        assert_eq!(command_error.message, "Could not scan library");
        assert_eq!(command_error.path.as_deref(), Some(root.to_str().unwrap()));
        assert!(command_error
            .details
            .unwrap()
            .contains("Library root unavailable"));
    }

    #[test]
    fn cancellable_scan_stops_traversal_without_final_result() {
        let dir = tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        for index in 0..300 {
            fs::File::create(root.join(format!("asset-{index:03}.bin"))).unwrap();
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        let signal = cancelled.clone();
        let result = scan_tree_cancellable(
            &root,
            "library",
            "cancel-me",
            move |_| signal.store(true, Ordering::Relaxed),
            || cancelled.load(Ordering::Relaxed),
        );
        assert_eq!(result.unwrap_err(), "SCAN_CANCELLED");
    }

    #[test]
    fn metadata_merge_can_stop_before_reading_more_manifests() {
        let (_dir, root, state) = tag_test_library();
        fs::write(root.join("model.stl"), b"asset").unwrap();
        let result = scan_tree(&root, "library", "complete", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &result);
        let mut assets = result.assets.clone();
        let mut issues = Vec::new();
        let stopped =
            merge_manifest_metadata_cancellable(&root, &mut assets, &mut issues, &|| true);
        assert_eq!(stopped.unwrap_err(), "SCAN_CANCELLED");
        assert!(issues.is_empty());
        assert_eq!(
            state.inner.lock().unwrap().scan_snapshots["library"]
                .assets
                .len(),
            result.assets.len()
        );
    }

    #[test]
    fn reports_progress_every_128_assets_and_at_completion() {
        let dir = tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        for index in 0..130 {
            fs::File::create(root.join(format!("asset-{index:03}.bin"))).unwrap();
        }
        let mut progress = Vec::new();
        let result =
            scan_tree(&root, "library", "batch-scan", |event| progress.push(event)).unwrap();
        assert_eq!(result.assets.len(), 131);
        assert_eq!(
            progress
                .iter()
                .map(|event| event.visited)
                .collect::<Vec<_>>(),
            vec![128, 130]
        );
        assert!(progress
            .iter()
            .all(|event| event.library_id == "library" && event.scan_id == "batch-scan"));
    }

    #[test]
    fn persist_failure_rolls_back_and_keeps_existing_destination() {
        let dir = tempdir().unwrap();
        let settings = dir.path().join("settings.json");
        let state = BackendState::load(settings.clone()).unwrap();
        fs::create_dir(&settings).unwrap();
        fs::write(settings.join("keep"), b"preserve").unwrap();
        let result = state.mutate(|inner| {
            inner.active_library_id = Some("not-persisted".into());
            Ok(())
        });
        assert!(result.is_err());
        assert_eq!(state.snapshot().unwrap().active_library_id, None);
        let error = result.unwrap_err();
        assert_eq!(error.message, "Could not save library settings");
        assert_eq!(error.path.as_deref(), Some(settings.to_str().unwrap()));
        assert!(error.details.is_some());
        assert_eq!(fs::read(settings.join("keep")).unwrap(), b"preserve");
    }

    #[cfg(unix)]
    #[test]
    fn settings_symlink_is_rejected_without_touching_target() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("real-settings.json");
        fs::write(&target, b"target-bytes").unwrap();
        let link = dir.path().join("settings.json");
        symlink(&target, &link).unwrap();
        let state = BackendState::load(link).unwrap();
        assert!(state
            .snapshot()
            .unwrap_err()
            .message
            .contains("Could not read library settings"));
        assert_eq!(fs::read(target).unwrap(), b"target-bytes");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_root_when_approved_parent_becomes_symlink() {
        let dir = tempdir().unwrap();
        let parent = dir.path().join("parent");
        let root = parent.join("library");
        fs::create_dir_all(&root).unwrap();
        let approved = fs::canonicalize(&root).unwrap();
        let moved_parent = dir.path().join("moved-parent");
        fs::rename(&parent, &moved_parent).unwrap();
        symlink(&moved_parent, &parent).unwrap();
        assert!(scan_tree(&approved, "library", "scan", |_| {}).is_err());
    }

    #[test]
    fn malformed_settings_reject_mutation_without_changing_original_bytes() {
        let dir = tempdir().unwrap();
        let settings = dir.path().join("settings.json");
        fs::write(&settings, b"{not-json").unwrap();
        let state = BackendState::load(settings.clone()).unwrap();
        let error = state.mutate(|_| Ok(())).unwrap_err();
        assert_eq!(error.path.as_deref(), settings.to_str());
        assert_eq!(fs::read(settings).unwrap(), b"{not-json");
    }

    #[test]
    fn copied_fixture_scan_edit_and_reload_preserve_assets_and_metadata() {
        let temporary = tempdir().unwrap();
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/sample-library");
        let root = temporary.path().join("library");
        copy_tree(&source, &root);
        let root = fs::canonicalize(root).unwrap();
        let state = BackendState::load(temporary.path().join("settings.json")).unwrap();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "library".into(),
                    name: "fixture".into(),
                    root_path: root.to_str().unwrap().into(),
                    asset_count: 0,
                    last_scan_at: None,
                });
                Ok(())
            })
            .unwrap();
        let model = root.join("Figures/Flexi Dragon.3mf");
        let bytes_before = fs::read(&model).unwrap();
        let first = scan_tree(&root, "library", "one", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &first);
        assert_eq!(first.assets.len(), 9);
        let asset = first
            .assets
            .iter()
            .find(|asset| asset.relative_path == "Figures/Flexi Dragon.3mf")
            .unwrap();
        assert_eq!(
            asset.metadata_id.as_deref(),
            Some("76bfd01c-2055-43b1-996a-c3f9f4ab8f7e")
        );
        let sibling = first
            .assets
            .iter()
            .find(|asset| asset.relative_path == "Figures/Robot.stl")
            .unwrap()
            .clone();
        assert_eq!(sibling.metadata_state, "none");
        let sibling_revision = sibling.metadata_revision.clone();
        assert!(asset.tags.contains(&"category:animal".to_string()));
        let updated = edit_scanned(&state, asset, &[" NewTag "], &[]).unwrap();
        assert_eq!(updated.metadata_id, asset.metadata_id);
        assert_eq!(updated.notes, asset.notes);
        assert!(edit_scanned(&state, asset, &["stale"], &[]).is_err());
        edit_scanned(&state, &sibling, &[" sibling "], &[]).unwrap();
        assert_eq!(
            sibling_revision,
            manifest::metadata_revision(None, "Robot.stl", "file", "Figures", "none")
        );
        assert_eq!(fs::read(&model).unwrap(), bytes_before);
        let reloaded =
            scan_tree(&fs::canonicalize(&root).unwrap(), "library", "two", |_| {}).unwrap();
        let edited = reloaded
            .assets
            .iter()
            .find(|asset| asset.relative_path == "Figures/Flexi Dragon.3mf")
            .unwrap();
        assert!(edited.tags.contains(&"newtag".to_string()));
        assert_eq!(
            edited.metadata_id.as_deref(),
            Some("76bfd01c-2055-43b1-996a-c3f9f4ab8f7e")
        );
        let missing = reloaded
            .assets
            .iter()
            .find(|asset| asset.relative_path == "Animals/Missing Fox.stl")
            .unwrap();
        assert_eq!(missing.status, "missing");
        assert!(reloaded
            .issues
            .iter()
            .any(|issue| issue.message == "Metadata reference is missing"));
    }

    #[test]
    fn scan_blocks_duplicate_ids_and_folder_ownership_conflict() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("Folder")).unwrap();
        fs::write(root.join("a.stl"), b"a").unwrap();
        let id = "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e";
        let root_manifest = format!(
            r#"{{"schemaVersion":1,"updatedAt":"2026-10-05T00:00:00Z","items":{{"a.stl":{{"id":"{id}","tags":["a"]}},"Folder":{{"id":"bb4e208d-7415-4ba7-9d7d-92192611f6f8","tags":["parent"]}}}}}}"#
        );
        fs::write(root.join(manifest::MANIFEST_NAME), root_manifest).unwrap();
        let folder_manifest = format!(
            r#"{{"schemaVersion":1,"updatedAt":"2026-10-05T00:00:00Z","items":{{".":{{"id":"{id}","tags":["child"]}}}}}}"#
        );
        fs::write(
            root.join("Folder").join(manifest::MANIFEST_NAME),
            folder_manifest,
        )
        .unwrap();
        let result = scan_tree(&fs::canonicalize(root).unwrap(), "id", "scan", |_| {}).unwrap();
        let file = result
            .assets
            .iter()
            .find(|asset| asset.relative_path == "a.stl")
            .unwrap();
        let folder = result
            .assets
            .iter()
            .find(|asset| asset.relative_path == "Folder")
            .unwrap();
        assert_eq!(file.metadata_state, "blocked");
        assert_eq!(folder.metadata_state, "blocked");
        assert!(result
            .issues
            .iter()
            .any(|issue| issue.message == "Duplicate metadata UUID"));
        assert!(result
            .issues
            .iter()
            .any(|issue| issue.message == "Conflicting folder metadata ownership"));
    }

    fn manifest_entry_from(directory: &Path, key: &str) -> manifest::Entry {
        match manifest::read(directory) {
            manifest::ReadManifest::Valid { manifest, .. } => manifest.items[key].clone(),
            other => panic!("expected valid manifest, got {other:?}"),
        }
    }

    fn copy_tree(from: &Path, to: &Path) {
        fs::create_dir_all(to).unwrap();
        for item in fs::read_dir(from).unwrap() {
            let item = item.unwrap();
            let destination = to.join(item.file_name());
            if item.file_type().unwrap().is_dir() {
                copy_tree(&item.path(), &destination);
            } else {
                fs::copy(item.path(), destination).unwrap();
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_and_reports_non_unicode_entries() {
        let dir = tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let link = root.join("link");
        symlink("/", &link).unwrap();
        let name = OsString::from_vec(vec![b'x', 0xff]);
        let can_create_non_unicode = fs::File::create(root.join(name)).is_ok();
        assert!(validate_root(&link).is_err());
        let result = scan_tree(&root, "id", "scan", |_| {}).unwrap();
        if can_create_non_unicode {
            assert!(result
                .issues
                .iter()
                .any(|i| i.message.contains("non-Unicode")));
        }
        assert!(result.issues.iter().any(|i| i.message.contains("symlink")));
        assert!(!result.assets.iter().any(|a| a.relative_path == "link"));
        assert!(path_string(Path::new("../sibling")).is_none());
    }

    // ---- Usage consent persistence (usage analytics T7) ----

    use crate::usage::UsageConsent;

    const STORED_ID: &str = "3f2b8c1e-5d4a-4b6f-9e2d-1a7c0b9e8f61";

    fn usage_settings_file(dir: &Path, usage_fields: &str) -> PathBuf {
        let settings = dir.join("settings.json");
        let library_root = dir.join("library");
        fs::create_dir_all(&library_root).unwrap();
        let body = format!(
            r#"{{"version":{SETTINGS_VERSION},"libraries":[{{"id":"lib","name":"Library","rootPath":{root},"assetCount":0,"lastScanAt":null}}],"activeLibraryId":"lib","future":8{usage_fields}}}"#,
            root = serde_json::to_string(library_root.to_str().unwrap()).unwrap(),
        );
        fs::write(&settings, body).unwrap();
        settings
    }

    fn loaded_usage(usage_fields: &str) -> (tempfile::TempDir, PathBuf, BackendState) {
        let dir = tempdir().unwrap();
        let settings = usage_settings_file(dir.path(), usage_fields);
        let state = BackendState::load(settings.clone()).unwrap();
        (dir, settings, state)
    }

    fn saved_json(settings: &Path) -> serde_json::Value {
        serde_json::from_slice(&fs::read(settings).unwrap()).unwrap()
    }

    fn saved(write: ConsentWrite) -> ConsentSaved {
        match write {
            ConsentWrite::Saved(saved) => saved,
            ConsentWrite::Busy => panic!("expected a saved write, got busy"),
            ConsentWrite::Failed => panic!("expected a saved write, got failed"),
        }
    }

    #[test]
    fn usage_legacy_settings_load_as_undecided() {
        let (_dir, _settings, state) = loaded_usage("");
        assert_eq!(state.usage_settings(), (UsageConsent::Undecided, None));
        let library_state = state.current_state().unwrap();
        assert_eq!(library_state.libraries.len(), 1);
        assert_eq!(library_state.usage.consent, UsageConsent::Undecided);
        assert!(library_state.usage.saved);
    }

    #[test]
    fn usage_granted_without_a_valid_id_loads_as_undecided() {
        for fields in [
            r#","usageConsent":"granted""#,
            r#","usageConsent":"granted","usageClientId":"not-a-uuid""#,
            r#","usageConsent":"granted","usageClientId":"3F2B8C1E-5D4A-4B6F-9E2D-1A7C0B9E8F61""#,
            r#","usageConsent":"granted","usageClientId":{"x":1}"#,
            r#","usageConsent":"granted","usageClientId":["a"]"#,
            r#","usageConsent":"granted","usageClientId":123"#,
        ] {
            let (_dir, _settings, state) = loaded_usage(fields);
            assert_eq!(
                state.usage_settings(),
                (UsageConsent::Undecided, None),
                "{fields}"
            );
            assert_eq!(
                state.current_state().unwrap().libraries.len(),
                1,
                "{fields}"
            );
        }
    }

    #[test]
    fn usage_granted_with_a_valid_id_loads_as_granted() {
        let (_dir, _settings, state) = loaded_usage(&format!(
            r#","usageConsent":"granted","usageClientId":"{STORED_ID}""#
        ));
        assert_eq!(
            state.usage_settings(),
            (UsageConsent::Granted, Some(STORED_ID.to_string()))
        );
    }

    #[test]
    fn usage_unrecognized_or_wrongly_typed_values_never_make_settings_unreadable() {
        for fields in [
            r#","usageConsent":"paused""#,
            r#","usageConsent":null"#,
            r#","usageConsent":5"#,
            r#","usageConsent":true"#,
            r#","usageConsent":{"a":1}"#,
            r#","usageConsent":["granted"]"#,
            r#","usageConsent":{"choice":"granted","at":"2030-01-01"},"usageClientId":{"x":1}"#,
        ] {
            let (_dir, settings, state) = loaded_usage(fields);
            assert_eq!(
                state.usage_settings(),
                (UsageConsent::Undecided, None),
                "{fields}"
            );
            assert_eq!(
                state.current_state().unwrap().libraries.len(),
                1,
                "{fields}"
            );
            saved(set_usage_consent_domain(&state, UsageConsent::Declined));
            let json = saved_json(&settings);
            assert_eq!(json["future"], 8, "{fields}");
            assert_eq!(json["usageConsent"], "declined", "{fields}");
        }
    }

    #[test]
    fn usage_declined_with_a_non_string_id_stays_declined() {
        let (_dir, _settings, state) =
            loaded_usage(r#","usageConsent":"declined","usageClientId":123"#);
        assert_eq!(state.usage_settings(), (UsageConsent::Declined, None));
        let (_dir, settings, state) = loaded_usage(&format!(
            r#","usageConsent":"declined","usageClientId":"{STORED_ID}""#
        ));
        assert_eq!(state.usage_settings(), (UsageConsent::Declined, None));
        saved(set_usage_consent_domain(&state, UsageConsent::Granted));
        saved(set_usage_consent_domain(&state, UsageConsent::Declined));
        assert!(saved_json(&settings).get("usageClientId").is_none());
    }

    #[test]
    fn usage_writes_keep_unknown_fields_and_store_a_new_id_each_time_sharing_starts() {
        let (_dir, settings, state) = loaded_usage(r#","usageConsent":"declined""#);
        let first = saved(set_usage_consent_domain(&state, UsageConsent::Granted));
        assert!(first.changed);
        let first_id = first.new_client_id.clone().unwrap();
        assert!(Uuid::parse_str(&first_id).is_ok());
        let json = saved_json(&settings);
        assert_eq!(json["usageConsent"], "granted");
        assert_eq!(json["usageClientId"], first_id.as_str());
        assert_eq!(json["future"], 8);

        let declined = saved(set_usage_consent_domain(&state, UsageConsent::Declined));
        assert!(declined.changed);
        assert_eq!(declined.new_client_id, None);
        let json = saved_json(&settings);
        assert_eq!(json["usageConsent"], "declined");
        assert!(json.get("usageClientId").is_none());

        let second = saved(set_usage_consent_domain(&state, UsageConsent::Granted));
        let second_id = second.new_client_id.unwrap();
        assert_ne!(second_id, first_id);
        let json = saved_json(&settings);
        assert_eq!(json["usageConsent"], "granted");
        assert_eq!(json["usageClientId"], second_id.as_str());

        let reloaded = BackendState::load(settings).unwrap();
        assert_eq!(
            reloaded.usage_settings(),
            (UsageConsent::Granted, Some(second_id))
        );
    }

    #[test]
    fn usage_same_choice_twice_is_unchanged_and_writes_nothing() {
        let (_dir, settings, state) = loaded_usage("");
        assert!(saved(set_usage_consent_domain(&state, UsageConsent::Declined)).changed);
        fs::remove_file(&settings).unwrap();
        fs::create_dir(&settings).unwrap();
        let again = saved(set_usage_consent_domain(&state, UsageConsent::Declined));
        assert!(!again.changed);
        assert_eq!(again.state.usage.consent, UsageConsent::Declined);
        assert!(again.state.usage.saved);
        assert!(settings.is_dir(), "an unchanged choice must not write");
    }

    #[test]
    fn usage_undecided_cannot_be_requested() {
        let (_dir, settings, state) = loaded_usage(r#","usageConsent":"declined""#);
        let before = fs::read(&settings).unwrap();
        assert!(matches!(
            set_usage_consent_domain(&state, UsageConsent::Undecided),
            ConsentWrite::Failed
        ));
        assert_eq!(fs::read(&settings).unwrap(), before);
        assert_eq!(state.usage_settings(), (UsageConsent::Declined, None));
    }

    #[test]
    fn usage_failed_write_restores_the_previous_choice_and_id() {
        let (_dir, settings, state) = loaded_usage(&format!(
            r#","usageConsent":"granted","usageClientId":"{STORED_ID}""#
        ));
        fs::remove_file(&settings).unwrap();
        fs::create_dir(&settings).unwrap();
        assert!(matches!(
            set_usage_consent_domain(&state, UsageConsent::Declined),
            ConsentWrite::Failed
        ));
        assert_eq!(
            state.usage_settings(),
            (UsageConsent::Granted, Some(STORED_ID.to_string()))
        );

        let (_dir, settings, state) = loaded_usage(r#","usageConsent":"declined""#);
        fs::remove_file(&settings).unwrap();
        fs::create_dir(&settings).unwrap();
        assert!(matches!(
            set_usage_consent_domain(&state, UsageConsent::Granted),
            ConsentWrite::Failed
        ));
        assert_eq!(state.usage_settings(), (UsageConsent::Declined, None));
    }

    #[test]
    fn usage_try_update_returns_busy_at_once_while_the_lock_is_held() {
        let (_dir, settings, state) = loaded_usage(r#","usageConsent":"declined""#);
        let before = fs::read(&settings).unwrap();
        let hold = state.hold_lock_for_test();
        let (done, result) = std::sync::mpsc::channel();
        let worker = state.clone();
        std::thread::spawn(move || {
            let _ = done.send(matches!(
                set_usage_consent_domain(&worker, UsageConsent::Granted),
                ConsentWrite::Busy
            ));
        });
        let busy = result
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("try_update must not wait for the lock");
        assert!(busy);
        drop(hold);
        assert_eq!(state.usage_settings(), (UsageConsent::Declined, None));
        assert_eq!(fs::read(&settings).unwrap(), before);
    }

    #[test]
    fn usage_summary_reports_the_effective_choice_while_stopped() {
        let (_dir, _settings, state) = loaded_usage(&format!(
            r#","usageConsent":"granted","usageClientId":"{STORED_ID}""#
        ));
        let summary = state.current_state().unwrap().usage;
        assert_eq!(
            (summary.consent, summary.saved),
            (UsageConsent::Granted, true)
        );
        state
            .usage_stop_flag()
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let summary = state.current_state().unwrap().usage;
        assert_eq!(
            (summary.consent, summary.saved),
            (UsageConsent::Declined, false)
        );

        let (_dir, _settings, state) = loaded_usage(r#","usageConsent":"declined""#);
        state
            .usage_stop_flag()
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let summary = state.current_state().unwrap().usage;
        assert_eq!(
            (summary.consent, summary.saved),
            (UsageConsent::Declined, true)
        );
    }

    #[test]
    fn usage_granted_over_a_stopped_opt_in_writes_a_new_id() {
        let (_dir, _settings, state) = loaded_usage(&format!(
            r#","usageConsent":"granted","usageClientId":"{STORED_ID}""#
        ));
        assert!(!saved(set_usage_consent_domain(&state, UsageConsent::Granted)).changed);
        state
            .usage_stop_flag()
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let write = saved(set_usage_consent_domain(&state, UsageConsent::Granted));
        assert!(write.changed);
        let new_id = write.new_client_id.unwrap();
        assert_ne!(new_id, STORED_ID);
        assert_eq!(
            state.usage_settings(),
            (UsageConsent::Granted, Some(new_id))
        );
    }

    #[test]
    fn usage_unsaved_opt_out_blocks_update_install_natively() {
        // K1: the frontend gate can miss a stop whose invoke was rejected; native must refuse too.
        let (_dir, _settings, state) = loaded_usage(&format!(
            r#","usageConsent":"granted","usageClientId":"{STORED_ID}""#
        ));
        assert!(state.with_update_install_lock(|| Ok(())).is_ok());
        state
            .usage_stop_flag()
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let blocked = state.with_update_install_lock(|| Ok(()));
        assert!(blocked.unwrap_err().contains("Save \"off\""));
        saved(set_usage_consent_domain(&state, UsageConsent::Declined));
        assert!(state.with_update_install_lock(|| Ok(())).is_ok());
    }

    #[test]
    fn usage_library_state_never_contains_the_client_id() {
        let (_dir, _settings, state) = loaded_usage(&format!(
            r#","usageConsent":"granted","usageClientId":"{STORED_ID}""#
        ));
        let json = serde_json::to_string(&state.current_state().unwrap()).unwrap();
        assert!(!json.contains(STORED_ID));
        assert!(!json.to_ascii_lowercase().contains("clientid"));
        assert!(json.contains(r#""usage":{"available":"#));
    }

    fn token_asset(relative: &str) -> Asset {
        Asset {
            id: format!("path:{relative}"),
            name: relative.into(),
            relative_path: relative.into(),
            kind: "file".into(),
            extension: Some("stl".into()),
            modified_at: Some("2026-11-28T09:00:00.000Z".into()),
            size_bytes: Some(10),
            tags: vec!["favorite".into()],
            status: "ready".into(),
            notes: None,
            metadata_id: Some("76bfd01c-2055-43b1-996a-c3f9f4ab8f7e".into()),
            metadata_state: "valid".into(),
            metadata_revision: "revision".into(),
        }
    }

    fn token_issue(path: &str, message: &str) -> ScanIssue {
        ScanIssue {
            message: message.into(),
            path: path.into(),
            details: "details".into(),
        }
    }

    /// S3 scan-cost benchmark. Release profile only, so thresholds compare:
    /// `cargo test --release --manifest-path src-tauri/Cargo.toml
    /// refresh_library_scan_cost_benchmark -- --ignored --nocapture`.
    /// `TAM_BENCH_ROOT` (default: a temp dir) and `TAM_BENCH_SIZES` (default
    /// `1000,10000,50000`). Each size gets a fresh `tam-bench-<uuid>` subfolder,
    /// 100 files per folder, which is always deleted afterwards.
    #[test]
    #[ignore = "S3 benchmark; run with --release --ignored --nocapture"]
    fn refresh_library_scan_cost_benchmark() {
        struct RemoveOnDrop(PathBuf);
        impl Drop for RemoveOnDrop {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let temporary = tempdir().unwrap();
        let base = std::env::var_os("TAM_BENCH_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| temporary.path().to_path_buf());
        let sizes: Vec<usize> = std::env::var("TAM_BENCH_SIZES")
            .unwrap_or_else(|_| "1000,10000,50000".into())
            .split(',')
            .map(|size| {
                size.trim()
                    .parse()
                    .expect("TAM_BENCH_SIZES lists file counts")
            })
            .collect();
        for size in sizes {
            let run = base.join(format!("tam-bench-{}", Uuid::new_v4()));
            fs::create_dir(&run).unwrap();
            let root = fs::canonicalize(&run).unwrap();
            let _cleanup = RemoveOnDrop(root.clone());
            for index in 0..size {
                let folder = root.join(format!("folder-{:04}", index / 100));
                if index % 100 == 0 {
                    fs::create_dir(&folder).unwrap();
                }
                fs::write(folder.join(format!("asset-{index:06}.stl")), b"bench").unwrap();
            }
            let start = std::time::Instant::now();
            let result = scan_tree(&root, "bench", "bench", |_| {}).unwrap();
            let scan = start.elapsed();
            let start = std::time::Instant::now();
            let token = catalog_token(&result.assets, &result.issues);
            let token_alone = start.elapsed();
            assert_eq!(token, result.catalog_token);
            assert_eq!(result.assets.len(), 1 + size + size.div_ceil(100));
            eprintln!(
                "bench files={size} rows={} scan_tree_with_token={scan:?} token_alone={token_alone:?} root={}",
                result.assets.len(),
                root.display()
            );

            // The same library with 10 of every 100 files tagged, as a scan command handles it.
            for (index, folder) in (0..size.div_ceil(100))
                .map(|index| (index, root.join(format!("folder-{index:04}"))))
            {
                let items: serde_json::Map<_, _> = (index * 100..(index * 100 + 10).min(size))
                    .map(|index| {
                        let entry = serde_json::json!({"id": Uuid::new_v4(), "tags": ["bench"]});
                        (format!("asset-{index:06}.stl"), entry)
                    })
                    .collect();
                let sidecar = serde_json::json!({
                    "schemaVersion": 1, "updatedAt": "2026-12-01T00:00:00Z", "items": items,
                });
                fs::write(folder.join(manifest::MANIFEST_NAME), sidecar.to_string()).unwrap();
            }
            let app = tempdir().unwrap();
            let state = BackendState::load(app.path().join("settings.json")).unwrap();
            let root_text = root.to_str().unwrap();
            for round in 0..10 {
                let start = std::time::Instant::now();
                scan_tree(&root, "bench", "bench", |_| {}).unwrap();
                let plain = start.elapsed();
                let start = std::time::Instant::now();
                let sequence = state.sightings().next_sequence();
                let (result, seen) =
                    scan_tree_observed(&root, "bench", "bench", |_| {}, || false).unwrap();
                let scanned = start.elapsed();
                let due = record_scan(&state, root_text, sequence, &result, &seen, round);
                assert_eq!(due, None);
                eprintln!(
                    "bench tagged files={size} round={round} plain={plain:?} observed={scanned:?} with_cleanup={:?}",
                    start.elapsed()
                );
            }
        }
    }

    #[test]
    fn catalog_token_ignores_scan_id_and_scanned_at() {
        let (_dir, root, _state) = tag_test_library();
        fs::write(root.join("model.stl"), b"asset").unwrap();
        let first = scan_tree(&root, "library", "first", |_| {}).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let second = scan_tree(&root, "library", "second", |_| {}).unwrap();
        assert_ne!(first.scan_id, second.scan_id);
        assert_ne!(first.scanned_at, second.scanned_at);
        assert_eq!(first.catalog_token, second.catalog_token);
        let mut relabelled = first.clone();
        relabelled.scan_id = "other".into();
        relabelled.scanned_at = "2000-01-01T00:00:00.000Z".into();
        seal_token(&mut relabelled);
        assert_eq!(relabelled.catalog_token, first.catalog_token);
    }

    #[test]
    fn catalog_token_changes_for_tag_size_modified_at_or_issue_change() {
        let assets = vec![token_asset("a.stl"), token_asset("b.stl")];
        let issues = vec![token_issue("./gone.stl", "Metadata reference is missing")];
        let base = catalog_token(&assets, &issues);
        assert_eq!(catalog_token(&assets, &issues), base);
        let mut tagged = assets.clone();
        tagged[1].tags.push("printed".into());
        let mut resized = assets.clone();
        resized[0].size_bytes = Some(11);
        let mut touched = assets.clone();
        touched[1].modified_at = Some("2026-11-28T09:00:01.000Z".into());
        let mut reworded = issues.clone();
        reworded[0].details = "other details".into();
        for (label, token) in [
            ("tag", catalog_token(&tagged, &issues)),
            ("size", catalog_token(&resized, &issues)),
            ("modified_at", catalog_token(&touched, &issues)),
            ("issue details", catalog_token(&assets, &reworded)),
            ("issue removed", catalog_token(&assets, &[])),
        ] {
            assert_ne!(token, base, "{label} change kept the token");
        }
    }

    #[test]
    fn catalog_token_is_the_same_for_permuted_issues() {
        let assets = vec![token_asset("a.stl")];
        let issues = vec![
            token_issue("./b.stl", "Metadata reference is missing"),
            token_issue("./a.stl", "Metadata reference is missing"),
            token_issue("./a.stl", "Duplicate metadata entry"),
        ];
        let base = catalog_token(&assets, &issues);
        let mut reversed = issues.clone();
        reversed.reverse();
        let mut rotated = issues.clone();
        rotated.rotate_left(1);
        assert_eq!(catalog_token(&assets, &reversed), base);
        assert_eq!(catalog_token(&assets, &rotated), base);
    }

    #[test]
    fn catalog_token_every_scan_tree_result_has_64_hex_token() {
        let fixture = fs::canonicalize(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/sample-library"),
        )
        .unwrap();
        let empty_dir = tempdir().unwrap();
        let empty = fs::canonicalize(empty_dir.path()).unwrap();
        let results = [
            scan_tree(&fixture, "fixture", "scan", |_| {}).unwrap(),
            scan_tree(&empty, "empty", "scan", |_| {}).unwrap(),
            scan_tree_cancellable(&fixture, "fixture", "cancellable", |_| {}, || false).unwrap(),
        ];
        for result in &results {
            assert_eq!(result.catalog_token.len(), 64);
            assert!(result
                .catalog_token
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')));
            assert_eq!(
                result.catalog_token,
                catalog_token(&result.assets, &result.issues)
            );
        }
        assert!(!results[0].issues.is_empty());
        assert_ne!(results[0].catalog_token, results[1].catalog_token);
        let json = serde_json::to_value(&results[0]).unwrap();
        assert_eq!(json["catalogToken"], results[0].catalog_token.as_str());
    }
}

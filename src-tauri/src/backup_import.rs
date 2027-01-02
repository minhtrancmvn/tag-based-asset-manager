//! Loads an exported metadata backup back into a library.
//!
//! Reading, matching and combining touch no library file. `preview_backup_import` keeps the matched entries in
//! [`ImportState`] and `apply_backup_import` writes them by an opaque ID. Rules: `docs/design/backup-import.md`.
use super::backup_looks::BackupLooks;
use super::backup_settings::{BackupSettings, SettingsDone, SettingsPreview, WrittenSettings};
use super::*;
use crate::shown_path::shown_path;
use serde_json::value::RawValue;
use std::io::Read;

/// Largest backup read. An export writes every sidecar byte as a number on its own line, so the file is many times
/// the size of the metadata. That part is skipped while reading and takes no memory.
pub(super) const MAX_BACKUP_BYTES: u64 = 1024 * 1024 * 1024;

const FILE: &str = "file";
const FOLDER: &str = "folder";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBackup {
    backup_version: u64,
    exported_at: String,
    library: RawLibrary,
    assets: Vec<RawAsset>,
    manifests: Vec<RawManifest>,
    /// Missing in backups of older versions.
    #[serde(default)]
    saved_searches: serde_json::Value,
    #[serde(default)]
    pinned_categories: serde_json::Value,
    #[serde(default)]
    tag_colors: serde_json::Value,
    #[serde(default)]
    favorite_folders: serde_json::Value,
    #[serde(default)]
    single_groups: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLibrary {
    id: String,
    name: String,
    root_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAsset {
    relative_path: String,
    kind: String,
    status: String,
}

#[derive(Deserialize)]
struct RawManifest {
    path: String,
    state: String,
    metadata: Option<Box<RawValue>>,
    error: Option<String>,
}

/// Reads only the version, to tell a newer backup from a file that isn't one.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawVersion {
    backup_version: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct BackupEntry {
    /// The item's path when the backup was made, `.` for the library root.
    pub path: String,
    /// `file` or `folder`. `None` when the item was already missing at that time.
    pub kind: Option<String>,
    pub entry: manifest::Entry,
}

#[derive(Debug)]
pub(super) struct BackupFile {
    pub library_id: String,
    pub library_name: String,
    pub root_path: String,
    pub exported_at: String,
    pub entries: Vec<BackupEntry>,
    /// Folders whose metadata could not be read, with the reason.
    pub unreadable: Vec<(String, String)>,
    /// Unknown fields of the sidecars themselves, by folder.
    pub extras: BTreeMap<String, ExtraFields>,
    pub settings: BackupSettings,
    pub looks: BackupLooks,
}

/// Unknown fields beside `items` in a sidecar.
type ExtraFields = BTreeMap<String, serde_json::Value>;

/// Stops with an error once `is_cancelled`, or once more than `left` bytes were read.
struct BoundedReader<'a, R> {
    source: R,
    left: u64,
    is_cancelled: &'a dyn Fn() -> bool,
}

impl<R: Read> Read for BoundedReader<'_, R> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if (self.is_cancelled)() {
            return Err(std::io::Error::other("cancelled"));
        }
        let count = self.source.read(buffer)?;
        self.left = self
            .left
            .checked_sub(count as u64)
            .ok_or_else(|| std::io::Error::other("The file grew while it was read"))?;
        Ok(count)
    }
}

fn parse_backup<T: serde::de::DeserializeOwned>(
    file: &fs::File,
    limit: u64,
    is_cancelled: &dyn Fn() -> bool,
) -> Result<T, serde_json::Error> {
    serde_json::from_reader(std::io::BufReader::with_capacity(
        1 << 20,
        BoundedReader {
            source: file,
            left: limit,
            is_cancelled,
        },
    ))
}

/// The folder a backed-up sidecar belongs to, `.` for the root. The path is only ever compared with scanned rows.
fn manifest_folder(path: &str) -> Option<String> {
    let folder = match path.strip_suffix(manifest::MANIFEST_NAME)? {
        "" => return Some(".".into()),
        folder => folder.strip_suffix('/')?,
    };
    folder
        .split('/')
        .all(|part| !matches!(part, "" | "." | ".."))
        .then(|| folder.to_string())
}

/// The item an entry describes.
fn item_path(folder: &str, key: &str) -> String {
    match (folder, key) {
        (folder, ".") => folder.into(),
        (".", key) => key.into(),
        (folder, key) => format!("{folder}/{key}"),
    }
}

pub(super) fn read_backup(
    path: &Path,
    limit: u64,
    is_cancelled: &dyn Fn() -> bool,
) -> CommandResult<BackupFile> {
    use std::io::Seek;
    let fail = |message: String| AppError::at_path(message, path);
    let unreadable = |error: std::io::Error| fail(format!("Could not read the backup: {error}"));
    let metadata = fs::symlink_metadata(path).map_err(unreadable)?;
    if reject_reparse_or_symlink(&metadata).is_err() || !metadata.is_file() {
        return Err(fail("The backup is not a regular file".into()));
    }
    if metadata.len() > limit {
        return Err(fail("The backup is larger than 1 GiB".into()));
    }
    let mut file = fs::File::open(path).map_err(unreadable)?;
    let raw: RawBackup = match parse_backup(&file, limit, is_cancelled) {
        Ok(raw) => raw,
        Err(error) if error.is_io() => {
            return Err(fail(format!("Could not read the backup: {error}")))
        }
        Err(error) => {
            // A newer format may not fit these types, so its version is looked up alone.
            file.rewind().map_err(unreadable)?;
            if let Ok(version) = parse_backup::<RawVersion>(&file, limit, is_cancelled) {
                check_version(version.backup_version).map_err(fail)?;
            }
            let mut refused = fail(if error.is_eof() && metadata.len() > 0 {
                "The backup is incomplete: the file ends too early".into()
            } else {
                "This file is not a metadata backup from this app".into()
            });
            refused.details = Some(error.to_string());
            return Err(refused);
        }
    };
    check_version(raw.backup_version).map_err(fail)?;
    let kinds: HashMap<String, String> = raw
        .assets
        .into_iter()
        .filter(|asset| asset.status != "missing" && matches!(asset.kind.as_str(), FILE | FOLDER))
        .map(|asset| (asset.relative_path, asset.kind))
        .collect();
    let mut folders = HashSet::new();
    let mut entries = Vec::new();
    let mut unreadable = Vec::new();
    let mut extras = BTreeMap::new();
    for source in raw.manifests {
        let folder = manifest_folder(&source.path)
            .filter(|folder| folders.insert(folder.clone()))
            .ok_or_else(|| {
                let mut refused = fail("The backup is damaged".into());
                refused.details = Some(format!("Invalid or repeated folder {:?}", source.path));
                refused
            })?;
        let parsed = match (source.state.as_str(), source.metadata) {
            ("valid", Some(metadata)) => manifest::Manifest::parse(metadata.get().as_bytes()),
            _ => Err(source
                .error
                .unwrap_or_else(|| "No metadata in the backup".into())),
        };
        match parsed {
            Ok(parsed) => {
                entries.extend(parsed.items.into_iter().map(|(key, entry)| {
                    let path = item_path(&folder, &key);
                    let kind = if key == "." {
                        Some(FOLDER.into())
                    } else {
                        kinds.get(&path).cloned()
                    };
                    BackupEntry { path, kind, entry }
                }));
                if !parsed.extra.is_empty() {
                    extras.insert(folder, parsed.extra);
                }
            }
            Err(error) => unreadable.push((folder, error)),
        }
    }
    Ok(BackupFile {
        library_id: raw.library.id,
        library_name: raw.library.name,
        root_path: raw.library.root_path,
        exported_at: raw.exported_at,
        entries,
        unreadable,
        extras,
        settings: BackupSettings::read(raw.saved_searches, raw.pinned_categories),
        looks: BackupLooks::read(raw.tag_colors, raw.favorite_folders, raw.single_groups),
    })
}

fn check_version(version: u64) -> Result<(), String> {
    match version {
        version if version == u64::from(milestone5::BACKUP_VERSION) => Ok(()),
        version if version > u64::from(milestone5::BACKUP_VERSION) => {
            Err("This backup was made by a newer version of the app. Update the app first.".into())
        }
        version => Err(format!("Unknown backup version {version}")),
    }
}

/// Why an entry of the backup is not imported.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub(super) enum SkipReason {
    /// Neither its UUID nor its path is in the library.
    NotFound,
    /// The library has its UUID, but that item is missing.
    Missing,
    DuplicateInLibrary,
    DuplicateInBackup,
    /// A file where the backup had a folder, or the other way round.
    KindChanged,
    /// It was not found, but a folder on its path could not be listed completely.
    FolderNotRead,
    /// The library's metadata for the item can't be read or is in conflict.
    Blocked,
    /// Another entry of the backup fits the same item better or equally well.
    SameTarget,
    UnreadableInBackup,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedEntry {
    pub path: String,
    pub(super) reason: SkipReason,
    pub details: Option<String>,
    /// Where the library has it now, if it does. Decides whether it belongs to a restore of chosen items.
    #[serde(skip)]
    places: Vec<String>,
}

/// An item of the library that an entry may go to.
struct LibraryItem {
    kind: String,
    blocked: bool,
}

/// The library as one scan saw it. Built without disk access.
pub(super) struct LibraryView<'a> {
    items: HashMap<&'a str, LibraryItem>,
    /// Item paths by UUID, from every readable sidecar.
    by_id: HashMap<Uuid, Vec<String>>,
    sidecars: HashMap<&'a str, &'a manifest::Manifest>,
    /// Folders whose list of files is incomplete.
    unlisted: HashSet<&'a str>,
    /// Folders whose sidecar could not be read.
    unread: HashSet<&'a str>,
}

/// Folder that holds a path, `.` for the root's children.
fn parent_of(path: &str) -> (&str, &str) {
    path.rsplit_once('/').unwrap_or((".", path))
}

impl<'a> LibraryView<'a> {
    pub(super) fn new(scan: &'a ScanResult, observed: &'a ScanObservations) -> Self {
        let mut sidecars = HashMap::new();
        let mut unread = HashSet::new();
        let mut unlisted = HashSet::new();
        for (folder, observation) in &observed.folders {
            if !observation.listed {
                unlisted.insert(folder.as_str());
            }
            match &observation.sidecar {
                SidecarObservation::Valid(manifest) => {
                    sidecars.insert(folder.as_str(), manifest);
                }
                SidecarObservation::Absent => {}
                SidecarObservation::Blocked | SidecarObservation::NotRead => {
                    unread.insert(folder.as_str());
                }
            }
        }
        let items = scan
            .assets
            .iter()
            .filter(|asset| asset.status != "missing")
            .map(|asset| {
                let path = asset.relative_path.as_str();
                let own = asset.kind == FOLDER && unread.contains(path);
                let held = path != "." && unread.contains(parent_of(path).0);
                let item = LibraryItem {
                    kind: asset.kind.clone(),
                    blocked: asset.metadata_state == "blocked" || own || held,
                };
                (path, item)
            })
            .collect();
        let mut by_id: HashMap<Uuid, Vec<String>> = HashMap::new();
        for (folder, manifest) in &sidecars {
            for (key, entry) in &manifest.items {
                if let Ok(id) = Uuid::parse_str(&entry.id) {
                    by_id.entry(id).or_default().push(item_path(folder, key));
                }
            }
        }
        Self {
            items,
            by_id,
            sidecars,
            unlisted,
            unread,
        }
    }

    /// The closest folder above a path that could not be listed completely.
    fn unlisted_above(&self, path: &str) -> Option<&str> {
        let mut path = path;
        while path != "." {
            path = parent_of(path).0;
            if let Some(folder) = self.unlisted.get(path) {
                return Some(folder);
            }
        }
        None
    }

    /// Folders that may hold items or IDs this view doesn't know.
    fn unread_folders(&self) -> Vec<String> {
        let folders: std::collections::BTreeSet<&str> =
            self.unlisted.union(&self.unread).copied().collect();
        folders.into_iter().map(str::to_string).collect()
    }

    fn entry(&self, folder: &str, key: &str) -> Option<&manifest::Entry> {
        self.sidecars.get(folder)?.items.get(key)
    }

    /// The sidecar folder and key an edit of this item would use, as in `prepare_tag_target`: a folder uses its own
    /// `.` unless only its parent has an entry for it.
    fn owner(&self, path: &str, kind: &str) -> (String, String) {
        let (parent, name) = parent_of(path);
        let held_by_parent = kind != FOLDER
            || (path != "."
                && self.entry(path, ".").is_none()
                && self.entry(parent, name).is_some());
        if held_by_parent && path != "." {
            (parent.into(), name.into())
        } else {
            (path.into(), ".".into())
        }
    }
}

/// One item that gets an entry of the backup.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Target {
    pub path: String,
    pub kind: String,
    /// Relative folder and key of the entry in the library.
    pub folder: String,
    pub key: String,
    pub current: Option<manifest::Entry>,
    pub backup: manifest::Entry,
}

/// Finds the item for every entry: by UUID first, wherever the item is now, then by exact path.
pub(super) fn match_entries(
    backup: &BackupFile,
    library: &LibraryView,
) -> (Vec<Target>, Vec<SkippedEntry>) {
    let mut uses: HashMap<Uuid, usize> = HashMap::new();
    let id_of = |entry: &manifest::Entry| Uuid::parse_str(&entry.id).unwrap_or_default();
    for item in &backup.entries {
        *uses.entry(id_of(&item.entry)).or_default() += 1;
    }
    // Entries by the item they fit. The flag says "by UUID".
    let mut wanted: BTreeMap<String, Vec<(&BackupEntry, bool)>> = BTreeMap::new();
    let mut skipped: Vec<_> = backup
        .unreadable
        .iter()
        .map(|(folder, error)| SkippedEntry {
            path: folder.clone(),
            reason: SkipReason::UnreadableInBackup,
            details: Some(error.clone()),
            places: Vec::new(),
        })
        .collect();
    let skip = |skipped: &mut Vec<SkippedEntry>, item: &BackupEntry, reason| {
        let places = library.by_id.get(&id_of(&item.entry));
        skipped.push(SkippedEntry {
            path: item.path.clone(),
            reason,
            details: None,
            places: places.cloned().unwrap_or_default(),
        })
    };
    for item in &backup.entries {
        let id = id_of(&item.entry);
        let (path, by_id, absent) = match library.by_id.get(&id).map(Vec::as_slice) {
            _ if uses[&id] > 1 => {
                skip(&mut skipped, item, SkipReason::DuplicateInBackup);
                continue;
            }
            Some([path]) => (path, true, SkipReason::Missing),
            Some(_) => {
                skip(&mut skipped, item, SkipReason::DuplicateInLibrary);
                continue;
            }
            None => (&item.path, false, SkipReason::NotFound),
        };
        match library.items.get(path.as_str()) {
            None => match library.unlisted_above(path) {
                Some(folder) => skipped.push(SkippedEntry {
                    path: item.path.clone(),
                    reason: SkipReason::FolderNotRead,
                    details: Some(folder.into()),
                    places: vec![path.clone()],
                }),
                None => skip(&mut skipped, item, absent),
            },
            Some(found) if item.kind.as_ref().is_some_and(|kind| *kind != found.kind) => {
                skip(&mut skipped, item, SkipReason::KindChanged)
            }
            Some(found) if found.blocked => skip(&mut skipped, item, SkipReason::Blocked),
            Some(_) => wanted.entry(path.clone()).or_default().push((item, by_id)),
        }
    }
    let mut targets = Vec::new();
    for (path, entries) in wanted {
        let by_id = entries.iter().filter(|(_, by_id)| *by_id).count();
        let chosen = match (by_id, entries.len()) {
            (1, _) => entries.iter().position(|(_, by_id)| *by_id),
            (0, 1) => Some(0),
            _ => None,
        };
        for (index, (item, _)) in entries.iter().enumerate() {
            if Some(index) != chosen {
                skip(&mut skipped, item, SkipReason::SameTarget);
                continue;
            }
            let kind = library.items[path.as_str()].kind.clone();
            let (folder, key) = library.owner(&path, &kind);
            targets.push(Target {
                current: library.entry(&folder, &key).cloned(),
                path: path.clone(),
                kind,
                folder,
                key,
                backup: item.entry.clone(),
            });
        }
    }
    skipped.sort_by(|a, b| (a.reason, &a.path).cmp(&(b.reason, &b.path)));
    (targets, skipped)
}

/// The items a restore is limited to, by their paths in the library now. A folder stands for everything in it.
/// Rules: `docs/design/restore-selected.md`.
struct Chosen<'a> {
    paths: HashSet<&'a str>,
    /// Chosen paths that the backup has something for.
    found: HashSet<&'a str>,
}

impl<'a> Chosen<'a> {
    /// `None` when a row is no longer in the library.
    fn new(ids: &[String], scan: &'a ScanResult) -> Option<Self> {
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let rows = scan.assets.iter();
        let paths: HashSet<&str> = rows
            .filter(|asset| wanted.contains(asset.id.as_str()))
            .map(|asset| asset.relative_path.as_str())
            .collect();
        (paths.len() == wanted.len()).then_some(Self {
            paths,
            found: HashSet::new(),
        })
    }

    /// Whether the path is a chosen item or lies in a chosen folder. Notes every chosen path it belongs to.
    fn holds(&mut self, path: &str) -> bool {
        let mut path = path;
        let mut held = false;
        while path != "." {
            if let Some(chosen) = self.paths.get(path) {
                self.found.insert(chosen);
                held = true;
            }
            path = parent_of(path).0;
        }
        held
    }

    fn holds_skipped(&mut self, entry: &SkippedEntry) -> bool {
        if entry.reason == SkipReason::UnreadableInBackup {
            // The unreadable file also describes what lies directly in its folder.
            let inside: Vec<&str> = self.paths.iter().copied().collect();
            let mut held = self.holds(&entry.path);
            for path in inside {
                if parent_of(path).0 == entry.path {
                    self.found.insert(path);
                    held = true;
                }
            }
            return held;
        }
        if entry.places.is_empty() {
            return self.holds(&entry.path);
        }
        // Every place is asked, because `holds` also notes which chosen items were found.
        let mut held = false;
        for place in &entry.places {
            held |= self.holds(place);
        }
        held
    }

    fn not_found(&self) -> Vec<String> {
        let missing = self.paths.difference(&self.found);
        let mut missing: Vec<String> = missing.map(|path| path.to_string()).collect();
        missing.sort();
        missing
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ImportMode {
    /// Current tags and notes stay; the backup only adds.
    Keep,
    Replace,
}

/// The entry an item gets, or `None` when nothing would change.
pub(super) fn combine(
    current: Option<&manifest::Entry>,
    backup: &manifest::Entry,
    mode: ImportMode,
) -> Option<manifest::Entry> {
    let backup_tags = backup.tags.iter().cloned();
    let Some(current) = current else {
        return Some(manifest::Entry {
            tags: manifest::normalize_tags(backup_tags),
            ..backup.clone()
        });
    };
    let mut next = current.clone();
    match mode {
        ImportMode::Keep => {
            next.tags = manifest::normalize_tags(current.tags.iter().cloned().chain(backup_tags));
            if next.notes.as_deref().unwrap_or_default().is_empty() {
                next.notes = backup.notes.clone().or(next.notes);
            }
            for (field, value) in &backup.extra {
                next.extra
                    .entry(field.clone())
                    .or_insert_with(|| value.clone());
            }
        }
        ImportMode::Replace => {
            next.tags = manifest::normalize_tags(backup_tags);
            next.notes = backup.notes.clone();
            next.extra.extend(backup.extra.clone());
        }
    }
    // Tags that differ only in how they were typed are no change.
    let same = next.tags == manifest::normalize_tags(current.tags.iter().cloned())
        && next.notes == current.notes
        && next.extra == current.extra;
    (!same).then_some(next)
}

/// What the user sees of an entry.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EntryValues {
    pub tags: Vec<String>,
    pub notes: Option<String>,
}

impl EntryValues {
    fn of(entry: &manifest::Entry) -> Self {
        Self {
            tags: manifest::normalize_tags(entry.tags.iter().cloned()),
            notes: entry.notes.clone(),
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NewItem {
    pub path: String,
    pub kind: String,
    pub after: EntryValues,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChangedItem {
    pub path: String,
    pub kind: String,
    pub before: EntryValues,
    pub after: EntryValues,
}

/// What one mode would do.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModePreview {
    /// The only thing `apply_backup_import` accepts. It decides the mode.
    pub preview_id: String,
    pub changed: Vec<ChangedItem>,
    pub up_to_date: usize,
    pub sidecar_count: usize,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub library_id: String,
    pub scan_id: String,
    pub backup_name: String,
    pub backup_root: String,
    pub exported_at: String,
    /// The backup is of another library: neither its ID nor its folder is this one's.
    pub other_library: bool,
    /// Items without an entry. They get the backup's in either mode.
    pub new_items: Vec<NewItem>,
    pub keep: ModePreview,
    pub replace: ModePreview,
    pub skipped: Vec<SkippedEntry>,
    /// Folders of the library that could not be read completely, so an item that moved there is not recognized.
    pub unread_folders: Vec<String>,
    pub settings: SettingsPreview,
    /// As in the backup. The page compares and saves them, after everything else.
    pub looks: BackupLooks,
    /// Chosen items that the backup has nothing for, neither for them nor for anything in them. Empty for an import of
    /// the whole library.
    pub not_in_backup: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum ImportPreviewOutcome {
    Ready {
        preview: Box<ImportPreview>,
    },
    Cancelled,
    /// The library or its metadata changed while the preview was made.
    Discarded,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportedItem {
    pub path: String,
    pub kind: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub library_id: String,
    pub written: Vec<ImportedItem>,
    /// Items of the sidecar that could not be written.
    pub failed: Vec<ImportedItem>,
    pub unattempted: Vec<ImportedItem>,
    pub failing_sidecar: Option<String>,
    pub error: Option<AppError>,
    /// For `undo_backup_import`. `None` when nothing was written.
    pub undo_id: Option<String>,
    /// Saved searches and pinned categories. They come last, so `left` is also set when a sidecar failed.
    pub settings: SettingsDone,
    /// The settings after the import, if it changed them.
    pub library_state: Option<LibraryState>,
}

/// One entry an import wrote, with everything needed to take it back.
#[derive(Clone)]
struct WrittenEntry {
    item: ImportedItem,
    folder: String,
    key: String,
    before: Option<manifest::Entry>,
    /// As it reads from the disk.
    after: manifest::Entry,
}

/// The latest import that wrote something. Only in memory. Rules: `docs/design/undo-import.md`.
#[derive(Clone)]
struct LastImport {
    id: String,
    library_id: String,
    root: PathBuf,
    entries: Vec<WrittenEntry>,
    settings: Option<WrittenSettings>,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LeftAloneReason {
    /// The entry is no longer what the import wrote.
    Changed,
    /// The entry or its sidecar is not there any more.
    Gone,
    /// The sidecar can't be read.
    Unreadable,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LeftAlone {
    pub path: String,
    pub reason: LeftAloneReason,
}

/// What undoing an import did. Shape pinned by `fixtures/undo-import-result.json`.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UndoImportResult {
    pub library_id: String,
    /// Items that have the entry from before the import again, or none if they had none.
    pub undone: Vec<ImportedItem>,
    pub left_alone: Vec<LeftAlone>,
    /// Items the run did not get to because a write failed. Another undo with the same ID continues with them.
    pub not_undone: Vec<ImportedItem>,
    pub error: Option<AppError>,
    /// Saved searches and pinned categories taken back, after all entries.
    pub settings: SettingsDone,
    /// Names of saved searches that were changed since the import and stay as they are.
    pub kept_searches: Vec<String>,
    /// The settings after the undo, if it got to them.
    pub library_state: Option<LibraryState>,
}

struct PendingImport {
    keep_id: String,
    replace_id: String,
    library_id: String,
    root: PathBuf,
    /// `RenameState::current_generation` when the preview began. Any edit, scan with changes or library change moves it.
    generation: u64,
    targets: Vec<Target>,
    /// SHA-256 of each sidecar that either mode writes, by folder. `None` when there is none yet.
    sources: BTreeMap<String, Option<[u8; 32]>>,
    /// Unknown fields for the sidecars that the import creates.
    extras: BTreeMap<String, ExtraFields>,
    settings: SettingsPreview,
}

/// The one preview waiting to be applied, and the latest import that can be undone. Neither lock is ever held together
/// with the backend lock.
#[derive(Clone, Default)]
pub struct ImportState {
    pending: Arc<Mutex<Option<PendingImport>>>,
    last: Arc<Mutex<Option<LastImport>>>,
}

impl ImportState {
    fn set(&self, pending: Option<PendingImport>) {
        *self.pending.lock().unwrap_or_else(PoisonError::into_inner) = pending;
    }

    fn last(&self) -> MutexGuard<'_, Option<LastImport>> {
        self.last.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Removes the preview with this ID, so it is used once. Another ID leaves it alone.
    fn take(&self, library_id: &str, preview_id: &str) -> Option<(PendingImport, ImportMode)> {
        let mut slot = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        let pending = slot
            .as_ref()
            .filter(|pending| pending.library_id == library_id)?;
        let mode = match preview_id {
            id if id == pending.keep_id => ImportMode::Keep,
            id if id == pending.replace_id => ImportMode::Replace,
            _ => return None,
        };
        slot.take().map(|pending| (pending, mode))
    }
}

pub(super) fn lock(state: &BackendState) -> CommandResult<MutexGuard<'_, Inner>> {
    state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))
}

/// Makes the preview stoppable by `cancel_scan`. Dropping it takes the backend lock.
pub(super) struct Registration<'a> {
    state: &'a BackendState,
    key: (String, String),
    flag: Arc<AtomicBool>,
}

impl<'a> Registration<'a> {
    /// `run_id` is the page's name for this run.
    pub(super) fn new(
        state: &'a BackendState,
        library_id: &str,
        run_id: &str,
    ) -> CommandResult<Self> {
        let flag = Arc::new(AtomicBool::new(false));
        let key = (library_id.to_string(), run_id.to_string());
        lock(state)?
            .scan_cancellations
            .insert(key.clone(), flag.clone());
        Ok(Self { state, key, flag })
    }

    pub(super) fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::Relaxed)
    }
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        let mut inner = self
            .state
            .inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if inner
            .scan_cancellations
            .get(&self.key)
            .is_some_and(|current| Arc::ptr_eq(current, &self.flag))
        {
            inner.scan_cancellations.remove(&self.key);
        }
    }
}

fn library_root(inner: &Inner, library_id: &str) -> CommandResult<String> {
    if let Some(issue) = &inner.startup_issue {
        return Err(issue.clone());
    }
    inner
        .libraries
        .iter()
        .find(|library| library.id == library_id)
        .map(|library| library.root_path.clone())
        .ok_or_else(|| AppError::from("Unknown library ID"))
}

fn folder_path(root: &Path, folder: &str) -> PathBuf {
    if folder == "." {
        root.to_path_buf()
    } else {
        root.join(folder)
    }
}

/// Lets the user pick a backup, then shows what importing it would change. Writes nothing and changes no other state:
/// no lock is held while the picker is open, the file is read or the library is scanned. With `chosen` row IDs only
/// those items and what lies in them are restored, and no settings.
pub(super) fn preview_backup_import_domain(
    state: &BackendState,
    imports: &ImportState,
    library_id: &str,
    scan_id: &str,
    chosen: Option<&[String]>,
    picker: impl FnOnce() -> CommandResult<Option<PathBuf>>,
    on_progress: impl FnMut(ScanProgress),
) -> CommandResult<Option<ImportPreviewOutcome>> {
    library_root(&*lock(state)?, library_id)?;
    if chosen.is_some_and(|ids| ids.is_empty() || ids.iter().any(|id| id == "path:.")) {
        return Err("Choose the files or folders to restore first".into());
    }
    imports.set(None);
    let Some(selected) = picker()? else {
        return Ok(None);
    };
    let flag = Arc::new(AtomicBool::new(false));
    let key = (library_id.to_string(), scan_id.to_string());
    let (root_text, generation) = {
        let mut inner = lock(state)?;
        let root = library_root(&inner, library_id)?;
        inner.scan_cancellations.insert(key.clone(), flag.clone());
        (root, inner.rename.current_generation())
    };
    let registration = Registration { state, key, flag };
    let is_cancelled = || registration.is_cancelled();
    let cancelled = Ok(Some(ImportPreviewOutcome::Cancelled));
    let discarded = Ok(Some(ImportPreviewOutcome::Discarded));

    let mut backup = match read_backup(&selected, MAX_BACKUP_BYTES, &is_cancelled) {
        _ if is_cancelled() => return cancelled,
        backup => backup?,
    };
    let root = approved_root(&root_text)?;
    let (scan, observed) =
        match scan_tree_observed(&root, library_id, scan_id, on_progress, is_cancelled) {
            Ok(found) => found,
            Err(error) if error == "SCAN_CANCELLED" => return cancelled,
            Err(error) => return Err(AppError::scan(&root, error)),
        };
    let library = LibraryView::new(&scan, &observed);
    // Matched as a whole first, or an entry could go to a chosen item only because its own item wasn't looked at.
    let (mut targets, mut skipped) = match_entries(&backup, &library);
    let mut not_in_backup = Vec::new();
    if let Some(ids) = chosen {
        let Some(mut chosen) = Chosen::new(ids, &scan) else {
            return discarded;
        };
        targets.retain(|target| chosen.holds(&target.path));
        skipped.retain(|entry| chosen.holds_skipped(entry));
        not_in_backup = chosen.not_found();
        backup.settings = BackupSettings::default();
        backup.looks = BackupLooks::default();
        // These belong to a whole metadata file, not to an item.
        backup.extras.clear();
    }

    let mut new_items = Vec::new();
    let mut keep = ModePreview::empty();
    let mut replace = ModePreview::empty();
    let mut sources = BTreeMap::new();
    for target in &targets {
        if is_cancelled() {
            return cancelled;
        }
        let mut writes = target.current.is_none();
        match &target.current {
            None => new_items.push(NewItem {
                path: target.path.clone(),
                kind: target.kind.clone(),
                after: EntryValues::of(&target.backup),
            }),
            Some(current) => {
                writes |= keep.add(target, current, ImportMode::Keep);
                writes |= replace.add(target, current, ImportMode::Replace);
            }
        }
        if !writes || sources.contains_key(&target.folder) {
            continue;
        }
        let source = match (
            manifest::read(&folder_path(&root, &target.folder)),
            library.sidecars.get(target.folder.as_str()),
        ) {
            (manifest::ReadManifest::Missing, None) => None,
            (manifest::ReadManifest::Valid { manifest, bytes }, Some(seen))
                if manifest == **seen =>
            {
                Some(Sha256::digest(&bytes).into())
            }
            // It changed since the scan read it.
            _ => return discarded,
        };
        sources.insert(target.folder.clone(), source);
    }
    let new_folders: HashSet<&str> = targets
        .iter()
        .filter(|target| target.current.is_none())
        .map(|target| target.folder.as_str())
        .collect();
    for mode in [&mut keep, &mut replace] {
        mode.count_sidecars(&targets, new_folders.clone());
    }

    let settings = {
        let inner = lock(state)?;
        if is_cancelled() {
            return cancelled;
        }
        if library_root(&inner, library_id).ok().as_ref() != Some(&root_text)
            || inner.rename.current_generation() != generation
        {
            return discarded;
        }
        // Any later change of the settings moves the generation, so this still holds when the import is applied.
        SettingsPreview::compare(backup.settings, &inner, library_id)
    };
    let mut extras = backup.extras;
    extras.retain(|folder, _| sources.get(folder) == Some(&None));
    let preview = ImportPreview {
        library_id: library_id.into(),
        scan_id: scan_id.into(),
        other_library: backup.library_id != library_id && backup.root_path != root_text,
        backup_name: backup.library_name,
        backup_root: shown_path(&backup.root_path).into_owned(),
        exported_at: backup.exported_at,
        new_items,
        keep,
        replace,
        skipped,
        unread_folders: library.unread_folders(),
        settings,
        looks: backup.looks,
        not_in_backup,
    };
    imports.set(Some(PendingImport {
        keep_id: preview.keep.preview_id.clone(),
        replace_id: preview.replace.preview_id.clone(),
        library_id: library_id.into(),
        root,
        generation,
        targets,
        sources,
        extras,
        settings: preview.settings.clone(),
    }));
    Ok(Some(ImportPreviewOutcome::Ready {
        preview: Box::new(preview),
    }))
}

impl ModePreview {
    fn empty() -> Self {
        Self {
            preview_id: Uuid::new_v4().to_string(),
            changed: Vec::new(),
            up_to_date: 0,
            sidecar_count: 0,
        }
    }

    /// Counts one item that has an entry. True if this mode changes it.
    fn add(&mut self, target: &Target, current: &manifest::Entry, mode: ImportMode) -> bool {
        let Some(next) = combine(Some(current), &target.backup, mode) else {
            self.up_to_date += 1;
            return false;
        };
        self.changed.push(ChangedItem {
            path: target.path.clone(),
            kind: target.kind.clone(),
            before: EntryValues::of(current),
            after: EntryValues::of(&next),
        });
        true
    }

    fn count_sidecars<'a>(&mut self, targets: &'a [Target], mut folders: HashSet<&'a str>) {
        let changed: HashSet<&str> = self.changed.iter().map(|item| item.path.as_str()).collect();
        folders.extend(
            targets
                .iter()
                .filter(|target| changed.contains(target.path.as_str()))
                .map(|target| target.folder.as_str()),
        );
        self.sidecar_count = folders.len();
    }
}

fn stale(what: impl Into<String>) -> AppError {
    let mut error =
        AppError::from("The library changed since the preview. Preview the backup again.");
    error.details = Some(what.into());
    error
}

/// One sidecar, ready to write.
struct PreparedSidecar {
    folder: PathBuf,
    original: Option<Vec<u8>>,
    bytes: Vec<u8>,
    entries: Vec<WrittenEntry>,
}

impl PreparedSidecar {
    fn items(self) -> impl Iterator<Item = ImportedItem> {
        self.entries.into_iter().map(|entry| entry.item)
    }
}

/// Checks everything the preview was based on and builds each changed sidecar in memory. Writes nothing.
fn prepare_import(
    pending: &PendingImport,
    mode: ImportMode,
) -> CommandResult<Vec<PreparedSidecar>> {
    let root = &pending.root;
    let mut by_folder: BTreeMap<&str, Vec<(&Target, manifest::Entry)>> = BTreeMap::new();
    for target in &pending.targets {
        if let Some(next) = combine(target.current.as_ref(), &target.backup, mode) {
            by_folder
                .entry(&target.folder)
                .or_default()
                .push((target, next));
        }
    }
    let mut check = TargetCheck {
        root,
        sidecars: HashMap::new(),
        names: HashMap::new(),
    };
    let mut prepared = Vec::with_capacity(by_folder.len());
    for (folder, changes) in by_folder {
        let directory = folder_path(root, folder);
        validate_inside_root(root, &directory).map_err(stale)?;
        let (mut metadata, original) = match manifest::read(&directory) {
            manifest::ReadManifest::Missing => {
                let mut created = manifest::Manifest::empty();
                created.extra = pending.extras.get(folder).cloned().unwrap_or_default();
                (created, None)
            }
            manifest::ReadManifest::Valid { manifest, bytes } => (manifest, Some(bytes)),
            manifest::ReadManifest::Blocked { error, .. } => return Err(stale(error)),
        };
        let digest = original.as_ref().map(|bytes| Sha256::digest(bytes).into());
        if pending.sources.get(folder) != Some(&digest) {
            return Err(stale(format!("Metadata changed in {folder}")));
        }
        let mut written = Vec::with_capacity(changes.len());
        for (target, next) in changes {
            check.target(target)?;
            let before = metadata.items.insert(target.key.clone(), next);
            written.push((target, before));
        }
        metadata.updated_at = manifest::now();
        let bytes = metadata.serialize().map_err(stale)?;
        // An undo compares with what it reads from the disk, and a number can change a little on the way there.
        let mut stored = manifest::Manifest::parse(&bytes).map_err(stale)?.items;
        let entries = written
            .into_iter()
            .filter_map(|(target, before)| {
                Some(WrittenEntry {
                    item: ImportedItem {
                        path: target.path.clone(),
                        kind: target.kind.clone(),
                    },
                    folder: folder.to_string(),
                    key: target.key.clone(),
                    before,
                    after: stored.remove(&target.key)?,
                })
            })
            .collect();
        prepared.push(PreparedSidecar {
            folder: directory,
            original,
            bytes,
            entries,
        });
    }
    Ok(prepared)
}

/// Reads each folder and sidecar once, however many targets share it. Nothing is written meanwhile.
struct TargetCheck<'a> {
    root: &'a Path,
    sidecars: HashMap<&'a str, manifest::ReadManifest>,
    /// The names in a folder as the disk spells them.
    names: HashMap<&'a str, HashSet<String>>,
}

impl<'a> TargetCheck<'a> {
    /// The item is still there with the same name and kind, and its entry still belongs in the same sidecar.
    fn target(&mut self, target: &'a Target) -> CommandResult<()> {
        if target.path == "." {
            return Ok(());
        }
        let root = self.root;
        let (parent, name) = parent_of(&target.path);
        // Where case doesn't matter, the old name still opens a file that was renamed from "a" to "A".
        let named = self
            .names
            .entry(parent)
            .or_insert_with(|| {
                let folder = folder_path(root, parent);
                let stored = |entry: fs::DirEntry| {
                    let listed = entry.file_name().into_string().ok()?;
                    Some(stored_name(&folder, &listed))
                };
                fs::read_dir(&folder)
                    .map(|entries| entries.flatten().filter_map(stored).collect())
                    .unwrap_or_default()
            })
            .contains(name);
        let present = named
            && fs::symlink_metadata(root.join(&target.path)).is_ok_and(|metadata| {
                reject_reparse_or_symlink(&metadata).is_ok()
                    && if target.kind == FOLDER {
                        metadata.is_dir()
                    } else {
                        metadata.is_file()
                    }
            });
        if !present {
            return Err(stale(format!("{} is not there any more", target.path)));
        }
        if target.kind == FOLDER {
            let (folder, key) = if target.key == "." {
                (parent, name)
            } else {
                (target.path.as_str(), ".")
            };
            // The other place that could describe this folder must still not do so.
            let other = self
                .sidecars
                .entry(folder)
                .or_insert_with(|| manifest::read(&folder_path(root, folder)));
            let free = match other {
                manifest::ReadManifest::Missing => true,
                manifest::ReadManifest::Valid { manifest, .. } => !manifest.items.contains_key(key),
                manifest::ReadManifest::Blocked { .. } => false,
            };
            if !free {
                return Err(stale(format!("Metadata changed for {}", target.path)));
            }
        }
        Ok(())
    }
}

/// Names what could not be saved; the settings are as before.
fn settings_error(message: &str, error: AppError) -> AppError {
    AppError {
        details: Some(error.details.unwrap_or(error.message)),
        path: error.path,
        ..AppError::from(message)
    }
}

/// Writes the previewed import: the sidecars, then the settings once. `Err` means nothing was written. After the first write the answer is always a result
/// that names every item. The sidecar lock and then the backend lock are held to the end, as in the tag rename.
pub(super) fn apply_backup_import_domain(
    state: &BackendState,
    imports: &ImportState,
    library_id: &str,
    preview_id: &str,
    mut writer: impl FnMut(&Path, Option<&[u8]>, &[u8]) -> Result<(), String>,
) -> CommandResult<ImportResult> {
    let (pending, mode) = imports
        .take(library_id, preview_id)
        .ok_or_else(|| stale("Unknown or used preview"))?;
    let _sidecar_writes = state.sidecar_write_guard();
    let mut inner = lock(state)?;
    if approved_edit_root(&inner, library_id)? != pending.root {
        return Err(stale("The library folder changed"));
    }
    if inner.rename.current_generation() != pending.generation {
        return Err(stale("Metadata or the library changed"));
    }
    let prepared = prepare_import(&pending, mode)?;
    let replace = mode == ImportMode::Replace;
    let changes_settings = pending.settings.changes(replace);
    let mut result = ImportResult {
        library_id: library_id.into(),
        written: Vec::new(),
        failed: Vec::new(),
        unattempted: Vec::new(),
        failing_sidecar: None,
        error: None,
        undo_id: None,
        settings: SettingsDone::default(),
        library_state: None,
    };
    if prepared.is_empty() && !changes_settings {
        return Ok(result);
    }
    inner.rename.note_mutation();
    let total = prepared.len();
    let mut entries = Vec::new();
    for (completed, sidecar) in prepared.into_iter().enumerate() {
        if result.error.is_some() {
            result.unattempted.extend(sidecar.items());
            continue;
        }
        let path = sidecar.folder.join(manifest::MANIFEST_NAME);
        let written = validate_inside_root(&pending.root, &sidecar.folder)
            .and_then(|()| writer(&path, sidecar.original.as_deref(), &sidecar.bytes));
        match written {
            Ok(()) => {
                let items = sidecar.entries.iter().map(|entry| entry.item.clone());
                result.written.extend(items);
                entries.extend(sidecar.entries);
            }
            Err(details) => {
                let mut error = AppError::at_path(
                    format!("Writing stopped: {completed} of {total} metadata files were written"),
                    &path,
                );
                error.details = Some(details);
                result.error = Some(error);
                result.failing_sidecar =
                    path.strip_prefix(&pending.root).ok().and_then(path_string);
                result.failed = sidecar.items().collect();
            }
        }
    }
    let mut settings = None;
    if changes_settings && result.error.is_none() {
        let saved = update_locked(inner, |inner| {
            let written = pending.settings.apply(inner, library_id, replace);
            Ok(SettingsChange::Changed((written, search_state(inner))))
        });
        match saved {
            Ok((written, state)) => {
                result.settings = written.done();
                result.library_state = Some(state);
                settings = Some(written);
            }
            Err(error) => {
                result.error = Some(settings_error(
                    "The saved searches and pinned categories of the backup could not be saved",
                    error,
                ))
            }
        }
    } else {
        drop(inner);
    }
    result.settings.left = changes_settings && settings.is_none();
    if !entries.is_empty() || settings.is_some() {
        let id = Uuid::new_v4().to_string();
        result.undo_id = Some(id.clone());
        *imports.last() = Some(LastImport {
            id,
            library_id: library_id.into(),
            root: pending.root,
            entries,
            settings,
        });
    }
    Ok(result)
}

/// One sidecar of an undo, ready to write.
struct UndoneSidecar {
    folder: PathBuf,
    original: Vec<u8>,
    bytes: Vec<u8>,
    entries: Vec<WrittenEntry>,
}

/// Sorts out what can go back and builds each changed sidecar in memory. Writes nothing.
fn prepare_undo(
    root: &Path,
    entries: Vec<WrittenEntry>,
    result: &mut UndoImportResult,
) -> CommandResult<Vec<UndoneSidecar>> {
    let mut by_folder: BTreeMap<String, Vec<WrittenEntry>> = BTreeMap::new();
    for entry in entries {
        by_folder
            .entry(entry.folder.clone())
            .or_default()
            .push(entry);
    }
    let mut prepared = Vec::with_capacity(by_folder.len());
    for (folder, entries) in by_folder {
        let directory = folder_path(root, &folder);
        let gone = fs::symlink_metadata(&directory)
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound);
        let found = if gone {
            Some(None)
        } else if validate_inside_root(root, &directory).is_err() {
            None
        } else {
            match manifest::read(&directory) {
                manifest::ReadManifest::Missing => Some(None),
                manifest::ReadManifest::Valid { manifest, bytes } => Some(Some((manifest, bytes))),
                manifest::ReadManifest::Blocked { .. } => None,
            }
        };
        let mut leave = |entry: WrittenEntry, reason| {
            result.left_alone.push(LeftAlone {
                path: entry.item.path,
                reason,
            });
        };
        let Some(sidecar) = found else {
            for entry in entries {
                leave(entry, LeftAloneReason::Unreadable);
            }
            continue;
        };
        let (mut metadata, original) = match sidecar {
            Some((metadata, bytes)) => (metadata, bytes),
            None => (manifest::Manifest::empty(), Vec::new()),
        };
        let mut changing = Vec::new();
        for entry in entries {
            let current = metadata.items.get(&entry.key);
            if current == entry.before.as_ref() {
                result.undone.push(entry.item);
            } else if current == Some(&entry.after) {
                changing.push(entry);
            } else {
                let reason = match current {
                    Some(_) => LeftAloneReason::Changed,
                    None => LeftAloneReason::Gone,
                };
                leave(entry, reason);
            }
        }
        if changing.is_empty() {
            continue;
        }
        for entry in &changing {
            match &entry.before {
                Some(before) => metadata.items.insert(entry.key.clone(), before.clone()),
                None => metadata.items.remove(&entry.key),
            };
        }
        metadata.updated_at = manifest::now();
        prepared.push(UndoneSidecar {
            folder: directory,
            original,
            bytes: metadata.serialize()?,
            entries: changing,
        });
    }
    Ok(prepared)
}

/// Gives every item the latest import wrote its old entry back. An entry that is no longer what the import wrote stays
/// and is listed. The settings go back last, in one write. `Err` means nothing was written. Locks as for the import.
pub(super) fn undo_backup_import_domain(
    state: &BackendState,
    imports: &ImportState,
    library_id: &str,
    undo_id: &str,
    mut writer: impl FnMut(&Path, Option<&[u8]>, &[u8]) -> Result<(), String>,
) -> CommandResult<UndoImportResult> {
    let _sidecar_writes = state.sidecar_write_guard();
    let over = || AppError::from("This can no longer be undone");
    let last = imports
        .last()
        .as_ref()
        .filter(|last| last.id == undo_id && last.library_id == library_id)
        .cloned()
        .ok_or_else(over)?;
    let root = approved_edit_root(&*lock(state)?, library_id)?;
    if root != last.root {
        return Err(over());
    }
    let mut result = UndoImportResult {
        library_id: library_id.into(),
        undone: Vec::new(),
        left_alone: Vec::new(),
        not_undone: Vec::new(),
        error: None,
        settings: SettingsDone::default(),
        kept_searches: Vec::new(),
        library_state: None,
    };
    let prepared = prepare_undo(&root, last.entries, &mut result)?;
    // Automatic cleanup must not bring back an entry that is removed here. This comes before the writes, so a problem
    // with it still means that nothing changed; if a write fails, the next scan only sees the entry anew.
    let removed: Vec<&str> = prepared
        .iter()
        .flat_map(|sidecar| &sidecar.entries)
        .filter(|entry| entry.before.is_none())
        .map(|entry| entry.after.id.as_str())
        .collect();
    if !removed.is_empty() {
        state
            .sightings()
            .forget_all(library_id, &root.to_string_lossy(), &removed)
            .map_err(|details| AppError {
                details: Some(details),
                ..AppError::from(
                    "What this computer remembers about the imported entries could not be deleted",
                )
            })?;
    }

    let mut left = Vec::new();
    if !prepared.is_empty() || last.settings.is_some() {
        let mut inner = lock(state)?;
        // The library can be removed while the sidecars are read.
        if approved_edit_root(&inner, library_id)? != root {
            return Err(over());
        }
        inner.rename.note_mutation();
        let total = prepared.len();
        for (completed, sidecar) in prepared.into_iter().enumerate() {
            if result.error.is_some() {
                left.extend(sidecar.entries);
                continue;
            }
            let path = sidecar.folder.join(manifest::MANIFEST_NAME);
            let written = validate_inside_root(&root, &sidecar.folder)
                .and_then(|()| writer(&path, Some(&sidecar.original), &sidecar.bytes));
            match written {
                Ok(()) => result
                    .undone
                    .extend(sidecar.entries.into_iter().map(|entry| entry.item)),
                Err(details) => {
                    let mut error = AppError::at_path(
                        format!(
                            "The undo stopped: {completed} of {total} metadata files were written"
                        ),
                        &path,
                    );
                    error.details = Some(details);
                    result.error = Some(error);
                    left = sidecar.entries;
                }
            }
        }
        if let Some(written) = &last.settings {
            result.settings.left = true;
            if result.error.is_none() {
                let saved = update_locked(inner, |inner| {
                    let kept = written.undo(inner, library_id);
                    Ok(SettingsChange::Changed((kept, search_state(inner))))
                });
                match saved {
                    Ok((kept, state)) => {
                        result.settings = written.done();
                        result.settings.searches -= kept.len();
                        result.kept_searches = kept;
                        result.library_state = Some(state);
                    }
                    Err(error) => {
                        result.error = Some(settings_error(
                            "The saved searches and pinned categories could not be changed back",
                            error,
                        ))
                    }
                }
            }
        }
    }
    result
        .not_undone
        .extend(left.iter().map(|entry| entry.item.clone()));
    let done = result.settings.searches + result.settings.categories + result.undone.len();
    let mut last = imports.last();
    if !left.is_empty() || result.settings.left {
        if let Some(last) = last.as_mut() {
            last.entries = left;
        }
    } else if done > 0 {
        *last = None;
    }
    Ok(result)
}

#[tauri::command]
pub async fn undo_backup_import(
    library_id: String,
    undo_id: String,
    state: State<'_, BackendState>,
    imports: State<'_, ImportState>,
) -> CommandResult<UndoImportResult> {
    let state = state.inner().clone();
    let imports = imports.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        undo_backup_import_domain(
            &state,
            &imports,
            &library_id,
            &undo_id,
            manifest::write_atomic,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Undo task failed: {error}")))?
}

#[tauri::command]
pub async fn preview_backup_import(
    app: tauri::AppHandle,
    library_id: String,
    scan_id: String,
    item_ids: Option<Vec<String>>,
    on_progress: Channel<ScanProgress>,
    state: State<'_, BackendState>,
    imports: State<'_, ImportState>,
) -> CommandResult<Option<ImportPreviewOutcome>> {
    let state = state.inner().clone();
    let imports = imports.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        preview_backup_import_domain(
            &state,
            &imports,
            &library_id,
            &scan_id,
            item_ids.as_deref(),
            || {
                app.dialog()
                    .file()
                    .add_filter("JSON metadata backup", &["json"])
                    .blocking_pick_file()
                    .map(|selected| {
                        selected.into_path().map_err(|error| {
                            AppError::from(format!("Invalid selected backup path: {error}"))
                        })
                    })
                    .transpose()
            },
            move |progress| {
                let _ = on_progress.send(progress);
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Import preview task failed: {error}")))?
}

#[tauri::command]
pub async fn apply_backup_import(
    library_id: String,
    preview_id: String,
    state: State<'_, BackendState>,
    imports: State<'_, ImportState>,
) -> CommandResult<ImportResult> {
    let state = state.inner().clone();
    let imports = imports.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        apply_backup_import_domain(
            &state,
            &imports,
            &library_id,
            &preview_id,
            manifest::write_atomic,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Import task failed: {error}")))?
}

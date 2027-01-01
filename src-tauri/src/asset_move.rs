//! Renames and moves files and folders inside a library, together with their tags. Rules: "Rename and move" in
//! `docs/metadata-format.md`.
//!
//! The file goes first and its metadata after it, so a stop in between leaves the old entry as a Missing row that the
//! automatic cleanup can follow. Nothing here ever replaces an existing file, folder or entry.
//!
//! Locks: the sidecar write lock is held throughout, the backend lock only for short looks, never while the lock of
//! the local records (`sightings`) is taken.

use super::asset_operations::invalidate_completed_snapshot_targets;
use super::{
    approved_edit_root, checked_folder, fresh_folder, reject_reparse_or_symlink,
    validate_inside_root, AppError, Asset, BackendState, CommandResult,
};
use crate::file_id::{device_and_id, ItemIds, RootVolume};
use crate::manifest::{self, Entry};
use crate::media_stream::is_video_extension;
use crate::reconcile::{item_path, parent};
use crate::reconcile_apply::{read_sidecar, Sidecar, Write};
use crate::sightings::{uuid_key, Record, WriteGuard};
use crate::subtitles::renamed_with_video;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::hash_map::Entry as Slot;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use tauri::State;
use unicode_normalization::UnicodeNormalization;

/// The longest name most file systems store.
const MAX_NAME_BYTES: usize = 255;

pub(super) const CHANGED: &str = "Asset changed since scan; rescan before renaming or moving";
const ABSENT: &str = "Asset was absent during scan; rescan before renaming or moving";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum NameProblem {
    Empty,
    Character,
    LeadingDot,
    TrailingDotOrSpace,
    Hidden,
    Reserved,
    TooLong,
}

impl NameProblem {
    pub(super) fn message(self) -> &'static str {
        match self {
            Self::Empty => "Enter a name",
            Self::Character => "A name can't contain / \\ : * ? \" < > | or control characters",
            Self::LeadingDot => "A name can't start with a dot",
            Self::TrailingDotOrSpace => "A name can't end with a dot or a space",
            Self::Hidden => "The app never shows items with this name",
            Self::Reserved => "Windows reserves this name",
            Self::TooLong => "This name is too long",
        }
    }
}

/// The same rules on every system, because a library can be used on macOS and Windows. Pinned to
/// `fixtures/asset-names.json`, like its copy in `src/assetName.ts`.
pub(crate) fn check_name(name: &str) -> Result<(), NameProblem> {
    if name.is_empty() {
        return Err(NameProblem::Empty);
    }
    if name
        .chars()
        .any(|character| character.is_control() || "/\\:*?\"<>|".contains(character))
    {
        return Err(NameProblem::Character);
    }
    if name.starts_with('.') {
        return Err(NameProblem::LeadingDot);
    }
    if name.ends_with(['.', ' ']) {
        return Err(NameProblem::TrailingDotOrSpace);
    }
    // The scan leaves these out, so the item would vanish from the app and its tags would show as Missing.
    if ["thumbs.db", "$recycle.bin"].contains(&name.to_lowercase().as_str()) {
        return Err(NameProblem::Hidden);
    }
    let stem = name.split('.').next().unwrap_or_default();
    if is_reserved(stem.trim_end_matches(' ')) {
        return Err(NameProblem::Reserved);
    }
    if name.len() > MAX_NAME_BYTES {
        return Err(NameProblem::TooLong);
    }
    Ok(())
}

fn is_reserved(stem: &str) -> bool {
    let stem = stem.to_uppercase();
    if ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&stem.as_str()) {
        return true;
    }
    ["COM", "LPT"].iter().any(|port| {
        stem.strip_prefix(port).is_some_and(|number| {
            let mut digits = number.chars();
            matches!(digits.next(), Some('1'..='9' | '¹' | '²' | '³')) && digits.next().is_none()
        })
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum RenameError {
    AlreadyExists,
    OtherVolume,
    /// Only Windows says so.
    #[cfg_attr(not(windows), allow(dead_code))]
    InUse(String),
    Other(String),
}

impl RenameError {
    pub(super) fn into_app_error(self, path: &Path) -> AppError {
        let (message, details) = match self {
            Self::AlreadyExists => ("This name is already used in the folder", None),
            Self::OtherVolume => ("Items can't be moved to another drive", None),
            Self::InUse(details) => (
                "The item is open in another program, or access to it is denied",
                Some(details),
            ),
            Self::Other(details) => ("The item could not be renamed or moved", Some(details)),
        };
        AppError {
            details,
            ..AppError::at_path(message, path)
        }
    }

    pub(crate) fn into_text(self) -> String {
        match self {
            Self::AlreadyExists => "This name is already used in the folder".into(),
            Self::OtherVolume => "The folder is on another drive".into(),
            Self::InUse(details) | Self::Other(details) => details,
        }
    }

    #[cfg(not(windows))]
    fn from_io(error: &io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::AlreadyExists => Self::AlreadyExists,
            io::ErrorKind::CrossesDevices => Self::OtherVolume,
            _ => Self::Other(error.to_string()),
        }
    }
}

/// Renames a file or folder. The system itself refuses an existing name, so none is replaced even if it appears at
/// the last moment.
#[cfg(target_os = "macos")]
pub(crate) fn rename_new(from: &Path, to: &Path) -> Result<(), RenameError> {
    use std::os::unix::ffi::OsStrExt;
    let text = |path: &Path| {
        std::ffi::CString::new(path.as_os_str().as_bytes())
            .map_err(|error| RenameError::Other(error.to_string()))
    };
    let (source, target) = (text(from)?, text(to)?);
    // SAFETY: both are valid strings that end in a zero byte and outlive the call.
    let answer = unsafe { libc::renamex_np(source.as_ptr(), target.as_ptr(), libc::RENAME_EXCL) };
    if answer == 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    // exFAT, FAT32 and some network drives can't refuse an existing name.
    if error.raw_os_error() == Some(libc::ENOTSUP) {
        return rename_over_placeholder(from, to, &|from, to| fs::rename(from, to));
    }
    Err(RenameError::from_io(&error))
}

#[cfg(windows)]
pub(crate) fn rename_new(from: &Path, to: &Path) -> Result<(), RenameError> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{
        ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS, ERROR_LOCK_VIOLATION,
        ERROR_NOT_SAME_DEVICE, ERROR_SHARING_VIOLATION,
    };
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
    let text =
        |path: &Path| -> Vec<u16> { path.as_os_str().encode_wide().chain(Some(0)).collect() };
    let (source, target) = (text(from), text(to));
    // Without the replace and copy flags: an existing name and another drive are refused.
    // SAFETY: both are valid strings that end in a zero and outlive the call.
    if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), MOVEFILE_WRITE_THROUGH) } != 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    Err(match error.raw_os_error().map(|code| code as u32) {
        Some(ERROR_ALREADY_EXISTS | ERROR_FILE_EXISTS) => RenameError::AlreadyExists,
        Some(ERROR_NOT_SAME_DEVICE) => RenameError::OtherVolume,
        Some(ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION | ERROR_ACCESS_DENIED) => {
            RenameError::InUse(error.to_string())
        }
        _ => RenameError::Other(error.to_string()),
    })
}

#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) fn rename_new(from: &Path, to: &Path) -> Result<(), RenameError> {
    rename_over_placeholder(from, to, &|from, to| fs::rename(from, to))
}

/// For drives that can't refuse an existing name: creates an empty item under the new name, which fails if the name
/// is taken, and renames over that. A folder that got something in it meanwhile is refused by the system.
#[cfg_attr(windows, allow(dead_code))]
#[cfg(any(not(windows), test))]
pub(crate) fn rename_over_placeholder(
    from: &Path,
    to: &Path,
    rename: &dyn Fn(&Path, &Path) -> io::Result<()>,
) -> Result<(), RenameError> {
    let other = |error: io::Error| RenameError::Other(error.to_string());
    let source = fs::symlink_metadata(from).map_err(other)?;
    if is_change_of_case(from, to)
        && fs::symlink_metadata(to).is_ok_and(|to| same_item(&source, &to))
    {
        return rename(from, to).map_err(other);
    }
    let created = if source.is_dir() {
        fs::create_dir(to)
    } else {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(to)
            .map(drop)
    };
    created.map_err(|error| match error.kind() {
        io::ErrorKind::AlreadyExists => RenameError::AlreadyExists,
        _ => other(error),
    })?;
    // A file that is no longer empty was written by another program in the meantime. The system checks a folder itself.
    let is_empty_file =
        || fs::symlink_metadata(to).is_ok_and(|item| item.is_file() && item.len() == 0);
    if !source.is_dir() && !is_empty_file() {
        return Err(RenameError::AlreadyExists);
    }
    rename(from, to).map_err(|error| {
        // Only what is still empty is this app's. A folder with something in it can't be removed this way.
        let removed = if source.is_dir() {
            fs::remove_dir(to)
        } else if is_empty_file() {
            fs::remove_file(to)
        } else {
            Ok(())
        };
        match (error.kind(), removed) {
            (io::ErrorKind::DirectoryNotEmpty, _) => RenameError::AlreadyExists,
            (io::ErrorKind::CrossesDevices, Ok(())) => RenameError::OtherVolume,
            (_, Ok(())) => other(error),
            (_, Err(_)) => RenameError::Other(format!(
                "{error}. An empty item is left at {}; you can delete it",
                to.display()
            )),
        }
    })
}

#[cfg(any(not(windows), test))]
#[cfg_attr(windows, allow(dead_code))]
fn is_change_of_case(from: &Path, to: &Path) -> bool {
    let name = |path: &Path| path.file_name().and_then(|name| name.to_str()).map(fold);
    from.parent() == to.parent() && name(from).is_some() && name(from) == name(to)
}

fn same_item(one: &fs::Metadata, two: &fs::Metadata) -> bool {
    let (one, two) = (device_and_id(one), device_and_id(two));
    one.1.is_some() && one == two
}

/// Names that differ only in case or Unicode form are the same on most drives, and look the same to the user.
pub(super) fn fold(name: &str) -> String {
    name.nfc()
        .collect::<String>()
        .to_lowercase()
        .nfc()
        .collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedItem {
    pub asset_id: String,
    pub from: String,
    pub to: String,
    /// The row ID it has from now on.
    pub new_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovePaths {
    pub from: String,
    pub to: String,
}

/// What a rename or move did. Shape pinned by `fixtures/asset-move-result.json`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveResult {
    /// At their new place, with their tags.
    pub moved: Vec<MovedItem>,
    /// Row IDs of items that are where they were.
    pub not_moved: Vec<String>,
    /// At their new place without their tags, because they could not be put back.
    pub left_elsewhere: Vec<MovePaths>,
    /// The tags are at the new place, but the old folder's sidecar still holds them too.
    pub old_entries_left: bool,
    pub error: Option<AppError>,
}

/// One item, where it goes and the entry that goes with it.
#[derive(Clone)]
pub(super) struct Planned {
    pub(super) asset: Asset,
    pub(super) from: PathBuf,
    /// Relative to the root.
    pub(super) folder: String,
    pub(super) to_folder: String,
    pub(super) to_name: String,
    /// The entry in the sidecar of the folder it is in. A folder's own `.` entry travels inside it.
    pub(super) entry: Option<Entry>,
}

impl Planned {
    pub(super) fn to_relative(&self) -> String {
        item_path(&self.to_folder, &self.to_name)
    }
}

/// Changes on disk, replaced in tests.
pub(crate) struct MoveTools<'t> {
    pub(crate) rename: &'t dyn Fn(&Path, &Path) -> Result<(), RenameError>,
    pub(crate) write: &'t Write<'t>,
}

/// What the caller wants: a row, the folder it goes to and its name there.
#[derive(Clone)]
pub(super) struct Request {
    pub(super) asset: Asset,
    pub(super) to_folder: String,
    pub(super) to_name: String,
}

/// The root of a library and its drive.
#[derive(Clone, Copy)]
pub(super) struct Place<'a> {
    pub(super) root: &'a Path,
    pub(super) volume: &'a RootVolume,
}

/// One item of `rename_assets`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Renaming {
    pub asset_id: String,
    /// A file keeps its extension, so this comes without it.
    pub new_name: String,
    /// The subtitle files of a video that get its new name in the same step.
    pub subtitle_ids: Vec<String>,
}

pub(crate) fn rename_assets_with(
    state: &BackendState,
    library_id: &str,
    renames: &[Renaming],
    tools: &MoveTools,
) -> CommandResult<MoveResult> {
    run(state, library_id, tools, |assets| {
        if renames.is_empty() {
            return Err(AppError::from("Select at least one item to rename"));
        }
        let mut requests = Vec::with_capacity(renames.len());
        for renaming in renames {
            // With several items the message has to say which name it is about.
            rename_requests(assets, renaming, renames.len() > 1, &mut requests)?;
        }
        Ok(requests)
    })
}

/// Adds the item and its subtitles to `requests`.
fn rename_requests(
    assets: &HashMap<String, Asset>,
    renaming: &Renaming,
    name_it: bool,
    requests: &mut Vec<Request>,
) -> CommandResult<()> {
    let new_name = &renaming.new_name;
    let refused = |problem: NameProblem, name: &str, name_it: bool| AppError {
        details: name_it.then(|| format!("“{name}”")),
        ..AppError::from(problem.message())
    };
    let asset = find(assets, &renaming.asset_id)?;
    let extension = Path::new(&asset.name)
        .extension()
        .and_then(|extension| extension.to_str())
        .filter(|extension| asset.kind == "file" && !extension.is_empty());
    let to_name = match extension {
        Some(extension) if !new_name.is_empty() => format!("{new_name}.{extension}"),
        _ => new_name.clone(),
    };
    check_name(&to_name).map_err(|problem| refused(problem, &to_name, name_it))?;
    if to_name == asset.name {
        return Err(AppError {
            details: name_it.then(|| format!("“{to_name}”")),
            ..AppError::from("This is already the item's name")
        });
    }
    let folder = parent(&asset.relative_path).to_string();
    let is_video = asset.kind == "file" && extension.is_some_and(is_video_extension);
    let mut subtitles = Vec::with_capacity(renaming.subtitle_ids.len());
    for id in &renaming.subtitle_ids {
        let subtitle = find(assets, id)?;
        let to_name =
            (is_video && subtitle.kind == "file" && parent(&subtitle.relative_path) == folder)
                .then(|| renamed_with_video(&asset.name, &subtitle.name, new_name))
                .flatten()
                .ok_or_else(|| refusal(&subtitle, "is not a subtitle file of this video"))?;
        check_name(&to_name).map_err(|problem| refused(problem, &to_name, true))?;
        // It can already have the new spelling, because the player ignores case.
        if to_name != subtitle.name {
            subtitles.push(Request {
                to_folder: folder.clone(),
                to_name,
                asset: subtitle,
            });
        }
    }
    // The video goes first: a run that stops early then never leaves only the subtitles renamed.
    requests.push(Request {
        to_folder: folder,
        to_name,
        asset,
    });
    requests.append(&mut subtitles);
    Ok(())
}

pub(crate) fn move_assets_with(
    state: &BackendState,
    library_id: &str,
    asset_ids: &[String],
    folder_id: &str,
    tools: &MoveTools,
) -> CommandResult<MoveResult> {
    run(state, library_id, tools, |assets| {
        if asset_ids.is_empty() {
            return Err(AppError::from("Select at least one item to move"));
        }
        let folder = find(assets, folder_id)?;
        if folder.kind != "folder" {
            return Err(AppError::from("Choose a folder to move the items to"));
        }
        asset_ids
            .iter()
            .map(|id| {
                let asset = find(assets, id)?;
                if parent(&asset.relative_path) == folder.relative_path {
                    return Err(refusal(&asset, "is already in this folder"));
                }
                Ok(Request {
                    to_folder: folder.relative_path.clone(),
                    to_name: asset.name.clone(),
                    asset,
                })
            })
            .collect()
    })
}

pub(super) fn find(assets: &HashMap<String, Asset>, id: &str) -> CommandResult<Asset> {
    let asset = assets.get(id).ok_or_else(|| AppError::from(ABSENT))?;
    if asset.status == "missing" {
        return Err(refusal(asset, "is missing"));
    }
    Ok(asset.clone())
}

pub(super) fn refusal(asset: &Asset, why: &str) -> AppError {
    AppError {
        path: Some(asset.relative_path.clone()),
        ..AppError::from(format!("“{}” {why}", asset.name))
    }
}

/// Reads the scanned rows under a short backend lock. The caller holds the sidecar write lock.
pub(super) fn look<T>(
    state: &BackendState,
    library_id: &str,
    read: impl FnOnce(&HashMap<String, Asset>) -> CommandResult<T>,
) -> CommandResult<(PathBuf, T)> {
    let inner = state
        .inner
        .lock()
        .map_err(|_| AppError::from("Library state unavailable"))?;
    let root = approved_edit_root(&inner, library_id)?;
    let snapshot = inner
        .scan_snapshots
        .get(library_id)
        .filter(|snapshot| snapshot.root == root)
        .ok_or_else(|| AppError::from("Scan library before changing files or folders"))?;
    let found = read(&snapshot.assets)?;
    Ok((root, found))
}

/// Makes an empty folder and returns its row ID. No sidecar is written: the folder has no metadata yet.
pub(crate) fn create_folder_in(
    state: &BackendState,
    library_id: &str,
    parent_id: &str,
    name: &str,
) -> CommandResult<String> {
    let sidecar_writes = state.sidecar_write_guard();
    let (root, folder) = look(state, library_id, |assets| {
        let folder = find(assets, parent_id)?;
        if folder.kind != "folder" {
            return Err(AppError::from("Choose a folder to make the new one in"));
        }
        Ok(folder.relative_path)
    })?;
    make_folder(state, &sidecar_writes, &root, &folder, name)
}

/// Makes `name` in `folder` of the approved library at `root`, also one that isn't open, and returns its row ID. The
/// sidecar write lock is held so that no other action puts an item or an entry under this name meanwhile.
pub(super) fn make_folder(
    state: &BackendState,
    _sidecar_writes: &std::sync::MutexGuard<'_, ()>,
    root: &Path,
    folder: &str,
    name: &str,
) -> CommandResult<String> {
    check_name(name).map_err(|problem| AppError::from(problem.message()))?;
    let on_disk = root.join(folder);
    if root.is_dir() && !on_disk.is_dir() {
        return Err(AppError::at_path(CHANGED, &on_disk));
    }
    let fresh = fresh_folder(root, folder, &RootVolume::read(root))
        .map_err(|error| AppError::from(format!("The folder can't be used: {error}")))?;
    let path = fresh.path.join(name);
    let is_taken = |other: &String| fold(other) == fold(name);
    if fresh.names.iter().any(is_taken) {
        return Err(RenameError::AlreadyExists.into_app_error(&path));
    }
    let sidecar = read_sidecar(root, folder).map_err(|error| AppError {
        details: Some(error),
        ..AppError::from("The folder's metadata can't be read, so the name can't be checked")
    })?;
    if sidecar.manifest.items.keys().any(is_taken) {
        return Err(refusal_of_entry(name));
    }
    fs::create_dir(&path).map_err(|error| match error.kind() {
        io::ErrorKind::AlreadyExists => RenameError::AlreadyExists.into_app_error(&path),
        _ => AppError {
            details: Some(error.to_string()),
            ..AppError::at_path("The folder could not be made", &path)
        },
    })?;
    // A refresh that listed the parent before this must not be applied after it.
    state.note_sidecar_written();
    Ok(format!("path:{}", item_path(folder, name)))
}

fn run(
    state: &BackendState,
    library_id: &str,
    tools: &MoveTools,
    requests: impl FnOnce(&HashMap<String, Asset>) -> CommandResult<Vec<Request>>,
) -> CommandResult<MoveResult> {
    let _sidecar_writes = state.sidecar_write_guard();
    let (root, requests) = look(state, library_id, requests)?;
    let volume = RootVolume::read(&root);
    let place = Place {
        root: &root,
        volume: &volume,
    };
    let planned = check(place, None, requests)?;

    let mut job = Job {
        state,
        library_id,
        root: &root,
        volume,
        tools,
        result: MoveResult::default(),
        touched: Vec::new(),
    };
    let guard = state
        .sightings()
        .begin_write(library_id, &root.to_string_lossy());
    let mut groups = planned.chunk_by(|one, two| one.folder == two.folder);
    for group in groups.by_ref() {
        job.group(group, &guard);
        if job.result.error.is_some() {
            break;
        }
    }
    job.result
        .not_moved
        .extend(groups.flatten().map(|item: &Planned| item.asset.id.clone()));
    let Job {
        result, touched, ..
    } = job;
    if !touched.is_empty() {
        // Before the write guard goes, so a refresh that overlapped the changes can't be applied.
        let mut inner = state
            .inner
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let ids: Vec<String> = touched.iter().map(|(id, _)| id.clone()).collect();
        let relatives = touched.into_iter().collect();
        invalidate_completed_snapshot_targets(&mut inner, library_id, &ids, &relatives);
    }
    drop(guard);
    Ok(result)
}

/// Everything that can be known before anything changes. Items come back grouped by the folder they are in. `other` is
/// the library they go to, if that is another one; it can be on another drive.
pub(super) fn check(
    here: Place,
    other: Option<Place>,
    requests: Vec<Request>,
) -> CommandResult<Vec<Planned>> {
    let Place { root, .. } = here;
    let there = other.unwrap_or(here);
    let stays = other.is_none();
    let mut seen = HashSet::new();
    let mut targets = HashSet::new();
    // Every folder above a selected item.
    let above: HashSet<String> = requests
        .iter()
        .flat_map(|request| Path::new(&request.asset.relative_path).ancestors().skip(1))
        .filter_map(|folder| folder.to_str().map(str::to_string))
        .collect();
    // By root and folder: both libraries can have a folder of the same name.
    let mut sidecars: HashMap<(&Path, String), (Sidecar, ByFold)> = HashMap::new();
    let mut names: HashMap<String, ByFold> = HashMap::new();
    let mut planned = Vec::with_capacity(requests.len());
    for Request {
        asset,
        to_folder,
        to_name,
    } in requests
    {
        let relative = asset.relative_path.clone();
        if relative == "." {
            return Err(AppError::from(
                "The library folder itself can't be changed here",
            ));
        }
        if !seen.insert(asset.id.clone()) {
            return Err(refusal(&asset, "is selected twice"));
        }
        if above.contains(&relative) {
            return Err(AppError::from(
                "Select either a folder or its contents, not both",
            ));
        }
        if stays && Path::new(&to_folder).starts_with(&relative) {
            return Err(refusal(&asset, "can't be moved into itself"));
        }
        if asset.metadata_state == "blocked" {
            return Err(refusal(
                &asset,
                "has a metadata problem. Fix it first, so that its tags can move with it",
            ));
        }
        if manifest::validate_key(&to_name).is_err() {
            return Err(refusal(&asset, "has a name that can't be moved"));
        }
        if !targets.insert((to_folder.clone(), fold(&to_name))) {
            return Err(refusal(
                &asset,
                "has the same name as another selected item",
            ));
        }
        let from = checked_item(root, &asset)?;
        let folder = parent(&relative).to_string();
        let to_dir = checked_folder(there.root, &to_folder)
            .map_err(|error| AppError::from(format!("The folder can't be used: {error}")))?;
        let device = |path: &Path| {
            fs::symlink_metadata(path)
                .ok()
                .map(|item| device_and_id(&item).0)
        };
        if stays && device(&from) != device(&to_dir) {
            return Err(RenameError::OtherVolume.into_app_error(&from));
        }
        if !names.contains_key(&to_folder) {
            let fresh = fresh_folder(there.root, &to_folder, there.volume)
                .map_err(|error| AppError::at_path(error, &to_dir))?;
            names.insert(to_folder.clone(), by_fold(fresh.names));
        }
        let same_folder = stays && to_folder == folder;
        let is_own = |name: &str| same_folder && name == asset.name;
        let on_disk = to_dir.join(&to_name);
        // A drive can treat two spellings as one name in more ways than case.
        let is_other_item = fs::symlink_metadata(&on_disk).is_ok_and(|item| {
            let itself = same_folder
                && (fold(&to_name) == fold(&asset.name)
                    || fs::symlink_metadata(&from).is_ok_and(|from| same_item(&from, &item)));
            !itself
        });
        if has_other(&names[&to_folder], &to_name, is_own) || is_other_item {
            return Err(AppError {
                details: Some(format!("“{to_name}”")),
                ..RenameError::AlreadyExists.into_app_error(&on_disk)
            });
        }
        for (root, folder) in [(root, &folder), (there.root, &to_folder)] {
            if let Slot::Vacant(slot) = sidecars.entry((root, folder.clone())) {
                let read = read_sidecar(root, folder).map_err(|error| AppError {
                    details: Some(error),
                    ..AppError::from(
                        "The folder's metadata can't be read, so tags can't move safely",
                    )
                })?;
                let keys = by_fold(read.manifest.items.keys().cloned());
                slot.insert((read, keys));
            }
        }
        let source = &sidecars[&(root, folder.clone())].0.manifest;
        let entry = source.items.get(&asset.name).cloned();
        let (target, keys) = &sidecars[&(there.root, to_folder.clone())];
        // A move to another library that was stopped halfway has written this very entry already.
        let is_from_before = |key: &str| {
            !stays
                && key == to_name
                && entry.is_some()
                && target.manifest.items.get(key) == entry.as_ref()
        };
        if has_other(keys, &to_name, |key| is_own(key) || is_from_before(key)) {
            return Err(refusal_of_entry(&to_name));
        }
        if !holds_shown_tags(root, &asset, entry.as_ref()) {
            return Err(AppError::at_path(CHANGED, &from));
        }
        planned.push(Planned {
            asset,
            from,
            folder,
            to_folder,
            to_name,
            entry,
        });
    }
    // Stable, so items keep their order inside a folder.
    planned.sort_by(|one, two| (&one.folder, &one.to_folder).cmp(&(&two.folder, &two.to_folder)));
    Ok(planned)
}

/// Whether the entry the user sees on the row is still there, so an item never leaves its tags behind unnoticed.
fn holds_shown_tags(root: &Path, asset: &Asset, entry: Option<&Entry>) -> bool {
    let Some(shown) = asset.metadata_id.as_deref().map(uuid_key) else {
        return true;
    };
    let is_shown = |entry: &Entry| uuid_key(&entry.id) == shown;
    if let Some(entry) = entry {
        return is_shown(entry);
    }
    asset.kind == "folder"
        && read_sidecar(root, &asset.relative_path)
            .is_ok_and(|own| own.manifest.items.get(".").is_some_and(is_shown))
}

/// Names by how `fold` writes them, so that each item is looked up instead of compared with every name.
pub(super) type ByFold = HashMap<String, Vec<String>>;

pub(super) fn by_fold(names: impl IntoIterator<Item = String>) -> ByFold {
    let mut found = ByFold::new();
    for name in names {
        found.entry(fold(&name)).or_default().push(name);
    }
    found
}

/// Whether `name` is taken, compared without case and Unicode form, by something other than the item itself.
pub(super) fn has_other(names: &ByFold, name: &str, is_own: impl Fn(&str) -> bool) -> bool {
    names
        .get(&fold(name))
        .is_some_and(|found| found.iter().any(|name| !is_own(name)))
}

pub(super) fn refusal_of_entry(name: &str) -> AppError {
    AppError::from(format!(
        "The folder still holds the tags of a missing item named “{name}”. Reconnect or remove that entry first"
    ))
}

/// The item is still where and what the scan saw.
pub(super) fn checked_item(root: &Path, asset: &Asset) -> CommandResult<PathBuf> {
    let relative = Path::new(&asset.relative_path);
    if !relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(AppError::from("Invalid asset ID path"));
    }
    let path = root.join(relative);
    let changed = || AppError::at_path(CHANGED, &path);
    let metadata = fs::symlink_metadata(&path).map_err(|_| changed())?;
    if reject_reparse_or_symlink(&metadata).is_err() || !(metadata.is_file() || metadata.is_dir()) {
        return Err(AppError::at_path(
            "Only regular files and folders can be renamed or moved",
            &path,
        ));
    }
    validate_inside_root(root, &path).map_err(|error| AppError::at_path(error, &path))?;
    if is_as_scanned(asset, &metadata) {
        Ok(path)
    } else {
        Err(changed())
    }
}

/// Kind, and for a file size and time. A folder's own time changes with every file in it.
pub(super) fn is_as_scanned(asset: &Asset, metadata: &fs::Metadata) -> bool {
    if metadata.is_dir() {
        return asset.kind == "folder";
    }
    metadata.is_file()
        && asset.kind == "file"
        && asset.size_bytes == Some(metadata.len())
        && asset.modified_at == metadata.modified().ok().and_then(super::system_time_string)
}

/// The first error is the one that explains what the user sees; a later one is added to it.
pub(super) fn add_error(slot: &mut Option<AppError>, error: AppError) {
    let Some(first) = slot else {
        *slot = Some(error);
        return;
    };
    let parts = [first.details.take(), Some(error.message), error.details];
    first.details = Some(parts.into_iter().flatten().collect::<Vec<_>>().join(". "));
}

struct Job<'a> {
    state: &'a BackendState,
    library_id: &'a str,
    root: &'a Path,
    volume: RootVolume,
    tools: &'a MoveTools<'a>,
    result: MoveResult,
    /// Row ID and old path of everything that may no longer be at its old place.
    touched: Vec<(String, String)>,
}

impl Job<'_> {
    /// Items from one folder to one other, or renamed inside one.
    fn group(&mut self, items: &[Planned], guard: &WriteGuard) {
        let Some(first) = items.first() else { return };
        let (folder, to_folder) = (first.folder.clone(), first.to_folder.clone());
        let (mut source, mut destination) = match self.prepare(items, &folder, &to_folder) {
            Ok(sidecars) => sidecars,
            Err(error) => return self.stop(items, error),
        };
        let between = folder != to_folder;
        let noted: Vec<_> = items
            .iter()
            .filter_map(|item| Some((item, uuid_key(&item.entry.as_ref()?.id))))
            .collect();
        let cancel = |items: &[(&Planned, String)]| {
            let uuids: Vec<String> = items.iter().map(|(_, uuid)| uuid.clone()).collect();
            // A note that stays is harmless: cleanup also asks for the entry at the new place.
            let _ = guard.cancel_moves(&uuids);
        };
        if !noted.is_empty() {
            let mut ids = ItemIds::default();
            let records = noted
                .iter()
                .filter_map(|(item, _)| {
                    let place = (&folder, &item.asset.name);
                    let record = self.record(item, place, &source.manifest.updated_at, &mut ids)?;
                    let moving_to = between.then(|| (to_folder.clone(), item.to_name.clone()));
                    Some(Record {
                        moving_to,
                        ..record
                    })
                })
                .collect();
            // Without the note, cleanup could not finish a move that stops halfway on every drive.
            if let Err(details) = guard.begin_user_moves(self.volume.identity.as_deref(), records) {
                let error = AppError {
                    details: Some(details),
                    ..AppError::from("The app could not save its notes, so nothing was moved")
                };
                return self.stop(items, error);
            }
        }

        let mut done = 0;
        for item in items {
            if let Err(error) = self.rename(item) {
                self.result.error = Some(error);
                break;
            }
            self.touched
                .push((item.asset.id.clone(), item.asset.relative_path.clone()));
            done += 1;
        }
        let (moved, rest) = items.split_at(done);
        self.result
            .not_moved
            .extend(rest.iter().map(|item| item.asset.id.clone()));
        cancel(
            &noted
                .iter()
                .filter(|(item, _)| rest.iter().any(|left| left.asset.id == item.asset.id))
                .cloned()
                .collect::<Vec<_>>(),
        );

        let tagged: Vec<&Planned> = moved.iter().filter(|item| item.entry.is_some()).collect();
        if !tagged.is_empty() {
            let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            for item in &tagged {
                source.manifest.items.remove(&item.asset.name);
            }
            source.manifest.updated_at.clone_from(&now);
            let target = destination.as_mut().unwrap_or(&mut source);
            for item in &tagged {
                if let Some(entry) = &item.entry {
                    target
                        .manifest
                        .items
                        .insert(item.to_name.clone(), entry.clone());
                }
            }
            target.manifest.updated_at.clone_from(&now);
            if let Err(details) = self.write(&to_folder, target) {
                self.add_error(write_error(&to_folder, details));
                self.put_back(moved);
                cancel(&noted);
                return;
            }
            if between {
                let written = self
                    .write(&folder, &source)
                    .or_else(|_| self.drop_entries_again(&folder, &tagged, &now));
                if let Err(details) = written {
                    self.result.old_entries_left = true;
                    self.add_error(write_error(&folder, details));
                }
            }
            if !self.result.old_entries_left {
                // If this can't be saved, the next scan finds the entries at their new places by itself.
                let mut ids = ItemIds::default();
                let records = tagged.iter().filter_map(|item| {
                    let place = (&to_folder, &item.to_name);
                    let record = self.record(item, place, &now, &mut ids)?;
                    Some((uuid_key(&record.entry.id), Some(record)))
                });
                let _ = guard.finish_unit(records.collect());
            }
        }
        self.result.moved.extend(moved.iter().map(moved_item));
    }

    fn add_error(&mut self, error: AppError) {
        add_error(&mut self.result.error, error);
    }

    /// A sync program may have changed the old sidecar since it was read, so its new content gets one more try.
    fn drop_entries_again(
        &self,
        folder: &str,
        tagged: &[&Planned],
        now: &str,
    ) -> Result<(), String> {
        let mut source = read_sidecar(self.root, folder)?;
        for item in tagged {
            // An entry that was changed there meanwhile is not the one that moved.
            if source.manifest.items.get(&item.asset.name) != item.entry.as_ref() {
                return Err("The tags in the old folder changed meanwhile".into());
            }
            source.manifest.items.remove(&item.asset.name);
        }
        source.manifest.updated_at = now.to_string();
        self.write(folder, &source)
    }

    /// Reads both sidecars again: an earlier group may have changed one, or another program.
    fn prepare(
        &self,
        items: &[Planned],
        folder: &str,
        to_folder: &str,
    ) -> CommandResult<(Sidecar, Option<Sidecar>)> {
        if !self.state.has_library(self.library_id, self.root) {
            return Err(AppError::from("Library is no longer in the app"));
        }
        let read = |folder: &str| {
            read_sidecar(self.root, folder).map_err(|details| AppError {
                details: Some(details),
                ..AppError::from("The folder's metadata can't be read, so tags can't move safely")
            })
        };
        let source = read(folder)?;
        let destination = (folder != to_folder).then(|| read(to_folder)).transpose()?;
        let target = destination.as_ref().unwrap_or(&source);
        let keys = by_fold(target.manifest.items.keys().cloned());
        for item in items {
            if source.manifest.items.get(&item.asset.name) != item.entry.as_ref() {
                return Err(AppError::at_path(CHANGED, &item.from));
            }
            let is_own = |key: &str| folder == to_folder && key == item.asset.name;
            if has_other(&keys, &item.to_name, is_own) {
                return Err(refusal_of_entry(&item.to_name));
            }
        }
        Ok((source, destination))
    }

    fn rename(&self, item: &Planned) -> CommandResult<()> {
        let from = checked_item(self.root, &item.asset)?;
        let to = checked_folder(self.root, &item.to_folder)?.join(&item.to_name);
        (self.tools.rename)(&from, &to).map_err(|error| error.into_app_error(&from))
    }

    fn write(&self, folder: &str, sidecar: &Sidecar) -> Result<(), String> {
        let path = checked_folder(self.root, folder)?;
        let bytes = sidecar.manifest.serialize()?;
        (self.tools.write)(
            &path.join(manifest::MANIFEST_NAME),
            sidecar.bytes.as_deref(),
            &bytes,
        )
    }

    /// The last one first, so each finds the names as it left them.
    fn put_back(&mut self, moved: &[Planned]) {
        for item in moved.iter().rev() {
            let to = item.to_relative();
            let path = self.root.join(&to);
            // Another program may have put something else there since.
            let is_ours = fs::symlink_metadata(&path)
                .is_ok_and(|metadata| is_as_scanned(&item.asset, &metadata));
            let back = if is_ours {
                (self.tools.rename)(&path, &item.from).map_err(|error| error.into_app_error(&path))
            } else {
                Err(AppError::at_path(CHANGED, &path))
            };
            match back {
                Ok(()) => self.result.not_moved.push(item.asset.id.clone()),
                Err(error) => {
                    self.add_error(error);
                    if item.entry.is_some() {
                        self.result.left_elsewhere.push(MovePaths {
                            from: item.asset.relative_path.clone(),
                            to,
                        });
                    } else {
                        // It had no tags to lose, or they travel inside the folder.
                        self.result.moved.push(moved_item(item));
                    }
                }
            }
        }
    }

    fn stop(&mut self, items: &[Planned], error: AppError) {
        self.result.error = Some(error);
        self.result
            .not_moved
            .extend(items.iter().map(|item| item.asset.id.clone()));
    }

    /// What is known about the item at `place`, a folder and a name in it.
    fn record(
        &self,
        item: &Planned,
        place: (&String, &String),
        updated_at: &str,
        ids: &mut ItemIds,
    ) -> Option<Record> {
        let (folder, key) = place;
        let is_file = item.asset.kind == "file";
        let path = self.root.join(item_path(folder, key));
        let (device, id) = ids.device_and_id(&path);
        Some(Record {
            folder: folder.clone(),
            key: key.clone(),
            kind: item.asset.kind.clone(),
            size_bytes: item.asset.size_bytes,
            modified_at: item.asset.modified_at.clone().filter(|_| is_file),
            file_id: id.filter(|_| {
                path.parent()
                    .is_some_and(|parent| self.volume.ids_are_lasting(parent, device))
            }),
            entry: item.entry.clone()?,
            sidecar_updated_at: updated_at.to_string(),
            missing_since: None,
            displaced_since: None,
            moving_to: None,
            seen_here: true,
            no_sidecar_since: None,
        })
    }
}

fn moved_item(item: &Planned) -> MovedItem {
    let to = item.to_relative();
    MovedItem {
        asset_id: item.asset.id.clone(),
        from: item.asset.relative_path.clone(),
        new_id: format!("path:{to}"),
        to,
    }
}

pub(super) fn write_error(folder: &str, details: String) -> AppError {
    AppError {
        message: "The folder's tags could not be saved".into(),
        path: Some(item_path(folder, manifest::MANIFEST_NAME)),
        details: Some(details),
    }
}

/// What the commands use.
pub(crate) const DISK: MoveTools<'static> = MoveTools {
    rename: &rename_new,
    write: &manifest::write_atomic,
};

/// Renames files and folders in one step, or none if one of them can't be renamed.
#[tauri::command]
pub async fn rename_assets(
    library_id: String,
    renames: Vec<Renaming>,
    state: State<'_, BackendState>,
) -> CommandResult<MoveResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        rename_assets_with(&state, &library_id, &renames, &DISK)
    })
    .await
    .map_err(|error| AppError::from(format!("Rename task failed: {error}")))?
}

/// Moves files and folders to another folder of the same library.
#[tauri::command]
pub async fn move_assets(
    library_id: String,
    asset_ids: Vec<String>,
    folder_id: String,
    state: State<'_, BackendState>,
) -> CommandResult<MoveResult> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        move_assets_with(&state, &library_id, &asset_ids, &folder_id, &DISK)
    })
    .await
    .map_err(|error| AppError::from(format!("Move task failed: {error}")))?
}

/// Makes an empty folder in a scanned folder of the library.
#[tauri::command]
pub async fn create_folder(
    library_id: String,
    parent_id: String,
    name: String,
    state: State<'_, BackendState>,
) -> CommandResult<String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        create_folder_in(&state, &library_id, &parent_id, &name)
    })
    .await
    .map_err(|error| AppError::from(format!("New folder task failed: {error}")))?
}

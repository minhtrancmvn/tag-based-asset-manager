//! Copies files and folders dropped on the app, or chosen in the system's window, into a folder of the library. Rules:
//! `docs/design/drag-in.md` and `docs/design/add-files.md`. ZIP files can be unpacked on the way (`unpack.rs`).
//!
//! The page names a drop by its ID and never sees a path outside the library. The originals are only read. Copies are
//! made in a hidden working folder and get their names at the very end, so nothing half-copied is ever on show, and
//! nothing is replaced.
//!
//! Locks: none while the items are read and copied. The sidecar write lock while the copies get their names, so that no
//! other action puts an item or an entry under one of them.

use super::asset_move::{self, check_name, find, fold, look, CHANGED};
use super::asset_operations::{reading_downloads, validate_fresh_target};
use super::backup_import::{lock, Registration};
use super::duplicates::Downloads;
use super::library_move::LibraryMoveProgress;
use super::library_move_copy::{copy_tree, free_space, Ended, Meter, Tree, Work};
use super::unpack::{is_zip, Plan, Refused};
use super::*;
use crate::drop_in::{DropState, Waiting};
use crate::manifest::ReadManifest;
use crate::reconcile::item_path;
use crate::reconcile_apply::read_sidecar;
use crate::sightings::uuid_key;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/// Time between two progress messages.
const PROGRESS_PAUSE: Duration = Duration::from_millis(100);

const NOT_THERE: &str = "These files are no longer waiting to be added. Choose them again";

/// One dropped item as the dialog shows it. Shapes here are pinned by `fixtures/drop.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedItem {
    pub name: String,
    pub kind: String,
    /// The name it gets when its own is taken.
    pub new_name: Option<String>,
    pub files: usize,
    pub size_bytes: u64,
    /// Why it can't be added.
    pub problem: Option<String>,
    /// The ZIP file it is unpacked from.
    pub from: Option<String>,
    /// Why a ZIP file is added as it is. Follows "because".
    pub note: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DropPreview {
    Ready {
        items: Vec<DroppedItem>,
        /// The same items when ZIP files are unpacked. None without a ZIP file.
        unpacked: Option<Vec<DroppedItem>>,
    },
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddedItem {
    /// Its row ID in the library.
    pub id: String,
    pub name: String,
    /// The row ID of the ZIP file in the library it was unpacked from.
    pub source: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotAdded {
    pub name: String,
    pub reason: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DropResult {
    pub added: Vec<AddedItem>,
    pub not_added: Vec<NotAdded>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DropOutcome {
    Done { result: DropResult },
    Cancelled,
}

/// The system's window shows files or folders. Windows has none for both.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChosenKind {
    Files,
    Folders,
}

/// What reaches the disk, replaced in tests.
pub(super) struct Tools<'t> {
    pub(super) rename: &'t dyn Fn(&Path, &Path) -> Result<(), RenameError>,
    pub(super) free_space: &'t dyn Fn(&Path) -> Option<u64>,
    pub(super) downloads: Downloads<'t>,
}

pub(super) const DISK: Tools<'static> = Tools {
    rename: &asset_move::rename_new,
    free_space: &free_space,
    downloads: &reading_downloads,
};

/// A dropped item after a look at it.
struct Looked {
    /// Its row ID, for a ZIP file of the library.
    row: Option<String>,
    name: String,
    is_folder: bool,
    /// Where it really is and what it holds, or why it can't be added.
    found: Result<(PathBuf, Tree), String>,
    /// UUIDs in the tag files of a folder.
    uuids: Vec<String>,
    /// Only for a ZIP file: what it becomes, or why it can't be unpacked.
    plan: Option<Result<Plan, String>>,
}

/// An item as it will be added.
struct Chosen<'l> {
    row: Option<&'l String>,
    name: &'l str,
    is_folder: bool,
    source: Source<'l>,
}

enum Source<'l> {
    Copy(&'l Path, &'l Tree),
    Unpack(&'l Plan),
}

impl Source<'_> {
    fn files(&self) -> usize {
        match self {
            Self::Copy(_, tree) => tree.files().count(),
            Self::Unpack(plan) => plan.files(),
        }
    }

    fn bytes(&self) -> u64 {
        match self {
            Self::Copy(_, tree) => tree.bytes(),
            Self::Unpack(plan) => plan.bytes(),
        }
    }

    fn write(&self, to: &Path, meter: &mut Meter, hint: &str) -> Result<(), Ended> {
        match self {
            Self::Copy(real, tree) => copy_tree(real, tree, to, meter),
            Self::Unpack(plan) => plan.write(to, meter, hint),
        }
    }
}

impl Looked {
    /// `uuids` are those in use, also by the items before this one.
    fn choose(&self, unpack: bool, uuids: &mut HashSet<String>) -> Result<Chosen<'_>, &str> {
        let (real, tree) = self.found.as_ref().map_err(String::as_str)?;
        let (chosen, own) = match &self.plan {
            Some(Ok(plan)) if unpack => {
                let chosen = Chosen {
                    row: self.row.as_ref(),
                    name: &plan.name,
                    is_folder: plan.is_folder,
                    source: Source::Unpack(plan),
                };
                (chosen, &plan.uuids)
            }
            _ => {
                let chosen = Chosen {
                    row: None,
                    name: &self.name,
                    is_folder: self.is_folder,
                    source: Source::Copy(real, tree),
                };
                (chosen, &self.uuids)
            }
        };
        if own.iter().any(|uuid| uuids.contains(uuid)) {
            return Err("Tags in it already belong to something in this library");
        }
        uuids.extend(own.iter().cloned());
        Ok(chosen)
    }

    fn show(
        &self,
        unpack: bool,
        uuids: &mut HashSet<String>,
        taken: &mut HashSet<String>,
    ) -> DroppedItem {
        let plan = self.plan.as_ref().filter(|_| unpack);
        let mut shown = DroppedItem {
            name: self.name.clone(),
            kind: String::new(),
            new_name: None,
            files: 0,
            size_bytes: 0,
            problem: None,
            from: plan.is_some_and(Result::is_ok).then(|| self.name.clone()),
            note: plan.and_then(|plan| plan.as_ref().err().cloned()),
        };
        let mut is_folder = self.is_folder;
        match self.choose(unpack, uuids) {
            Ok(chosen) => {
                is_folder = chosen.is_folder;
                let name = free_name(chosen.name, is_folder, taken);
                taken.insert(fold(&name));
                shown.new_name = (name != chosen.name).then_some(name);
                shown.name = chosen.name.to_string();
                shown.files = chosen.source.files();
                shown.size_bytes = chosen.source.bytes();
            }
            Err(problem) => shown.problem = Some(problem.to_string()),
        }
        shown.kind = if is_folder { "folder" } else { "file" }.to_string();
        shown
    }
}

/// The folder the items go to.
struct Target {
    root: PathBuf,
    /// Relative to the root, `.` for the root itself.
    folder: String,
    /// Roots of all libraries of the app.
    roots: Vec<PathBuf>,
    /// UUIDs in use in this library.
    uuids: HashSet<String>,
}

fn target(state: &BackendState, library_id: &str, folder_id: &str) -> CommandResult<Target> {
    let (root, (folder, uuids)) = look(state, library_id, |assets| {
        let folder = find(assets, folder_id)?;
        if folder.kind != "folder" {
            return Err(AppError::from("Choose a folder to add the files to"));
        }
        let uuids = assets
            .values()
            .filter_map(|asset| asset.metadata_id.as_deref().map(uuid_key))
            .collect();
        Ok((folder.relative_path, uuids))
    })?;
    let roots = lock(state)?
        .libraries
        .iter()
        .map(|library| PathBuf::from(&library.root_path))
        .collect();
    Ok(Target {
        root,
        folder,
        roots,
        uuids,
    })
}

/// Names that are taken in the folder: by what is in it now, and by tags that wait for a missing item. A new file would
/// silently get those.
fn taken_names(target: &Target) -> CommandResult<(PathBuf, HashSet<String>)> {
    let on_disk = target.root.join(&target.folder);
    if target.root.is_dir() && !on_disk.is_dir() {
        return Err(AppError::at_path(CHANGED, &on_disk));
    }
    let fresh = fresh_folder(
        &target.root,
        &target.folder,
        &RootVolume::read(&target.root),
    )
    .map_err(|error| AppError::from(format!("The folder can't be used: {error}")))?;
    let sidecar = read_sidecar(&target.root, &target.folder).map_err(|error| AppError {
        details: Some(error),
        ..AppError::from("The folder's metadata can't be read, so the names can't be checked")
    })?;
    let taken = fresh
        .names
        .iter()
        .chain(sidecar.manifest.items.keys())
        .map(|name| fold(name))
        .collect();
    Ok((fresh.path, taken))
}

/// The name itself, or the first free one with a number: `dragon 2.stl`.
fn free_name(name: &str, is_folder: bool, taken: &HashSet<String>) -> String {
    let (stem, extension) = match name.rfind('.') {
        Some(dot) if dot > 0 && !is_folder => name.split_at(dot),
        _ => (name, ""),
    };
    let mut candidate = name.to_string();
    let mut number = 2;
    while taken.contains(&fold(&candidate)) {
        candidate = format!("{stem} {number}{extension}");
        number += 1;
    }
    candidate
}

/// `row` is the row ID of a ZIP file of the library, which is unpacked or refused, never copied. `inside` is the one item
/// in it to unpack.
fn look_at(
    path: &Path,
    row: Option<&String>,
    inside: Option<&str>,
    target: &Target,
    unpack: bool,
    tools: &Tools,
    is_stopped: &dyn Fn() -> bool,
) -> Result<Looked, Ended> {
    let shown = path
        .file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned();
    let mut item = Looked {
        row: row.cloned(),
        name: shown,
        is_folder: false,
        found: Err(String::new()),
        uuids: Vec::new(),
        plan: None,
    };
    let mut refuse = |reason: &str| {
        item.found = Err(reason.to_string());
    };
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) => {
            refuse(&format!("It can't be read: {error}"));
            return Ok(item);
        }
    };
    if reject_reparse_or_symlink(&metadata).is_err() || !(metadata.is_file() || metadata.is_dir()) {
        refuse("It is a link or not a regular file");
        return Ok(item);
    }
    item.is_folder = metadata.is_dir();
    let mut refuse = |reason: &str| {
        item.found = Err(reason.to_string());
    };
    // Compared with the libraries in the form their roots are stored in.
    let real = match fs::canonicalize(path) {
        Ok(real) => real,
        Err(error) => {
            refuse(&format!("It can't be read: {error}"));
            return Ok(item);
        }
    };
    if target.roots.iter().any(|root| root.starts_with(&real)) {
        refuse("It holds a library of this app");
        return Ok(item);
    }
    if row.is_some() {
        let folder = fs::canonicalize(target.root.join(&target.folder)).ok();
        if folder.as_deref() != real.parent() {
            refuse("It is no longer in this folder");
            return Ok(item);
        }
    } else if target.roots.iter().any(|root| real.starts_with(root)) {
        refuse("It is already in a library. Use Move to… there, so that it keeps its tags");
        return Ok(item);
    }
    let Some(name) = real.file_name().and_then(|name| name.to_str()) else {
        refuse("Its name can't be used");
        return Ok(item);
    };
    if let Err(problem) = check_name(name) {
        refuse(problem.message());
        return Ok(item);
    }
    let tree = match Tree::read(&real, tools.downloads, is_stopped) {
        Ok(tree) => tree,
        Err(Ended::Stopped) => return Err(Ended::Stopped),
        Err(Ended::Failed(error)) => {
            refuse(&error.message);
            return Ok(item);
        }
    };
    if tree.link().is_some() {
        refuse("It holds a link");
        return Ok(item);
    }
    if unpack && !item.is_folder && is_zip(&real) {
        item.plan = Some(match Plan::read(&real, inside, is_stopped) {
            Ok(plan) => Ok(plan),
            Err(Refused::Stopped) => return Err(Ended::Stopped),
            Err(Refused::Reason(reason)) if row.is_some() => {
                refuse(&capitalized(&reason));
                return Ok(item);
            }
            Err(Refused::Reason(reason)) => Err(reason),
        });
    }
    item.uuids = uuids_in(&real, &tree);
    item.name = name.to_string();
    item.found = Ok((real, tree));
    Ok(item)
}

fn capitalized(text: &str) -> String {
    let mut characters = text.chars();
    characters.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(characters).collect()
    })
}

/// UUIDs in the tag files of a folder. A tag file that can't be read goes along as it is, and the scan reports it.
fn uuids_in(item: &Path, tree: &Tree) -> Vec<String> {
    tree.files()
        .filter(|path| {
            path.file_name()
                .is_some_and(|name| name == manifest::MANIFEST_NAME)
        })
        .filter_map(|path| item.join(path).parent().map(manifest::read))
        .filter_map(|read| match read {
            ReadManifest::Valid { manifest, .. } => Some(manifest),
            _ => None,
        })
        .flat_map(|manifest| {
            manifest
                .items
                .into_values()
                .map(|entry| uuid_key(&entry.id))
                .collect::<Vec<_>>()
        })
        .collect()
}

fn look_at_all(
    items: &Waiting,
    target: &Target,
    unpack: bool,
    tools: &Tools,
    is_stopped: &dyn Fn() -> bool,
) -> Result<Vec<Looked>, Ended> {
    items
        .paths
        .iter()
        .enumerate()
        .map(|(index, path)| {
            look_at(
                path,
                items.rows.get(index),
                items.inside.as_deref(),
                target,
                unpack,
                tools,
                is_stopped,
            )
        })
        .collect()
}

/// Reads only. An item that can't be added says why and doesn't stop the others.
pub(super) fn preview_drop_domain(
    state: &BackendState,
    drops: &DropState,
    (library_id, folder_id, drop_id): (&str, &str, &str),
    run_id: &str,
    tools: &Tools,
) -> CommandResult<DropPreview> {
    let registration = Registration::new(state, library_id, run_id)?;
    let waiting = drops
        .items(drop_id)
        .ok_or_else(|| AppError::from(NOT_THERE))?;
    let target = target(state, library_id, folder_id)?;
    let (_, taken) = taken_names(&target)?;
    let looked = match look_at_all(&waiting, &target, true, tools, &|| {
        registration.is_cancelled()
    }) {
        Ok(looked) => looked,
        Err(Ended::Stopped) => return Ok(DropPreview::Cancelled),
        Err(Ended::Failed(error)) => return Err(error),
    };
    let list = |unpack| {
        let (mut uuids, mut taken) = (target.uuids.clone(), taken.clone());
        looked
            .iter()
            .map(|item| item.show(unpack, &mut uuids, &mut taken))
            .collect()
    };
    Ok(DropPreview::Ready {
        // ZIP files of the library are only ever unpacked.
        items: list(!waiting.rows.is_empty()),
        unpacked: looked
            .iter()
            .any(|item| item.plan.is_some() && item.row.is_none())
            .then(|| list(true)),
    })
}

/// An `Err` means that nothing was added.
pub(super) fn add_dropped_domain(
    state: &BackendState,
    drops: &DropState,
    (library_id, folder_id, drop_id): (&str, &str, &str),
    unpack: bool,
    run_id: &str,
    tools: &Tools,
    report: &mut dyn FnMut(LibraryMoveProgress),
) -> CommandResult<DropOutcome> {
    let registration = Registration::new(state, library_id, run_id)?;
    let waiting = drops
        .items(drop_id)
        .ok_or_else(|| AppError::from(NOT_THERE))?;
    let target = target(state, library_id, folder_id)?;
    let is_stopped = || registration.is_cancelled();
    if !waiting.rows.is_empty() && !unpack {
        return Err(AppError::from("These items are already in the library"));
    }
    match add(
        state,
        &target,
        (&waiting, unpack),
        run_id,
        tools,
        &is_stopped,
        report,
    ) {
        Ok(result) => {
            if !result.added.is_empty() {
                drops.forget(drop_id);
            }
            Ok(DropOutcome::Done { result })
        }
        Err(Ended::Stopped) => Ok(DropOutcome::Cancelled),
        Err(Ended::Failed(error)) => Err(error),
    }
}

fn add(
    state: &BackendState,
    target: &Target,
    (items, unpack): (&Waiting, bool),
    run_id: &str,
    tools: &Tools,
    is_stopped: &dyn Fn() -> bool,
    report: &mut dyn FnMut(LibraryMoveProgress),
) -> Result<DropResult, Ended> {
    let (folder, _) = taken_names(target)?;
    let mut result = DropResult::default();
    let mut ready = Vec::new();
    let looked = look_at_all(items, target, unpack, tools, is_stopped)?;
    let mut uuids = target.uuids.clone();
    for item in &looked {
        match item.choose(unpack, &mut uuids) {
            Ok(chosen) => ready.push(chosen),
            Err(reason) => result.not_added.push(NotAdded {
                name: item.name.clone(),
                reason: reason.to_string(),
            }),
        }
    }
    if ready.is_empty() {
        return Ok(result);
    }
    let bytes: u64 = ready.iter().map(|item| item.source.bytes()).sum();
    if (tools.free_space)(&folder).is_some_and(|free| free < bytes) {
        return Err(
            AppError::at_path("There is not enough free space for these items", &folder).into(),
        );
    }
    let work = Work::new(&folder, &state.move_work)?;
    let progress = |done_bytes, finishing| LibraryMoveProgress {
        run_id: run_id.to_string(),
        done_bytes,
        total_bytes: 2 * bytes,
        finishing,
    };
    report(progress(0, false));
    let mut reported = Instant::now();
    let mut meter = Meter {
        is_stopped,
        report: &mut |done| {
            if reported.elapsed() >= PROGRESS_PAUSE {
                reported = Instant::now();
                report(progress(done, false));
            }
        },
        done: 0,
    };
    for (number, item) in ready.iter().enumerate() {
        // What else can be done when it can't be unpacked.
        let hint = match item.row {
            Some(_) => "",
            None => ". Turn off Unpack ZIP files to add it as it is",
        };
        item.source.write(&work.place(number), &mut meter, hint)?;
    }
    report(progress(2 * bytes, true));

    let _sidecar_writes = state.sidecar_write_guard();
    if is_stopped() {
        return Err(Ended::Stopped);
    }
    // Copying can take long: the library may be gone from the app, and names may be taken meanwhile.
    if !lock(state)?
        .libraries
        .iter()
        .any(|library| Path::new(&library.root_path) == target.root)
    {
        return Err(AppError::from("The library is no longer in the app").into());
    }
    let (now, mut taken) = taken_names(target)?;
    if now != folder {
        return Err(AppError::at_path(CHANGED, &folder).into());
    }
    for (number, item) in ready.into_iter().enumerate() {
        let placed = loop {
            let free = free_name(item.name, item.is_folder, &taken);
            taken.insert(fold(&free));
            if let Err(problem) = check_name(&free) {
                break Err(problem.message().to_string());
            }
            match (tools.rename)(&work.place(number), &folder.join(&free)) {
                Ok(()) => break Ok(free),
                // Another program just took it. The next number then.
                Err(RenameError::AlreadyExists) => {}
                Err(error) => {
                    let error = error.into_app_error(&folder.join(&free));
                    let parts = [Some(error.message), error.details];
                    break Err(parts.into_iter().flatten().collect::<Vec<_>>().join(": "));
                }
            }
        };
        match placed {
            Ok(name) => result.added.push(AddedItem {
                id: format!("path:{}", item_path(&target.folder, &name)),
                name,
                source: item.row.cloned(),
            }),
            Err(reason) => result.not_added.push(NotAdded {
                name: item.name.to_string(),
                reason,
            }),
        }
    }
    // A refresh that listed the folder before this must not be applied after it.
    state.note_sidecar_written();
    Ok(result)
}

/// The ID of the chosen items, which then wait like dropped ones. None when nothing was chosen.
pub(super) fn choose_files_domain(
    state: &BackendState,
    drops: &DropState,
    library_id: &str,
    pick: impl FnOnce() -> CommandResult<Option<Vec<PathBuf>>>,
) -> CommandResult<Option<String>> {
    if !lock(state)?
        .libraries
        .iter()
        .any(|library| library.id == library_id)
    {
        return Err(AppError::from("Unknown library ID"));
    }
    let paths = pick()?.filter(|paths| !paths.is_empty());
    Ok(paths.map(|paths| drops.keep(paths)))
}

/// Lets ZIP files of one folder of the library wait to be unpacked there, like chosen ones, and returns their ID.
/// `inside` is the path in the only ZIP of the one item to take out (docs/design/unpack-part.md).
pub(super) fn wait_for_unpacking_domain(
    state: &BackendState,
    drops: &DropState,
    library_id: &str,
    asset_ids: &[String],
    inside: Option<String>,
) -> CommandResult<String> {
    if asset_ids.is_empty() {
        return Err(AppError::from("Select at least one ZIP file"));
    }
    if inside.is_some() && asset_ids.len() > 1 {
        return Err(AppError::from("Take items out of one ZIP file at a time"));
    }
    let (root, found) = look(state, library_id, |assets| {
        asset_ids
            .iter()
            .map(|id| {
                let asset = find(assets, id)?;
                if asset.kind != "file" || !is_zip(Path::new(&asset.relative_path)) {
                    return Err(asset_move::refusal(&asset, "is not a ZIP file"));
                }
                Ok(asset)
            })
            .collect::<CommandResult<Vec<_>>>()
    })?;
    let folder = |asset: &Asset| {
        Path::new(&asset.relative_path)
            .parent()
            .map(Path::to_path_buf)
    };
    if found.iter().any(|asset| folder(asset) != folder(&found[0])) {
        return Err(AppError::from(
            "Only ZIP files of one folder can be unpacked together",
        ));
    }
    let paths = found
        .iter()
        .map(|asset| {
            let path = root.join(&asset.relative_path);
            let changed = || AppError::at_path(CHANGED, &path);
            validate_fresh_target(&root, &path).map_err(|_| changed())?;
            let now = fs::symlink_metadata(&path).map_err(|_| changed())?;
            let modified = now.modified().ok().and_then(system_time_string);
            if !now.is_file()
                || asset.size_bytes != Some(now.len())
                || asset.modified_at != modified
            {
                return Err(changed());
            }
            Ok(path)
        })
        .collect::<CommandResult<Vec<_>>>()?;
    Ok(drops.keep_rows(paths, asset_ids.to_vec(), inside))
}

/// Takes row IDs, never a path on the drive. `preview_drop` and `add_dropped` then work as for chosen files.
#[tauri::command]
pub async fn wait_for_unpacking(
    library_id: String,
    asset_ids: Vec<String>,
    inside: Option<String>,
    app: tauri::AppHandle,
) -> CommandResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        wait_for_unpacking_domain(
            &app.state::<BackendState>(),
            &app.state::<DropState>(),
            &library_id,
            &asset_ids,
            inside,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Looking at the ZIP files failed: {error}")))?
}

/// Opens the system's window. The page learns only the ID of what was chosen, never a path.
#[tauri::command]
pub async fn choose_files(
    library_id: String,
    kind: ChosenKind,
    app: tauri::AppHandle,
) -> CommandResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        choose_files_domain(
            &app.state::<BackendState>(),
            &app.state::<DropState>(),
            &library_id,
            || {
                let window = app.dialog().file();
                let chosen = match kind {
                    ChosenKind::Files => window.blocking_pick_files(),
                    ChosenKind::Folders => window.blocking_pick_folders(),
                };
                chosen
                    .map(|chosen| chosen.into_iter().map(|path| path.into_path()).collect())
                    .transpose()
                    .map_err(|error| AppError::from(format!("Invalid selected path: {error}")))
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Choosing the files failed: {error}")))?
}

#[tauri::command]
pub async fn preview_drop(
    library_id: String,
    folder_id: String,
    drop_id: String,
    run_id: String,
    app: tauri::AppHandle,
) -> CommandResult<DropPreview> {
    tauri::async_runtime::spawn_blocking(move || {
        preview_drop_domain(
            &app.state::<BackendState>(),
            &app.state::<DropState>(),
            (&library_id, &folder_id, &drop_id),
            &run_id,
            &DISK,
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Reading the files failed: {error}")))?
}

#[tauri::command]
pub async fn add_dropped(
    library_id: String,
    folder_id: String,
    drop_id: String,
    unpack: bool,
    run_id: String,
    on_progress: Channel<LibraryMoveProgress>,
    app: tauri::AppHandle,
) -> CommandResult<DropOutcome> {
    tauri::async_runtime::spawn_blocking(move || {
        add_dropped_domain(
            &app.state::<BackendState>(),
            &app.state::<DropState>(),
            (&library_id, &folder_id, &drop_id),
            unpack,
            &run_id,
            &DISK,
            &mut |progress| {
                let _ = on_progress.send(progress);
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Adding the files failed: {error}")))?
}

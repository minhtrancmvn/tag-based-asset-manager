//! Copies files and folders dropped on the app, or chosen in the system's window, into a folder of the library. Rules:
//! `docs/design/drag-in.md` and `docs/design/add-files.md`.
//!
//! The page names a drop by its ID and never sees a path outside the library. The originals are only read. Copies are
//! made in a hidden working folder and get their names at the very end, so nothing half-copied is ever on show, and
//! nothing is replaced.
//!
//! Locks: none while the items are read and copied. The sidecar write lock while the copies get their names, so that no
//! other action puts an item or an entry under one of them.

use super::asset_move::{self, check_name, find, fold, look, CHANGED};
use super::asset_operations::reading_downloads;
use super::backup_import::{lock, Registration};
use super::duplicates::Downloads;
use super::library_move::LibraryMoveProgress;
use super::library_move_copy::{copy_tree, free_space, Ended, Meter, Tree, Work};
use super::*;
use crate::drop_in::DropState;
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
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DropPreview {
    Ready { items: Vec<DroppedItem> },
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddedItem {
    /// Its row ID in the library.
    pub id: String,
    pub name: String,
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
    name: String,
    is_folder: bool,
    /// Where it really is and what it holds, or why it can't be added.
    found: Result<(PathBuf, Tree), String>,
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

fn look_at(
    path: &Path,
    target: &Target,
    uuids: &mut HashSet<String>,
    tools: &Tools,
    is_stopped: &dyn Fn() -> bool,
) -> Result<Looked, Ended> {
    let shown = path
        .file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned();
    let mut item = Looked {
        name: shown,
        is_folder: false,
        found: Err(String::new()),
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
    if target.roots.iter().any(|root| real.starts_with(root)) {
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
    let own = uuids_in(&real, &tree);
    if own.iter().any(|uuid| uuids.contains(uuid)) {
        refuse("Tags in it already belong to something in this library");
        return Ok(item);
    }
    uuids.extend(own);
    item.name = name.to_string();
    item.found = Ok((real, tree));
    Ok(item)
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
    paths: &[PathBuf],
    target: &Target,
    tools: &Tools,
    is_stopped: &dyn Fn() -> bool,
) -> Result<Vec<Looked>, Ended> {
    let mut uuids = target.uuids.clone();
    paths
        .iter()
        .map(|path| look_at(path, target, &mut uuids, tools, is_stopped))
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
    let paths = drops
        .paths(drop_id)
        .ok_or_else(|| AppError::from(NOT_THERE))?;
    let target = target(state, library_id, folder_id)?;
    let (_, mut taken) = taken_names(&target)?;
    let looked = match look_at_all(&paths, &target, tools, &|| registration.is_cancelled()) {
        Ok(looked) => looked,
        Err(Ended::Stopped) => return Ok(DropPreview::Cancelled),
        Err(Ended::Failed(error)) => return Err(error),
    };
    let items = looked
        .into_iter()
        .map(|item| {
            let kind = if item.is_folder { "folder" } else { "file" }.to_string();
            match item.found {
                Ok((_, tree)) => {
                    let name = free_name(&item.name, item.is_folder, &taken);
                    taken.insert(fold(&name));
                    DroppedItem {
                        new_name: (name != item.name).then_some(name),
                        name: item.name,
                        kind,
                        files: tree.files().count(),
                        size_bytes: tree.bytes(),
                        problem: None,
                    }
                }
                Err(problem) => DroppedItem {
                    name: item.name,
                    kind,
                    new_name: None,
                    files: 0,
                    size_bytes: 0,
                    problem: Some(problem),
                },
            }
        })
        .collect();
    Ok(DropPreview::Ready { items })
}

/// An `Err` means that nothing was added.
pub(super) fn add_dropped_domain(
    state: &BackendState,
    drops: &DropState,
    (library_id, folder_id, drop_id): (&str, &str, &str),
    run_id: &str,
    tools: &Tools,
    report: &mut dyn FnMut(LibraryMoveProgress),
) -> CommandResult<DropOutcome> {
    let registration = Registration::new(state, library_id, run_id)?;
    let paths = drops
        .paths(drop_id)
        .ok_or_else(|| AppError::from(NOT_THERE))?;
    let target = target(state, library_id, folder_id)?;
    let is_stopped = || registration.is_cancelled();
    match add(state, &target, &paths, run_id, tools, &is_stopped, report) {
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
    paths: &[PathBuf],
    run_id: &str,
    tools: &Tools,
    is_stopped: &dyn Fn() -> bool,
    report: &mut dyn FnMut(LibraryMoveProgress),
) -> Result<DropResult, Ended> {
    let (folder, _) = taken_names(target)?;
    let mut result = DropResult::default();
    let mut ready = Vec::new();
    for item in look_at_all(paths, target, tools, is_stopped)? {
        match item.found {
            Ok((real, tree)) => ready.push((item.name, item.is_folder, real, tree)),
            Err(reason) => result.not_added.push(NotAdded {
                name: item.name,
                reason,
            }),
        }
    }
    if ready.is_empty() {
        return Ok(result);
    }
    let bytes: u64 = ready.iter().map(|(.., tree)| tree.bytes()).sum();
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
    for (number, (.., real, tree)) in ready.iter().enumerate() {
        copy_tree(real, tree, &work.place(number), &mut meter)?;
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
    for (number, (name, is_folder, ..)) in ready.into_iter().enumerate() {
        let placed = loop {
            let free = free_name(&name, is_folder, &taken);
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
            }),
            Err(reason) => result.not_added.push(NotAdded { name, reason }),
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
    run_id: String,
    on_progress: Channel<LibraryMoveProgress>,
    app: tauri::AppHandle,
) -> CommandResult<DropOutcome> {
    tauri::async_runtime::spawn_blocking(move || {
        add_dropped_domain(
            &app.state::<BackendState>(),
            &app.state::<DropState>(),
            (&library_id, &folder_id, &drop_id),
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

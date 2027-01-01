//! Moves files and folders to a folder of another library, together with their tags, also between drives. Rules:
//! `docs/design/move-library.md` and "Moving to another library" in `docs/metadata-format.md`.
//!
//! The tags go first here: they are written in the destination, then the item goes there, then the old entry goes.
//! Whenever the app stops, the item still has its tags beside it. Inside one library that order would put one UUID in
//! two places.
//!
//! Locks: none while the other library is scanned or files are copied. For the last steps the sidecar write lock, and
//! the backend lock only for short looks.

use super::asset_move::{
    self, by_fold, checked_item, find, has_other, look, refusal, refusal_of_entry, write_error,
    Place, Planned, Request, CHANGED,
};
use super::asset_operations::{invalidate_completed_snapshot_targets, reading_downloads};
use super::backup_import::Registration;
use super::duplicates::Downloads;
use super::library_move_copy::{copy_tree, free_space, Ended, Meter, Tree, Work};
use super::*;
use crate::file_id::{on_same_drive, ItemIds};
use crate::manifest::Entry;
use crate::reconcile::item_path;
use crate::reconcile_apply::{read_sidecar, Sidecar, Write};
use crate::sightings::{uuid_key, Record, WriteGuard};
use std::time::{Duration, Instant};

/// Time between two progress messages.
const PROGRESS_PAUSE: Duration = Duration::from_millis(100);
const CHOOSE_AGAIN: &str = "Choose the other library again";

/// Between two moves: the folders of the other library the page may name, and what the latest move did.
#[derive(Default)]
pub(super) struct LibraryMoves {
    listing: Option<Listing>,
    last: Option<LastMove>,
}

/// A library as it was scanned for the Move dialog.
#[derive(Clone)]
struct Listing {
    id: String,
    library_id: String,
    root: PathBuf,
    /// Relative paths by row ID.
    folders: HashMap<String, String>,
    /// Where each UUID is, as an item's path.
    uuids: HashMap<String, String>,
}

/// The latest move to another library, for its undo.
#[derive(Clone)]
struct LastMove {
    id: String,
    from: Library,
    to: Library,
    items: Vec<Went>,
}

#[derive(Clone)]
struct Library {
    id: String,
    root: PathBuf,
}

/// An item as it is in the other library.
#[derive(Clone)]
struct Went {
    asset: Asset,
    /// The folder it was in.
    home: String,
    /// The UUIDs of everything in it.
    inner: Vec<String>,
}

/// An item to move and the folder it goes to.
struct Wanted {
    asset: Asset,
    to_folder: String,
    inner: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveFolder {
    pub id: String,
    pub name: String,
    pub relative_path: String,
}

/// The folders of another library. Shape pinned by `fixtures/library-move.json`, like the other types here.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum FoldersOutcome {
    #[serde(rename_all = "camelCase")]
    Listed {
        listing_id: String,
        folders: Vec<MoveFolder>,
        /// The items will be copied, and the originals go to the Trash.
        other_drive: bool,
    },
    Cancelled,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryMoveProgress {
    pub run_id: String,
    pub done_bytes: u64,
    /// Every byte is copied and then compared, so this is twice the size of the items.
    pub total_bytes: u64,
    /// Everything is copied, and the move can't be stopped any more.
    pub finishing: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WentItem {
    /// Row ID in the library it left.
    pub asset_id: String,
    pub from: String,
    /// Path in the library it is in now.
    pub to: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryMoveResult {
    /// Only in the other library, with their tags.
    pub moved: Vec<WentItem>,
    /// Row IDs of items that are where they were.
    pub not_moved: Vec<String>,
    /// In both libraries, with their tags: the original did not go to the Trash, and the copy could not be taken back.
    pub in_both: Vec<WentItem>,
    /// Paths in the other library where tags without their item are left.
    pub tags_left_there: Vec<String>,
    /// The old library still holds the tags of moved items.
    pub old_entries_left: bool,
    pub error: Option<AppError>,
    /// For `undo_library_move`. Absent when the move can't be taken back in one step.
    pub undo_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum LibraryMoveOutcome {
    Done { result: LibraryMoveResult },
    Cancelled,
}

/// Changes on disk and what the system says about drives, replaced in tests.
pub(super) struct Tools<'t> {
    pub(super) rename: &'t dyn Fn(&Path, &Path) -> Result<(), RenameError>,
    pub(super) write: &'t Write<'t>,
    pub(super) trash: &'t dyn Fn(&Path) -> Result<(), String>,
    pub(super) same_drive: &'t dyn Fn(&Path, &Path) -> bool,
    pub(super) free_space: &'t dyn Fn(&Path) -> Option<u64>,
    pub(super) downloads: Downloads<'t>,
}

/// Never asks Finder: on a drive without a Trash it can offer to delete for good.
fn to_trash(path: &Path) -> Result<(), String> {
    crate::trash_place::move_to_trash(path).map(drop)
}

pub(super) const DISK: Tools<'static> = Tools {
    rename: &asset_move::rename_new,
    write: &manifest::write_atomic,
    trash: &to_trash,
    same_drive: &on_same_drive,
    free_space: &free_space,
    downloads: &reading_downloads,
};

fn moves(state: &BackendState) -> MutexGuard<'_, LibraryMoves> {
    state
        .library_moves
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

/// No lock is held while the drive answers.
fn library(state: &BackendState, library_id: &str) -> CommandResult<Library> {
    let (root, _) = state.watch_root_text(library_id)?;
    Ok(Library {
        id: library_id.to_string(),
        root: approved_root(&root)?,
    })
}

fn refuse_nested(from: &Library, to: &Library) -> CommandResult<()> {
    if from.id == to.id || from.root == to.root {
        return Err(AppError::from("Choose another library"));
    }
    if from.root.starts_with(&to.root) || to.root.starts_with(&from.root) {
        return Err(AppError::from(
            "One of these libraries is inside the other. Open the outer one and move the items there",
        ));
    }
    Ok(())
}

/// Scans another library for the Move dialog. Reads only, and neither opens that library nor saves the scan.
pub(super) fn list_move_folders_domain(
    state: &BackendState,
    library_id: &str,
    target_id: &str,
    run_id: &str,
    same_drive: &dyn Fn(&Path, &Path) -> bool,
    on_progress: impl FnMut(ScanProgress),
) -> CommandResult<FoldersOutcome> {
    let registration = Registration::new(state, library_id, run_id)?;
    moves(state).listing = None;
    let from = library(state, library_id)?;
    let to = library(state, target_id)?;
    refuse_nested(&from, &to)?;
    let scanned = scan_tree_observed(&to.root, target_id, run_id, on_progress, || {
        registration.is_cancelled()
    });
    let (scan, seen) = match scanned {
        _ if registration.is_cancelled() => return Ok(FoldersOutcome::Cancelled),
        Ok(found) => found,
        Err(error) if error == "SCAN_CANCELLED" => return Ok(FoldersOutcome::Cancelled),
        Err(error) => return Err(AppError::scan(&to.root, error)),
    };
    let folders: Vec<MoveFolder> = scan
        .assets
        .into_iter()
        .filter(|asset| asset.kind == "folder" && asset.status != "missing")
        .map(|asset| MoveFolder {
            id: asset.id,
            name: asset.name,
            relative_path: asset.relative_path,
        })
        .collect();
    let mut uuids = HashMap::new();
    for (folder, observed) in &seen.folders {
        if let SidecarObservation::Valid(manifest) = &observed.sidecar {
            for (key, entry) in &manifest.items {
                let path = if key == "." {
                    folder.clone()
                } else {
                    item_path(folder, key)
                };
                uuids.insert(uuid_key(&entry.id), path);
            }
        }
    }
    let listing = Listing {
        id: Uuid::new_v4().to_string(),
        library_id: target_id.to_string(),
        root: to.root.clone(),
        folders: folders
            .iter()
            .map(|folder| (folder.id.clone(), folder.relative_path.clone()))
            .collect(),
        uuids,
    };
    let outcome = FoldersOutcome::Listed {
        listing_id: listing.id.clone(),
        folders,
        other_drive: !same_drive(&from.root, &to.root),
    };
    moves(state).listing = Some(listing);
    Ok(outcome)
}

/// The latest listing, if the page means that one.
fn current_listing(state: &BackendState, listing_id: &str) -> CommandResult<Listing> {
    moves(state)
        .listing
        .clone()
        .filter(|listing| listing.id == listing_id)
        .ok_or_else(|| AppError::from(CHOOSE_AGAIN))
}

/// The library of a listing, and a folder on it as a path.
fn listed_folder<'l>(
    state: &BackendState,
    listing: &'l Listing,
    folder_id: &str,
) -> CommandResult<(Library, &'l str)> {
    let to = library(state, &listing.library_id)?;
    let folder = listing
        .folders
        .get(folder_id)
        .filter(|_| to.root == listing.root)
        .ok_or_else(|| AppError::from(CHOOSE_AGAIN))?;
    Ok((to, folder))
}

/// Makes an empty folder in the listed library and adds it to the listing, so nothing is scanned again and the move
/// accepts it. An `Err` means that no folder was made.
pub(super) fn create_move_folder_domain(
    state: &BackendState,
    library_id: &str,
    listing_id: &str,
    parent_id: &str,
    name: &str,
) -> CommandResult<MoveFolder> {
    let listing = current_listing(state, listing_id)?;
    let sidecar_writes = state.sidecar_write_guard();
    let (to, parent) = listed_folder(state, &listing, parent_id)?;
    refuse_nested(&library(state, library_id)?, &to)?;
    let id = asset_move::make_folder(state, &sidecar_writes, &to.root, parent, name)?;
    let made = MoveFolder {
        id,
        name: name.to_string(),
        relative_path: item_path(parent, name),
    };
    let mut moves = moves(state);
    if let Some(listing) = moves
        .listing
        .as_mut()
        .filter(|listing| listing.id == listing_id)
    {
        listing
            .folders
            .insert(made.id.clone(), made.relative_path.clone());
    }
    Ok(made)
}

/// An `Err` means that nothing changed.
pub(super) fn move_to_library_domain(
    state: &BackendState,
    library_id: &str,
    asset_ids: &[String],
    (listing_id, folder_id): (&str, &str),
    run_id: &str,
    tools: &Tools,
    report: &mut dyn FnMut(LibraryMoveProgress),
) -> CommandResult<LibraryMoveOutcome> {
    let registration = Registration::new(state, library_id, run_id)?;
    let listing = current_listing(state, listing_id)?;
    let (to, to_folder) = listed_folder(state, &listing, folder_id)?;
    if asset_ids.is_empty() {
        return Err(AppError::from("Select at least one item to move"));
    }
    let (root, wanted) = look(state, library_id, |assets| {
        asset_ids
            .iter()
            .map(|id| {
                let asset = find(assets, id)?;
                Ok(Wanted {
                    inner: uuids_below(assets, &asset),
                    to_folder: to_folder.to_string(),
                    asset,
                })
            })
            .collect::<CommandResult<Vec<_>>>()
    })?;
    let from = Library {
        id: library_id.to_string(),
        root,
    };
    let mut transfer = Transfer {
        state,
        from,
        to,
        taken: listing.uuids,
        tools,
        is_stopped: &|| registration.is_cancelled(),
        run_id,
        report,
    };
    let Some((mut result, items)) = transfer.run(&wanted)? else {
        return Ok(LibraryMoveOutcome::Cancelled);
    };
    let Transfer { from, to, .. } = transfer;
    if !items.is_empty() || !result.in_both.is_empty() {
        let last = can_go_back(&result).then(|| LastMove {
            id: Uuid::new_v4().to_string(),
            from,
            to,
            items,
        });
        result.undo_id = last.as_ref().map(|last| last.id.clone());
        moves(state).last = last;
    }
    Ok(LibraryMoveOutcome::Done { result })
}

/// Tags that are in two places would make the way back refuse or lose them from view.
fn can_go_back(result: &LibraryMoveResult) -> bool {
    result.in_both.is_empty() && result.tags_left_there.is_empty() && !result.old_entries_left
}

/// Takes the latest move to another library back, into the folders the items came from. An `Err` means that nothing
/// changed.
pub(super) fn undo_library_move_domain(
    state: &BackendState,
    library_id: &str,
    undo_id: &str,
    run_id: &str,
    tools: &Tools,
    report: &mut dyn FnMut(LibraryMoveProgress),
) -> CommandResult<LibraryMoveOutcome> {
    let registration = Registration::new(state, library_id, run_id)?;
    let over = || AppError::from("This move can no longer be undone");
    let last = moves(state)
        .last
        .clone()
        .filter(|last| last.id == undo_id && last.from.id == library_id)
        .ok_or_else(over)?;
    if library(state, library_id)?.root != last.from.root
        || library(state, &last.to.id)?.root != last.to.root
    {
        return Err(over());
    }
    let (_, taken) = look(state, library_id, |assets| {
        let used = assets.values().filter_map(|asset| {
            let id = asset.metadata_id.as_deref()?;
            Some((uuid_key(id), asset.relative_path.clone()))
        });
        Ok(used.collect())
    })?;
    let wanted: Vec<Wanted> = last
        .items
        .iter()
        .map(|item| Wanted {
            asset: item.asset.clone(),
            to_folder: item.home.clone(),
            inner: item.inner.clone(),
        })
        .collect();
    let mut transfer = Transfer {
        state,
        from: last.to,
        to: last.from,
        taken,
        tools,
        is_stopped: &|| registration.is_cancelled(),
        run_id,
        report,
    };
    let Some((mut result, _)) = transfer.run(&wanted)? else {
        return Ok(LibraryMoveOutcome::Cancelled);
    };
    let left: HashSet<&String> = result.not_moved.iter().collect();
    let mut moves = moves(state);
    if let Some(last) = moves.last.as_mut().filter(|last| last.id == undo_id) {
        last.items.retain(|item| left.contains(&item.asset.id));
        if last.items.is_empty() || !can_go_back(&result) {
            moves.last = None;
        } else {
            result.undo_id = Some(undo_id.to_string());
        }
    }
    drop(moves);
    Ok(LibraryMoveOutcome::Done { result })
}

/// The UUIDs of everything in a folder and of the folder itself, if the scan saw them.
fn uuids_below(assets: &HashMap<String, Asset>, folder: &Asset) -> Vec<String> {
    let below = format!("{}/", folder.relative_path);
    let own = folder.metadata_id.iter();
    let inside = assets
        .values()
        .filter(|asset| folder.kind == "folder" && asset.relative_path.starts_with(&below))
        .filter_map(|asset| asset.metadata_id.as_ref());
    own.chain(inside).map(|id| uuid_key(id)).collect()
}

struct Transfer<'a> {
    state: &'a BackendState,
    from: Library,
    to: Library,
    /// UUIDs in the library the items go to.
    taken: HashMap<String, String>,
    tools: &'a Tools<'a>,
    is_stopped: &'a dyn Fn() -> bool,
    run_id: &'a str,
    report: &'a mut dyn FnMut(LibraryMoveProgress),
}

impl Transfer<'_> {
    /// `None` when it was stopped, which changes nothing.
    fn run(&mut self, wanted: &[Wanted]) -> CommandResult<Option<(LibraryMoveResult, Vec<Went>)>> {
        match self.run_steps(wanted) {
            Ok(done) => Ok(Some(done)),
            Err(Ended::Stopped) => Ok(None),
            Err(Ended::Failed(error)) => Err(error),
        }
    }

    fn run_steps(&mut self, wanted: &[Wanted]) -> Result<(LibraryMoveResult, Vec<Went>), Ended> {
        refuse_nested(&self.from, &self.to)?;
        let volumes = (
            RootVolume::read(&self.from.root),
            RootVolume::read(&self.to.root),
        );
        let planned = self.plan(wanted, &volumes)?;
        let mut trees = Vec::with_capacity(planned.len());
        for item in &planned {
            trees.push(Tree::read(
                &item.from,
                self.tools.downloads,
                self.is_stopped,
            )?);
        }
        let copies = self.copy_all(&planned, &trees)?;

        let _sidecar_writes = self.state.sidecar_write_guard();
        if (self.is_stopped)() {
            return Err(Ended::Stopped);
        }
        // Copying can take long, so everything is checked once more. Nothing in the app changes it from here on.
        let planned = self.plan(wanted, &volumes)?;
        let mut job = Job {
            state: self.state,
            from: &self.from,
            to: &self.to,
            volume: &volumes.1,
            tools: self.tools,
            copies: copies.as_ref(),
            trees: planned
                .iter()
                .map(|item| item.asset.id.as_str())
                .zip(trees.iter().enumerate())
                .collect(),
            inner: wanted
                .iter()
                .map(|item| (item.asset.id.as_str(), &item.inner))
                .collect(),
            result: LibraryMoveResult::default(),
            went: Vec::new(),
        };
        let begin = |library: &Library| {
            self.state
                .sightings()
                .begin_write(&library.id, &library.root.to_string_lossy())
        };
        let (from_guard, to_guard) = (begin(&self.from), begin(&self.to));
        let mut groups = planned
            .chunk_by(|one, two| (&one.folder, &one.to_folder) == (&two.folder, &two.to_folder));
        for group in groups.by_ref() {
            job.group(group, &to_guard);
            if job.result.error.is_some() {
                break;
            }
        }
        let Job {
            mut result, went, ..
        } = job;
        result
            .not_moved
            .extend(groups.flatten().map(|item: &Planned| item.asset.id.clone()));
        // Before the write guards go, so a refresh that overlapped the changes can't be applied.
        let mut inner = self
            .state
            .inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let ids: Vec<String> = result
            .moved
            .iter()
            .map(|item| item.asset_id.clone())
            .collect();
        let relatives = result
            .moved
            .iter()
            .map(|item| (item.asset_id.clone(), item.from.clone()))
            .collect();
        invalidate_completed_snapshot_targets(&mut inner, &self.from.id, &ids, &relatives);
        drop(inner);
        drop((from_guard, to_guard));
        Ok((result, went))
    }

    fn plan(
        &self,
        wanted: &[Wanted],
        volumes: &(RootVolume, RootVolume),
    ) -> CommandResult<Vec<Planned>> {
        let requests = wanted
            .iter()
            .map(|item| Request {
                to_name: item.asset.name.clone(),
                to_folder: item.to_folder.clone(),
                asset: item.asset.clone(),
            })
            .collect();
        let here = Place {
            root: &self.from.root,
            volume: &volumes.0,
        };
        let there = Place {
            root: &self.to.root,
            volume: &volumes.1,
        };
        let planned = asset_move::check(here, Some(there), requests)?;
        let new_paths: HashMap<&str, String> = planned
            .iter()
            .map(|item| (item.asset.id.as_str(), item.to_relative()))
            .collect();
        for item in wanted {
            let new_path = &new_paths[item.asset.id.as_str()];
            let used = item.inner.iter().find_map(|uuid| {
                // An entry at the item's own new place is one that a stopped move left there.
                self.taken.get(uuid).filter(|path| *path != new_path)
            });
            if let Some(path) = used {
                return Err(AppError {
                    details: Some(path.clone()),
                    ..refusal(
                        &item.asset,
                        "can't go there, because the other library already has an item with the same metadata ID. A backup or a copied folder can cause this",
                    )
                });
            }
        }
        Ok(planned)
    }

    /// Copies everything if one item is on another drive. `None` when all can simply be renamed.
    fn copy_all(&mut self, planned: &[Planned], trees: &[Tree]) -> Result<Option<Work>, Ended> {
        let Some(first) = planned.first() else {
            return Ok(None);
        };
        let target = |item: &Planned| checked_folder(&self.to.root, &item.to_folder);
        let mut is_other_drive = false;
        for item in planned {
            let folder = target(item)
                .map_err(|error| AppError::from(format!("The folder can't be used: {error}")))?;
            is_other_drive |= !(self.tools.same_drive)(&item.from, &folder);
        }
        if !is_other_drive {
            return Ok(None);
        }
        if let Some(link) = trees.iter().find_map(Tree::link) {
            return Err(AppError::at_path(
                "A folder that holds a link can't be moved to another drive",
                link,
            )
            .into());
        }
        let folder = target(first).map_err(AppError::from)?;
        let bytes: u64 = trees.iter().map(Tree::bytes).sum();
        if (self.tools.free_space)(&folder).is_some_and(|free| free < bytes) {
            return Err(AppError::at_path(
                "There is not enough free space on the other drive",
                &folder,
            )
            .into());
        }
        let work = Work::new(&folder, &self.state.move_work)?;
        let progress = |done_bytes, finishing| LibraryMoveProgress {
            run_id: self.run_id.to_string(),
            done_bytes,
            total_bytes: 2 * bytes,
            finishing,
        };
        let mut reported = Instant::now();
        (self.report)(progress(0, false));
        let mut meter = Meter {
            is_stopped: self.is_stopped,
            report: &mut |done| {
                if reported.elapsed() >= PROGRESS_PAUSE {
                    reported = Instant::now();
                    (self.report)(progress(done, false));
                }
            },
            done: 0,
        };
        for (number, (item, tree)) in planned.iter().zip(trees).enumerate() {
            copy_tree(&item.from, tree, &work.place(number), &mut meter)?;
        }
        (self.report)(progress(2 * bytes, true));
        Ok(Some(work))
    }
}

/// The last steps: tags, items, old tags.
struct Job<'a> {
    state: &'a BackendState,
    from: &'a Library,
    to: &'a Library,
    /// Of `to`.
    volume: &'a RootVolume,
    tools: &'a Tools<'a>,
    copies: Option<&'a Work>,
    /// What each item held when it was looked at or copied, and the number of its copy, by row ID.
    trees: HashMap<&'a str, (usize, &'a Tree)>,
    inner: HashMap<&'a str, &'a Vec<String>>,
    result: LibraryMoveResult,
    went: Vec<Went>,
}

/// Why an item is not only in its new place.
struct Failure {
    error: AppError,
    in_both: bool,
}

impl From<AppError> for Failure {
    fn from(error: AppError) -> Self {
        Self {
            error,
            in_both: false,
        }
    }
}

impl Job<'_> {
    /// Items from one folder to one other.
    fn group(&mut self, items: &[Planned], guard: &WriteGuard) {
        let Some(first) = items.first() else { return };
        let (folder, to_folder) = (&first.folder, &first.to_folder);
        let mut target = match self.prepare(items) {
            Ok(target) => target,
            Err(error) => return self.stop(items, error),
        };
        let now = || Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let written_at = now();
        let mut has_tags = false;
        for item in items {
            if let Some(entry) = &item.entry {
                let items = &mut target.manifest.items;
                items.insert(item.to_name.clone(), entry.clone());
                has_tags = true;
            }
        }
        if has_tags {
            target.manifest.updated_at.clone_from(&written_at);
            if let Err(details) = self.write(&self.to.root, to_folder, &target) {
                return self.stop(items, write_error(to_folder, details));
            }
        }

        let mut done = 0;
        let mut in_both = 0;
        for item in items {
            match self.bring(item) {
                Ok(()) => done += 1,
                Err(failure) => {
                    in_both = usize::from(failure.in_both);
                    self.add_error(failure.error);
                    break;
                }
            }
        }
        let (moved, rest) = items.split_at(done);
        let (both, rest) = rest.split_at(in_both);
        self.result.in_both.extend(both.iter().map(went_item));
        self.result
            .not_moved
            .extend(rest.iter().map(|item| item.asset.id.clone()));

        let entries = |items: &[Planned], is_new: bool| -> Vec<(String, Entry)> {
            items
                .iter()
                .filter_map(|item| {
                    let name = if is_new {
                        &item.to_name
                    } else {
                        &item.asset.name
                    };
                    Some((name.clone(), item.entry.clone()?))
                })
                .collect()
        };
        let back = entries(rest, true);
        if !back.is_empty() {
            if let Err(details) = self.take_out(&self.to.root, to_folder, &back, &now()) {
                self.add_error(write_error(to_folder, details));
                let left = back.iter().map(|(name, _)| item_path(to_folder, name));
                self.result.tags_left_there.extend(left);
            }
        }
        let gone = entries(moved, false);
        let mut old_left = false;
        if !gone.is_empty() {
            if let Err(details) = self.take_out(&self.from.root, folder, &gone, &now()) {
                old_left = true;
                self.result.old_entries_left = true;
                self.add_error(write_error(folder, details));
            }
        }
        self.finish(moved, &written_at, old_left, guard);
    }

    /// Renames the item into its place. On another drive that is its copy, and the original goes to the Trash.
    fn bring(&self, item: &Planned) -> Result<(), Failure> {
        checked_item(&self.from.root, &item.asset)?;
        let to = checked_folder(&self.to.root, &item.to_folder)
            .map_err(AppError::from)?
            .join(&item.to_name);
        let Some(copies) = self.copies else {
            return (self.tools.rename)(&item.from, &to)
                .map_err(|error| error.into_app_error(&item.from).into());
        };
        let Some((number, tree)) = self.trees.get(item.asset.id.as_str()) else {
            return Err(AppError::at_path(CHANGED, &item.from).into());
        };
        // Something new in a folder would go to the Trash without having been copied.
        let is_unchanged =
            Tree::read(&item.from, self.tools.downloads, &|| false).is_ok_and(|now| now == **tree);
        if !is_unchanged {
            return Err(AppError::at_path(CHANGED, &item.from).into());
        }
        let copy = copies.place(*number);
        (self.tools.rename)(&copy, &to).map_err(|error| error.into_app_error(&to))?;
        let Err(details) = (self.tools.trash)(&item.from) else {
            return Ok(());
        };
        let is_gone = fs::symlink_metadata(&item.from)
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound);
        if is_gone {
            // The system can report an error for an item it did move.
            return Ok(());
        }
        let error = AppError {
            details: Some(details),
            ..AppError::at_path(
                "The original could not be moved to Trash / Recycle Bin",
                &item.from,
            )
        };
        // Back into the working folder, which is deleted at the end.
        let in_both = (self.tools.rename)(&to, &copy).is_err();
        Err(Failure { error, in_both })
    }

    /// Reads both sidecars again: an earlier group may have changed one, or another program.
    fn prepare(&self, items: &[Planned]) -> CommandResult<Sidecar> {
        for library in [self.from, self.to] {
            if !self.state.has_library(&library.id, &library.root) {
                return Err(AppError::from("Library is no longer in the app"));
            }
        }
        let read = |root: &Path, folder: &str| {
            read_sidecar(root, folder).map_err(|details| AppError {
                details: Some(details),
                ..AppError::from("The folder's metadata can't be read, so tags can't move safely")
            })
        };
        let source = read(&self.from.root, &items[0].folder)?;
        let target = read(&self.to.root, &items[0].to_folder)?;
        let keys = by_fold(target.manifest.items.keys().cloned());
        for item in items {
            if source.manifest.items.get(&item.asset.name) != item.entry.as_ref() {
                return Err(AppError::at_path(CHANGED, &item.from));
            }
            let is_from_before = |key: &str| {
                key == item.to_name
                    && item.entry.is_some()
                    && target.manifest.items.get(key) == item.entry.as_ref()
            };
            if has_other(&keys, &item.to_name, is_from_before) {
                return Err(refusal_of_entry(&item.to_name));
            }
        }
        Ok(target)
    }

    fn write(&self, root: &Path, folder: &str, sidecar: &Sidecar) -> Result<(), String> {
        let path = checked_folder(root, folder)?.join(manifest::MANIFEST_NAME);
        let bytes = sidecar.manifest.serialize()?;
        (self.tools.write)(&path, sidecar.bytes.as_deref(), &bytes)
    }

    /// Removes entries that belong to an item elsewhere. A sync program may write in between, so it gets a second try.
    fn take_out(
        &self,
        root: &Path,
        folder: &str,
        entries: &[(String, Entry)],
        now: &str,
    ) -> Result<(), String> {
        let try_once = || {
            let mut sidecar = read_sidecar(root, folder)?;
            for (name, entry) in entries {
                // One that was changed meanwhile is not the one that belongs to the item elsewhere.
                if sidecar.manifest.items.get(name) != Some(entry) {
                    return Err("The tags in the folder changed meanwhile".into());
                }
                sidecar.manifest.items.remove(name);
            }
            sidecar.manifest.updated_at = now.to_string();
            self.write(root, folder, &sidecar)
        };
        try_once().or_else(|_| try_once())
    }

    /// Notes what moved, for the result, for the undo and for automatic cleanup in both libraries.
    fn finish(&mut self, moved: &[Planned], written_at: &str, old_left: bool, guard: &WriteGuard) {
        let mut ids = ItemIds::default();
        let mut records = BTreeMap::new();
        let mut gone: Vec<String> = Vec::new();
        for item in moved {
            let to = item.to_relative();
            let path = self.to.root.join(&to);
            let mut asset = item.asset.clone();
            asset.id = format!("path:{to}");
            asset.name.clone_from(&item.to_name);
            asset.relative_path = to;
            if let Ok(found) = fs::symlink_metadata(&path) {
                // Another drive can keep times less exactly.
                asset.modified_at = found.modified().ok().and_then(system_time_string);
            }
            let inner = self
                .inner
                .get(item.asset.id.as_str())
                .map(|inner| (*inner).clone())
                .unwrap_or_default();
            if let Some(entry) = &item.entry {
                let (device, id) = ids.device_and_id(&path);
                let uuid = uuid_key(&entry.id);
                records.insert(
                    uuid.clone(),
                    Some(Record {
                        folder: item.to_folder.clone(),
                        key: item.to_name.clone(),
                        kind: asset.kind.clone(),
                        size_bytes: asset.size_bytes,
                        modified_at: asset.modified_at.clone().filter(|_| asset.kind == "file"),
                        file_id: id.filter(|_| {
                            path.parent()
                                .is_some_and(|folder| self.volume.ids_are_lasting(folder, device))
                        }),
                        entry: entry.clone(),
                        sidecar_updated_at: written_at.to_string(),
                        missing_since: None,
                        displaced_since: None,
                        moving_to: None,
                        seen_here: true,
                        no_sidecar_since: None,
                    }),
                );
                // Cleanup still needs the record of an entry that is left.
                gone.extend((!old_left).then_some(uuid));
            }
            let own = item.entry.as_ref().map(|entry| uuid_key(&entry.id));
            gone.extend(inner.iter().filter(|id| Some(*id) != own.as_ref()).cloned());
            self.result.moved.push(went_item(item));
            self.went.push(Went {
                asset,
                home: item.folder.clone(),
                inner,
            });
        }
        // If either can't be saved, the next scan of that library notices by itself what came and what went.
        if !records.is_empty() {
            let _ = guard.finish_unit(records);
        }
        if !gone.is_empty() {
            let gone: Vec<&str> = gone.iter().map(String::as_str).collect();
            let root = self.from.root.to_string_lossy();
            let _ = self
                .state
                .sightings()
                .forget_all(&self.from.id, &root, &gone);
        }
    }

    fn stop(&mut self, items: &[Planned], error: AppError) {
        self.add_error(error);
        self.result
            .not_moved
            .extend(items.iter().map(|item| item.asset.id.clone()));
    }

    fn add_error(&mut self, error: AppError) {
        asset_move::add_error(&mut self.result.error, error);
    }
}

fn went_item(item: &Planned) -> WentItem {
    WentItem {
        asset_id: item.asset.id.clone(),
        from: item.asset.relative_path.clone(),
        to: item.to_relative(),
    }
}

#[tauri::command]
pub async fn list_move_folders(
    library_id: String,
    target_id: String,
    run_id: String,
    on_progress: Channel<ScanProgress>,
    state: State<'_, BackendState>,
) -> CommandResult<FoldersOutcome> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        list_move_folders_domain(
            &state,
            &library_id,
            &target_id,
            &run_id,
            &on_same_drive,
            |progress| {
                let _ = on_progress.send(progress);
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Reading the library failed: {error}")))?
}

/// `parent_id` is a row ID that `list_move_folders` returned with this listing ID, or one that this returned for it.
#[tauri::command]
pub async fn create_move_folder(
    library_id: String,
    listing_id: String,
    parent_id: String,
    name: String,
    state: State<'_, BackendState>,
) -> CommandResult<MoveFolder> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        create_move_folder_domain(&state, &library_id, &listing_id, &parent_id, &name)
    })
    .await
    .map_err(|error| AppError::from(format!("New folder task failed: {error}")))?
}

/// `folder_id` is a row ID that `list_move_folders` or `create_move_folder` returned with this listing ID.
#[tauri::command]
pub async fn move_to_library(
    library_id: String,
    asset_ids: Vec<String>,
    listing_id: String,
    folder_id: String,
    run_id: String,
    on_progress: Channel<LibraryMoveProgress>,
    state: State<'_, BackendState>,
) -> CommandResult<LibraryMoveOutcome> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        move_to_library_domain(
            &state,
            &library_id,
            &asset_ids,
            (&listing_id, &folder_id),
            &run_id,
            &DISK,
            &mut |progress| {
                let _ = on_progress.send(progress);
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Move task failed: {error}")))?
}

#[tauri::command]
pub async fn undo_library_move(
    library_id: String,
    undo_id: String,
    run_id: String,
    on_progress: Channel<LibraryMoveProgress>,
    state: State<'_, BackendState>,
) -> CommandResult<LibraryMoveOutcome> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        undo_library_move_domain(
            &state,
            &library_id,
            &undo_id,
            &run_id,
            &DISK,
            &mut |progress| {
                let _ = on_progress.send(progress);
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Undo task failed: {error}")))?
}

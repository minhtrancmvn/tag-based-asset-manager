//! Finds files with exactly the same contents, reading only files that share their size with another one.
//!
//! Reads only, by row ID, and holds no lock while it reads. Rules: `docs/design/find-duplicates.md`.
use super::asset_operations::{open_checked_file, reading_downloads, validate_fresh_target};
use super::*;
use sha2::{Digest, Sha256};
use std::io::Read;

/// Read of each file first. Most files that share only their size differ here.
pub(super) const BEGINNING: u64 = 64 * 1024;
/// Read of two files in turn while they are compared, and so the longest way to a stop.
pub(super) const STEP: usize = 1024 * 1024;
pub(super) const MAX_GROUPS: usize = 5_000;
/// Bytes between two progress messages.
const PROGRESS_STEP: u64 = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    /// The first part of every file that shares its size with another one.
    Beginnings,
    /// The files whose beginnings are equal, in full.
    Contents,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateProgress {
    pub search_id: String,
    pub stage: Stage,
    pub done_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub size_bytes: u64,
    /// Row IDs in the order of their paths, at least two. A chosen file comes first.
    pub asset_ids: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Duplicates {
    /// The groups that waste most first.
    pub groups: Vec<DuplicateGroup>,
    /// Groups beyond `MAX_GROUPS`.
    pub groups_left_out: usize,
    /// Not compared, because reading them would download them.
    pub online_only: usize,
    /// Not compared, because they changed since the scan or while they were read.
    pub changed: usize,
    /// Not compared, because they could not be read.
    pub unreadable: usize,
    /// Why the chosen file itself could not be compared. There is no group then.
    pub chosen_left_out: Option<Left>,
}

/// Why a file is not compared.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Left {
    OnlineOnly,
    Changed,
    Unreadable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DuplicatesOutcome {
    Found { result: Duplicates },
    Cancelled,
}

#[tauri::command]
pub async fn find_duplicates(
    library_id: String,
    folder_id: String,
    asset_id: Option<String>,
    search_id: String,
    on_progress: Channel<DuplicateProgress>,
    state: State<'_, BackendState>,
) -> CommandResult<DuplicatesOutcome> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        find_duplicates_domain(
            &state,
            &library_id,
            &folder_id,
            asset_id.as_deref(),
            &search_id,
            &reading_downloads,
            &mut |progress| {
                let _ = on_progress.send(progress);
            },
        )
    })
    .await
    .map_err(|error| AppError::from(format!("Duplicate search failed: {error}")))?
}

struct Candidate {
    id: String,
    relative: String,
    path: PathBuf,
    size: u64,
    modified: Option<String>,
}

/// The search was stopped.
struct Stopped;

/// Which of two compared files could not be read.
enum Side {
    First(Left),
    Second(Left),
}

/// Whether reading a file with these attributes would download it.
pub(super) type Downloads<'a> = &'a dyn Fn(&fs::Metadata) -> bool;

struct Search<'a> {
    root: PathBuf,
    downloads: Downloads<'a>,
    stop: &'a AtomicBool,
    report: &'a mut dyn FnMut(DuplicateProgress),
    progress: DuplicateProgress,
    reported: u64,
    /// The file whose copies are searched, or none for all groups.
    chosen: Option<&'a str>,
    found: Duplicates,
}

/// `folder_id` is the row of the folder to search, `path:.` for the whole library. With `chosen`, the row of a file in
/// it, only copies of that file are searched, and it comes first in the one group.
pub(super) fn find_duplicates_domain(
    state: &BackendState,
    library_id: &str,
    folder_id: &str,
    chosen: Option<&str>,
    search_id: &str,
    downloads: Downloads,
    report: &mut dyn FnMut(DuplicateProgress),
) -> CommandResult<DuplicatesOutcome> {
    let stop = Arc::new(AtomicBool::new(false));
    let key = (library_id.to_string(), search_id.to_string());
    let (root, by_size) = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| AppError::from("Library state unavailable"))?;
        let root = approved_edit_root(&inner, library_id)?;
        let snapshot = inner
            .scan_snapshots
            .get(library_id)
            .filter(|snapshot| snapshot.root == root)
            .ok_or_else(|| AppError::from("Scan library before searching for duplicates"))?;
        let by_size = candidates(snapshot, &root, folder_id, chosen)?;
        inner.scan_cancellations.insert(key.clone(), stop.clone());
        (root, by_size)
    };
    let mut search = Search {
        root,
        downloads,
        stop: &stop,
        report,
        progress: DuplicateProgress {
            search_id: search_id.to_string(),
            stage: Stage::Beginnings,
            done_bytes: 0,
            total_bytes: 0,
        },
        reported: 0,
        chosen,
        found: Duplicates::default(),
    };
    let finished = search.run(by_size);
    let found = search.found;
    let mut inner = state.inner.lock().unwrap_or_else(PoisonError::into_inner);
    if inner
        .scan_cancellations
        .get(&key)
        .is_some_and(|current| Arc::ptr_eq(current, &stop))
    {
        inner.scan_cancellations.remove(&key);
    }
    Ok(match finished {
        Ok(()) => DuplicatesOutcome::Found { result: found },
        Err(Stopped) => DuplicatesOutcome::Cancelled,
    })
}

/// The files of the last scan that share their size with another file in the folder, by size. With `chosen`, only those
/// of its size, itself first.
fn candidates(
    snapshot: &EditSnapshot,
    root: &Path,
    folder_id: &str,
    chosen: Option<&str>,
) -> CommandResult<BTreeMap<u64, Vec<Candidate>>> {
    let inside = if folder_id == "path:." {
        String::new()
    } else {
        let folder = snapshot
            .assets
            .get(folder_id)
            .filter(|asset| asset.kind == "folder" && asset.status != "missing")
            .ok_or_else(|| AppError::from("This folder is not in the library anymore"))?;
        format!("{}/", folder.relative_path)
    };
    let mut by_size: BTreeMap<u64, Vec<Candidate>> = BTreeMap::new();
    for asset in snapshot.assets.values() {
        let Some(size) = asset.size_bytes.filter(|size| *size > 0) else {
            continue;
        };
        let relative = Path::new(&asset.relative_path);
        let is_plain = relative
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)));
        if asset.kind != "file"
            || asset.status == "missing"
            || asset.metadata_state == "blocked"
            || !asset.relative_path.starts_with(&inside)
            || !is_plain
        {
            continue;
        }
        by_size.entry(size).or_default().push(Candidate {
            id: asset.id.clone(),
            relative: asset.relative_path.clone(),
            path: root.join(relative),
            size,
            modified: asset.modified_at.clone(),
        });
    }
    if let Some(id) = chosen {
        by_size.retain(|_, files| files.iter().any(|file| file.id == id));
        if by_size.is_empty() {
            return Err("This file can't be compared. Rescan the library and try again".into());
        }
    }
    by_size.retain(|_, files| files.len() > 1);
    for files in by_size.values_mut() {
        let is_other = |file: &Candidate| Some(file.id.as_str()) != chosen;
        files.sort_by(|a, b| (is_other(a), &a.relative).cmp(&(is_other(b), &b.relative)));
    }
    Ok(by_size)
}

impl Search<'_> {
    fn run(&mut self, by_size: BTreeMap<u64, Vec<Candidate>>) -> Result<(), Stopped> {
        let files = by_size.values().flatten();
        self.begin(
            Stage::Beginnings,
            files.map(|file| file.size.min(BEGINNING)).sum(),
        );
        let mut same = Vec::new();
        let mut alike = Vec::new();
        for (size, files) in by_size {
            let mut by_beginning: BTreeMap<[u8; 32], Vec<Candidate>> = BTreeMap::new();
            for file in files {
                self.check_stop()?;
                match self.beginning(&file) {
                    Ok(sum) => by_beginning.entry(sum).or_default().push(file),
                    Err(left) if self.is_chosen(&file) => {
                        self.found.chosen_left_out = Some(left);
                        return Ok(());
                    }
                    Err(left) => self.leave(left),
                }
                self.advance(size.min(BEGINNING));
            }
            let groups = by_beginning.into_values().filter(|files| {
                files.len() > 1 && (self.chosen.is_none() || self.is_chosen(&files[0]))
            });
            // A small file was read completely.
            if size <= BEGINNING {
                same.extend(groups);
            } else {
                alike.extend(groups);
            }
        }

        let bytes = |files: &Vec<Candidate>| 2 * files[0].size * (files.len() as u64 - 1);
        self.begin(Stage::Contents, alike.iter().map(bytes).sum());
        for files in alike {
            if self.chosen.is_some() {
                same.push(self.compare_with_first(files)?);
            } else {
                same.extend(self.compare_all(files)?);
            }
        }
        self.check_stop()?;

        let mut ids = crate::file_id::ItemIds::default();
        let mut groups: Vec<DuplicateGroup> = same
            .into_iter()
            .filter_map(|files| group(files, &mut ids))
            .collect();
        let wasted = |group: &DuplicateGroup| group.size_bytes * (group.asset_ids.len() as u64 - 1);
        groups.sort_by(|a, b| {
            wasted(b)
                .cmp(&wasted(a))
                .then_with(|| a.asset_ids.cmp(&b.asset_ids))
        });
        self.found.groups_left_out = groups.len().saturating_sub(MAX_GROUPS);
        groups.truncate(MAX_GROUPS);
        self.found.groups = groups;
        Ok(())
    }

    /// Splits files of the same size into groups with the same contents. Two files are open at a time.
    fn compare_all(&mut self, files: Vec<Candidate>) -> Result<Vec<Vec<Candidate>>, Stopped> {
        let mut groups: Vec<Vec<Candidate>> = Vec::new();
        'files: for (index, file) in files.into_iter().enumerate() {
            let before = self.progress.done_bytes;
            let cost = if index == 0 { 0 } else { 2 * file.size };
            let mut place = 0;
            while place < groups.len() {
                let limit = before + cost;
                let result = self.same_contents(&groups[place][0], &file, limit)?;
                let first = match &result {
                    Err(Side::First(left)) => Err(*left),
                    _ => self.unchanged(&groups[place][0]),
                };
                if let Err(left) = first {
                    // The others of the group were equal to it before it changed, so the next one stands for them.
                    self.leave(left);
                    groups[place].remove(0);
                    if groups[place].is_empty() {
                        groups.remove(place);
                    }
                    continue;
                }
                match (result, self.unchanged(&file)) {
                    (_, Err(left)) | (Err(Side::First(left) | Side::Second(left)), _) => {
                        self.leave(left);
                        self.finish(before + cost);
                        continue 'files;
                    }
                    (Ok(true), Ok(())) => {
                        groups[place].push(file);
                        self.finish(before + cost);
                        continue 'files;
                    }
                    (Ok(false), Ok(())) => place += 1,
                }
            }
            self.finish(before + cost);
            groups.push(vec![file]);
        }
        groups.retain(|files| files.len() > 1);
        Ok(groups)
    }

    /// The first file and those with its contents. The others are not compared with each other.
    fn compare_with_first(&mut self, files: Vec<Candidate>) -> Result<Vec<Candidate>, Stopped> {
        let mut others = files.into_iter();
        let mut same: Vec<Candidate> = others.next().into_iter().collect();
        for file in others {
            let limit = self.progress.done_bytes + 2 * file.size;
            let result = self.same_contents(&same[0], &file, limit)?;
            let first = match &result {
                Err(Side::First(left)) => Err(*left),
                _ => self.unchanged(&same[0]),
            };
            if let Err(left) = first {
                self.found.chosen_left_out = Some(left);
                return Ok(Vec::new());
            }
            match (result, self.unchanged(&file)) {
                (_, Err(left)) | (Err(Side::First(left) | Side::Second(left)), _) => {
                    self.leave(left);
                }
                (Ok(true), Ok(())) => same.push(file),
                (Ok(false), Ok(())) => {}
            }
            self.finish(limit);
        }
        Ok(same)
    }

    /// Stops at the first difference. Progress goes up to `limit` at most, however many files it takes.
    fn same_contents(
        &mut self,
        a: &Candidate,
        b: &Candidate,
        limit: u64,
    ) -> Result<Result<bool, Side>, Stopped> {
        let mut a = match self.open(a) {
            Ok(file) => file,
            Err(left) => return Ok(Err(Side::First(left))),
        };
        let mut b = match self.open(b) {
            Ok(file) => file,
            Err(left) => return Ok(Err(Side::Second(left))),
        };
        let mut first = vec![0; STEP];
        let mut second = vec![0; STEP];
        loop {
            self.check_stop()?;
            let Ok(n) = fill(&mut a, &mut first) else {
                return Ok(Err(Side::First(Left::Unreadable)));
            };
            let Ok(m) = fill(&mut b, &mut second) else {
                return Ok(Err(Side::Second(Left::Unreadable)));
            };
            if n != m || first[..n] != second[..m] {
                return Ok(Ok(false));
            }
            if n == 0 {
                return Ok(Ok(true));
            }
            let step = (2 * n as u64).min(limit.saturating_sub(self.progress.done_bytes));
            self.advance(step);
        }
    }

    /// A checksum of the first `BEGINNING` bytes.
    fn beginning(&self, file: &Candidate) -> Result<[u8; 32], Left> {
        let mut bytes = Vec::new();
        let expected = file.size.min(BEGINNING);
        self.open(file)?
            .take(BEGINNING)
            .read_to_end(&mut bytes)
            .map_err(|_| Left::Unreadable)?;
        self.unchanged(file)?;
        if bytes.len() as u64 != expected {
            return Err(Left::Changed);
        }
        Ok(Sha256::digest(&bytes).into())
    }

    fn open(&self, file: &Candidate) -> Result<fs::File, Left> {
        self.unchanged(file)?;
        open_checked_file(&self.root, &file.path, file.size).map_err(|_| Left::Unreadable)
    }

    /// The file is still the one the scan saw, and reading it downloads nothing. Doesn't open it.
    fn unchanged(&self, file: &Candidate) -> Result<(), Left> {
        validate_fresh_target(&self.root, &file.path).map_err(|_| Left::Changed)?;
        let metadata = fs::symlink_metadata(&file.path).map_err(|_| Left::Changed)?;
        let modified = metadata.modified().ok().and_then(system_time_string);
        if !metadata.is_file() || metadata.len() != file.size || modified != file.modified {
            return Err(Left::Changed);
        }
        if (self.downloads)(&metadata) {
            return Err(Left::OnlineOnly);
        }
        Ok(())
    }

    fn is_chosen(&self, file: &Candidate) -> bool {
        self.chosen == Some(file.id.as_str())
    }

    fn leave(&mut self, left: Left) {
        *match left {
            Left::OnlineOnly => &mut self.found.online_only,
            Left::Changed => &mut self.found.changed,
            Left::Unreadable => &mut self.found.unreadable,
        } += 1;
    }

    fn check_stop(&self) -> Result<(), Stopped> {
        if self.stop.load(Ordering::Relaxed) {
            return Err(Stopped);
        }
        Ok(())
    }

    fn begin(&mut self, stage: Stage, total_bytes: u64) {
        self.progress.stage = stage;
        self.progress.done_bytes = 0;
        self.progress.total_bytes = total_bytes;
        self.reported = 0;
        (self.report)(self.progress.clone());
    }

    fn advance(&mut self, bytes: u64) {
        self.finish(self.progress.done_bytes + bytes);
    }

    fn finish(&mut self, done_bytes: u64) {
        self.progress.done_bytes = done_bytes;
        if done_bytes >= self.reported + PROGRESS_STEP {
            self.reported = done_bytes;
            (self.report)(self.progress.clone());
        }
    }
}

/// Reads until the buffer is full or the file ends.
fn fill(file: &mut fs::File, buffer: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buffer.len() {
        match file.read(&mut buffer[filled..]) {
            Ok(0) => break,
            Ok(count) => filled += count,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
    Ok(filled)
}

/// Two names of one file on disk count once, because deleting one of them frees nothing.
fn group(files: Vec<Candidate>, ids: &mut crate::file_id::ItemIds) -> Option<DuplicateGroup> {
    let mut seen = HashSet::new();
    let size_bytes = files.first()?.size;
    let asset_ids: Vec<String> = files
        .into_iter()
        .filter(|file| match ids.device_and_id(&file.path) {
            (device, Some(id)) if id.0 != 0 => seen.insert((device, id)),
            _ => true,
        })
        .map(|file| file.id)
        .collect();
    (asset_ids.len() > 1).then_some(DuplicateGroup {
        size_bytes,
        asset_ids,
    })
}

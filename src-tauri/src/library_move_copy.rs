//! Copies for a move to another drive and for files dropped on the app (`drop_add.rs`): into a hidden working folder beside their destination, compared with the
//! originals byte by byte. Rules: `docs/design/move-library.md`.
//!
//! Nothing here changes an original. Whatever ends a move, the working folder goes with everything still in it.

use super::duplicates::{Downloads, STEP};
use super::{reject_reparse_or_symlink, AppError, CommandResult};
use crate::app_data_file::AppDataFile;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

/// A scan ignores names that start like the app's own temporary files.
pub(super) const WORK_PREFIX: &str = ".asset-tags.tmp-move-";

/// Why a copy ended early.
#[derive(Debug)]
pub(super) enum Ended {
    Stopped,
    Failed(AppError),
}

impl From<AppError> for Ended {
    fn from(error: AppError) -> Self {
        Self::Failed(error)
    }
}

pub(super) fn failed(message: &str, path: &Path, error: impl ToString) -> AppError {
    AppError {
        details: Some(error.to_string()),
        ..AppError::at_path(message, path)
    }
}

const UNREADABLE: &str = "The item can't be read";
const NOT_COPIED: &str = "The item could not be copied";

/// What an item to move holds: itself, or everything in it. Two looks at an unchanged item are equal.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Tree {
    /// A folder comes before what is in it. An item's own path is empty.
    parts: Vec<Part>,
    link: Option<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Part {
    relative: PathBuf,
    /// Size and time of a file. A folder's own time changes too easily to say anything.
    file: Option<(u64, Option<SystemTime>)>,
}

impl Tree {
    /// Reads names and attributes only. Refuses what is only in the cloud: moving it could start a download that
    /// can't be shown or stopped.
    pub(super) fn read(
        item: &Path,
        downloads: Downloads,
        is_stopped: &dyn Fn() -> bool,
    ) -> Result<Self, Ended> {
        let mut tree = Self {
            parts: Vec::new(),
            link: None,
        };
        tree.add(item, PathBuf::new(), downloads, is_stopped)?;
        Ok(tree)
    }

    fn add(
        &mut self,
        item: &Path,
        relative: PathBuf,
        downloads: Downloads,
        is_stopped: &dyn Fn() -> bool,
    ) -> Result<(), Ended> {
        if is_stopped() {
            return Err(Ended::Stopped);
        }
        // `join` with nothing would add a separator to a file's path.
        let path = path_in(item, &relative);
        let unreadable = |error: io::Error| failed(UNREADABLE, &path, error);
        let found = fs::symlink_metadata(&path).map_err(unreadable)?;
        if downloads(&found) {
            return Err(AppError::at_path(
                "The item is only in the cloud. Download it first, then try again",
                &path,
            )
            .into());
        }
        let is_plain = reject_reparse_or_symlink(&found).is_ok();
        if is_plain && found.is_file() {
            self.parts.push(Part {
                relative,
                file: Some((found.len(), found.modified().ok())),
            });
            return Ok(());
        }
        if !is_plain || !found.is_dir() {
            self.link.get_or_insert(path);
            // Kept in the list, so that a link that appears later counts as a change.
            self.parts.push(Part {
                relative,
                file: None,
            });
            return Ok(());
        }
        let mut names = fs::read_dir(&path)
            .and_then(|items| {
                items
                    .map(|item| item.map(|item| item.file_name()))
                    .collect::<io::Result<Vec<_>>>()
            })
            .map_err(unreadable)?;
        names.sort();
        self.parts.push(Part {
            relative: relative.clone(),
            file: None,
        });
        for name in &names {
            let text = name.to_str();
            // Finder writes this whenever it shows the folder. On exFAT and FAT drives macOS keeps the extended
            // attributes of `x` in `._x`, and copies them with `x`.
            let is_companion = cfg!(target_os = "macos")
                && text
                    .and_then(|name| name.strip_prefix("._"))
                    .is_some_and(|main| names.iter().any(|name| name == main));
            if text == Some(".DS_Store") || is_companion {
                continue;
            }
            self.add(item, relative.join(name), downloads, is_stopped)?;
        }
        Ok(())
    }

    /// A link, or something else that is neither a file nor a folder.
    pub(super) fn link(&self) -> Option<&Path> {
        self.link.as_deref()
    }

    /// Relative paths of the files. A file's own is empty.
    pub(super) fn files(&self) -> impl Iterator<Item = &Path> {
        self.parts
            .iter()
            .filter(|part| part.file.is_some())
            .map(|part| part.relative.as_path())
    }

    pub(super) fn bytes(&self) -> u64 {
        self.parts
            .iter()
            .filter_map(|part| part.file.map(|(size, _)| size))
            .sum()
    }
}

pub(super) fn path_in(item: &Path, relative: &Path) -> PathBuf {
    if relative.as_os_str().is_empty() {
        item.to_path_buf()
    } else {
        item.join(relative)
    }
}

/// The working folders in use, so that the next start can delete the ones a crash left behind.
#[derive(Clone)]
pub(crate) struct WorkNotes {
    file: AppDataFile,
    /// One change at a time.
    lock: Arc<Mutex<()>>,
}

impl WorkNotes {
    pub(super) fn new(app_data: &Path) -> Self {
        Self {
            file: AppDataFile::new(app_data, "library-moves.json"),
            lock: Arc::default(),
        }
    }

    fn read(&self) -> Vec<String> {
        let bytes = self.file.read();
        bytes
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn change(&self, change: impl FnOnce(&mut Vec<String>)) -> Result<(), String> {
        let _one_at_a_time = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let before = self.read();
        let mut after = before.clone();
        change(&mut after);
        if after == before {
            return Ok(());
        }
        let bytes = serde_json::to_vec(&after).map_err(|error| error.to_string())?;
        self.file.save(&bytes)
    }

    /// Deletes what earlier runs left. A folder on a drive that isn't connected waits for a later start.
    pub(super) fn sweep(&self) {
        for note in self.read() {
            if delete_work(Path::new(&note)) {
                let _ = self.change(|notes| notes.retain(|other| *other != note));
            }
        }
    }
}

/// Whether the working folder is gone. Only a real folder with the app's own name is ever deleted.
fn delete_work(path: &Path) -> bool {
    let is_ours = path.is_absolute()
        && path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with(WORK_PREFIX));
    if !is_ours {
        return true;
    }
    match fs::symlink_metadata(path) {
        Ok(found) if reject_reparse_or_symlink(&found).is_ok() && found.is_dir() => {
            fs::remove_dir_all(path).is_ok()
        }
        Ok(_) => true,
        Err(error) => {
            error.kind() == io::ErrorKind::NotFound && path.parent().is_some_and(Path::is_dir)
        }
    }
}

/// A working folder. Dropping it deletes the copies that are still in it.
pub(super) struct Work {
    dir: PathBuf,
    notes: WorkNotes,
}

impl Work {
    pub(super) fn new(folder: &Path, notes: &WorkNotes) -> CommandResult<Self> {
        let dir = folder.join(format!("{WORK_PREFIX}{}", uuid::Uuid::new_v4()));
        let text = dir
            .to_str()
            .ok_or_else(|| AppError::at_path("The path is not valid Unicode", folder))?;
        notes
            .change(|notes| notes.push(text.to_string()))
            .map_err(|error| {
                failed(
                    "The app could not save its notes, so nothing was changed",
                    folder,
                    error,
                )
            })?;
        let work = Self {
            notes: notes.clone(),
            dir,
        };
        fs::create_dir(&work.dir).map_err(|error| failed(NOT_COPIED, folder, error))?;
        Ok(work)
    }

    /// Where the copy of the item with this number is.
    pub(super) fn place(&self, number: usize) -> PathBuf {
        self.dir.join(number.to_string())
    }
}

impl Drop for Work {
    fn drop(&mut self) {
        if delete_work(&self.dir) {
            let text = self.dir.to_string_lossy();
            let _ = self
                .notes
                .change(|notes| notes.retain(|other| *other != text));
        }
    }
}

/// Counts every byte twice: once copied, once compared.
pub(super) struct Meter<'a> {
    pub(super) is_stopped: &'a dyn Fn() -> bool,
    pub(super) report: &'a mut dyn FnMut(u64),
    pub(super) done: u64,
}

impl Meter<'_> {
    pub(super) fn advance(&mut self, bytes: u64) -> Result<(), Ended> {
        self.done += bytes;
        (self.report)(self.done);
        if (self.is_stopped)() {
            return Err(Ended::Stopped);
        }
        Ok(())
    }
}

/// Copies `tree`, read from `item`, to the free path `to` and compares the two.
pub(super) fn copy_tree(
    item: &Path,
    tree: &Tree,
    to: &Path,
    meter: &mut Meter,
) -> Result<(), Ended> {
    for part in &tree.parts {
        let (source, target) = (path_in(item, &part.relative), path_in(to, &part.relative));
        let Some((size, modified)) = part.file else {
            fs::create_dir(&target).map_err(|error| failed(NOT_COPIED, &source, error))?;
            continue;
        };
        meter.advance(0)?;
        copy_file(&source, &target, size, meter)?;
        let unchanged = fs::symlink_metadata(&source)
            .is_ok_and(|now| now.is_file() && now.len() == size && now.modified().ok() == modified);
        if !unchanged {
            return Err(AppError::at_path("The item changed while it was copied", &source).into());
        }
        compare(&source, &target, meter)?;
    }
    // What is written into a folder changes its time.
    for part in tree.parts.iter().rev().filter(|part| part.file.is_none()) {
        let (source, target) = (path_in(item, &part.relative), path_in(to, &part.relative));
        copy_attributes(&source, &target).map_err(|error| failed(NOT_COPIED, &source, error))?;
        copy_folder_times(&source, &target);
    }
    Ok(())
}

fn compare(source: &Path, copy: &Path, meter: &mut Meter) -> Result<(), Ended> {
    let open = |path: &Path| fs::File::open(path).map_err(|error| failed(UNREADABLE, path, error));
    let (mut one, mut two) = (open(source)?, open(copy)?);
    let (mut left, mut right) = (vec![0; STEP], vec![0; STEP]);
    loop {
        let read = |file: &mut fs::File, buffer: &mut [u8], path: &Path| {
            fill(file, buffer).map_err(|error| failed(UNREADABLE, path, error))
        };
        let count = read(&mut one, &mut left, source)?;
        if count != read(&mut two, &mut right, copy)? || left[..count] != right[..count] {
            return Err(AppError::at_path(
                "The copy is not the same as the original, so it was not used",
                source,
            )
            .into());
        }
        if count == 0 {
            return Ok(());
        }
        meter.advance(count as u64)?;
    }
}

/// Reads until the buffer is full or the file ends.
pub(super) fn fill(file: &mut impl Read, buffer: &mut [u8]) -> io::Result<usize> {
    let mut filled = 0;
    while filled < buffer.len() {
        match file.read(&mut buffer[filled..]) {
            Ok(0) => break,
            Ok(count) => filled += count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
    Ok(filled)
}

/// Contents, extended attributes, access rights and times. Ownership and Finder's lock stay behind: a locked copy could
/// not be moved to its place.
#[cfg(not(windows))]
fn copy_file(source: &Path, target: &Path, _size: u64, meter: &mut Meter) -> Result<(), Ended> {
    use std::io::Write;
    let wrong = |error: io::Error| failed(NOT_COPIED, source, error);
    let mut from = fs::File::open(source).map_err(|error| failed(UNREADABLE, source, error))?;
    let mut to = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(wrong)?;
    let mut buffer = vec![0; STEP];
    loop {
        let count =
            fill(&mut from, &mut buffer).map_err(|error| failed(UNREADABLE, source, error))?;
        if count == 0 {
            break;
        }
        to.write_all(&buffer[..count]).map_err(wrong)?;
        meter.advance(count as u64)?;
    }
    copy_attributes(source, target).map_err(wrong)?;
    let found = from.metadata().map_err(wrong)?;
    // Drives without access rights refuse this, and don't need it.
    let _ = to.set_permissions(found.permissions());
    set_times(&to, &found).map_err(wrong)?;
    to.sync_all().map_err(wrong)?;
    Ok(())
}

/// The system copies attributes and other streams too, for example the mark of a file from the internet.
#[cfg(windows)]
fn copy_file(source: &Path, target: &Path, size: u64, meter: &mut Meter) -> Result<(), Ended> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Storage::FileSystem::{
        CopyFileExW, COPY_FILE_FAIL_IF_EXISTS, LPPROGRESS_ROUTINE_CALLBACK_REASON,
    };

    const CONTINUE: u32 = 0;
    const CANCEL: u32 = 1;

    struct Watch<'m, 'a> {
        meter: &'m mut Meter<'a>,
        size: u64,
        seen: u64,
        stopped: bool,
    }

    unsafe extern "system" fn on_progress(
        _total: i64,
        transferred: i64,
        _stream_size: i64,
        _stream_transferred: i64,
        _stream: u32,
        _reason: LPPROGRESS_ROUTINE_CALLBACK_REASON,
        _source: HANDLE,
        _target: HANDLE,
        data: *const c_void,
    ) -> u32 {
        // SAFETY: `data` is the `Watch` below, which outlives the call and is used by nothing else during it.
        let watch = unsafe { &mut *data.cast_mut().cast::<Watch>() };
        // Other streams count too, but are not in the total.
        let now = u64::try_from(transferred).unwrap_or(0).min(watch.size);
        let more = now.saturating_sub(watch.seen);
        watch.seen += more;
        if watch.meter.advance(more).is_err() {
            watch.stopped = true;
            return CANCEL;
        }
        CONTINUE
    }

    let text =
        |path: &Path| -> Vec<u16> { path.as_os_str().encode_wide().chain(Some(0)).collect() };
    let (from, to) = (text(source), text(target));
    let mut watch = Watch {
        meter,
        size,
        seen: 0,
        stopped: false,
    };
    // SAFETY: both strings end in a zero and outlive the call, like `watch`.
    let copied = unsafe {
        CopyFileExW(
            from.as_ptr(),
            to.as_ptr(),
            Some(on_progress),
            (&raw mut watch).cast_const().cast(),
            std::ptr::null_mut(),
            COPY_FILE_FAIL_IF_EXISTS,
        )
    } != 0;
    let error = io::Error::last_os_error();
    let Watch {
        meter,
        seen,
        stopped,
        ..
    } = watch;
    if stopped {
        return Err(Ended::Stopped);
    }
    if !copied {
        return Err(failed(NOT_COPIED, source, error).into());
    }
    // A read-only copy can't be opened for this; the original is still there.
    if let Ok(file) = fs::OpenOptions::new().write(true).open(target) {
        let _ = file.sync_all();
    }
    meter.advance(size.saturating_sub(seen))
}

#[cfg(target_os = "macos")]
fn copy_attributes(source: &Path, target: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let text = |path: &Path| std::ffi::CString::new(path.as_os_str().as_bytes());
    let (from, to) = (text(source)?, text(target)?);
    // SAFETY: both are valid strings that end in a zero byte and outlive the call. No state is needed.
    let answer = unsafe {
        libc::copyfile(
            from.as_ptr(),
            to.as_ptr(),
            std::ptr::null_mut(),
            libc::COPYFILE_XATTR | libc::COPYFILE_NOFOLLOW,
        )
    };
    if answer == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(target_os = "macos"))]
fn copy_attributes(_source: &Path, _target: &Path) -> io::Result<()> {
    Ok(())
}

#[cfg(not(windows))]
fn set_times(to: &fs::File, found: &fs::Metadata) -> io::Result<()> {
    #[cfg(target_os = "macos")]
    if let Ok(created) = found.created() {
        use std::os::macos::fs::FileTimesExt;
        // Not every drive keeps it.
        let _ = to.set_times(fs::FileTimes::new().set_created(created));
    }
    to.set_modified(found.modified()?)
}

/// Best effort: a folder's time is not worth a failed move.
fn copy_folder_times(source: &Path, target: &Path) {
    let Ok(found) = fs::symlink_metadata(source) else {
        return;
    };
    #[cfg(not(windows))]
    if let Ok(folder) = fs::File::open(target) {
        let _ = set_times(&folder, &found);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::{FileTimesExt, OpenOptionsExt};
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_BACKUP_SEMANTICS, FILE_WRITE_ATTRIBUTES,
        };
        let folder = fs::OpenOptions::new()
            .access_mode(FILE_WRITE_ATTRIBUTES)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .open(target);
        if let (Ok(folder), Ok(modified), Ok(created)) = (folder, found.modified(), found.created())
        {
            let times = fs::FileTimes::new().set_modified(modified);
            let _ = folder.set_times(times.set_created(created));
        }
    }
}

/// `None` when the system doesn't say.
pub(super) fn free_space(folder: &Path) -> Option<u64> {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        let path = std::ffi::CString::new(folder.as_os_str().as_bytes()).ok()?;
        let mut stats = std::mem::MaybeUninit::<libc::statfs>::uninit();
        // SAFETY: `path` ends in a zero byte and `stats` is valid for writes.
        if unsafe { libc::statfs(path.as_ptr(), stats.as_mut_ptr()) } != 0 {
            return None;
        }
        // SAFETY: `statfs` returned 0, so it filled `stats`.
        let stats = unsafe { stats.assume_init() };
        stats.f_bavail.checked_mul(u64::from(stats.f_bsize))
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let path: Vec<u16> = folder.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut free = 0;
        // SAFETY: `path` ends in a zero and `free` is valid for writes; the others may be null.
        let answered = unsafe {
            GetDiskFreeSpaceExW(
                path.as_ptr(),
                &raw mut free,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        (answered != 0).then_some(free)
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = folder;
        None
    }
}

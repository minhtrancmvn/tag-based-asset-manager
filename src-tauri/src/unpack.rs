//! Unpacks ZIP files on their way into the library (`drop_add.rs`). Rules: `docs/design/unpack-zip.md`.
//!
//! A ZIP is untrusted input. `Plan::read` reads its table of contents and refuses the whole ZIP when anything in it
//! can't be unpacked safely. `Plan::write` creates every file new, inside a place that is hidden until the end.

use super::asset_move::{check_name, fold};
use super::duplicates::STEP;
use super::library_move_copy::{failed, fill, path_in, Ended, Meter};
use super::{manifest, AppError};
use crate::manifest::Manifest;
use crate::model_mesh::{zip_entry_count, MAX_ZIP_ENTRIES};
use crate::sightings::uuid_key;
use chrono::{Local, NaiveDate, TimeZone};
use flate2::Crc;
use std::cell::Cell;
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::SystemTime;
use zip::{CompressionMethod, ZipArchive};

/// What may be read of a ZIP for its table of contents. 10,000 entries with ordinary names need about 2 MiB.
const MAX_CONTENTS_BYTES: u64 = 64 * 1024 * 1024;
/// All tag files of one ZIP together. They are read into memory.
const MAX_TAG_BYTES: u64 = 64 * 1024 * 1024;
/// A path inside a ZIP. macOS takes at most 1,024 bytes for a whole path.
pub(super) const MAX_PATH_BYTES: usize = 1_000;
/// Far above any drive, and small enough to count twice.
const MAX_BYTES: u64 = 1 << 60;

pub(super) const DAMAGED: &str = "it is damaged, or only one part of a ZIP file";
const SAME_NAMES: &str = "two items in it have the same name";
pub(super) const TOO_MANY: &str = "it holds more than 10,000 files and folders";
const CHANGED: &str = "it changed in the meantime";

pub(super) type Archive = ZipArchive<Capped<BufReader<fs::File>>>;
/// Size and time of the ZIP.
type Stamp = (u64, Option<SystemTime>);

/// Why a ZIP isn't unpacked, or why nobody waits for the answer any more.
pub(super) enum Refused {
    Stopped,
    /// Follows "because".
    Reason(String),
}

impl From<&str> for Refused {
    fn from(reason: &str) -> Self {
        Self::Reason(reason.to_string())
    }
}

/// What a ZIP becomes. Two looks at an unchanged ZIP are equal.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Plan {
    zip: PathBuf,
    stamp: Stamp,
    /// The path in the ZIP of the only item to unpack, or none for everything.
    inside: Option<String>,
    /// The name of the one item in it, or the ZIP's own without `.zip`.
    pub(super) name: String,
    pub(super) is_folder: bool,
    /// A folder comes before what is in it. The result's own path is empty.
    parts: Vec<Part>,
    /// UUIDs in its tag files.
    pub(super) uuids: Vec<String>,
}

#[derive(Debug, PartialEq, Eq)]
struct Part {
    relative: PathBuf,
    /// None for a folder.
    file: Option<Packed>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Packed {
    index: usize,
    size: u64,
    checksum: u32,
    modified: Option<SystemTime>,
}

pub(super) fn is_zip(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("zip"))
}

impl Plan {
    /// `inside` is the path in the ZIP of the only item to unpack, as `zip_contents` lists it.
    pub(super) fn read(
        zip: &Path,
        inside: Option<&str>,
        is_stopped: &dyn Fn() -> bool,
    ) -> Result<Self, Refused> {
        open(zip, inside, is_stopped).map(|(_, plan)| plan)
    }

    pub(super) fn files(&self) -> usize {
        self.parts.iter().filter(|part| part.file.is_some()).count()
    }

    pub(super) fn bytes(&self) -> u64 {
        self.parts
            .iter()
            .filter_map(|part| part.file.map(|file| file.size))
            .sum()
    }

    /// Unpacks to the free path `to`, and reads every file again to compare its checksum. `hint` follows the reason why it
    /// can't be unpacked.
    pub(super) fn write(&self, to: &Path, meter: &mut Meter, hint: &str) -> Result<(), Ended> {
        self.unpack(to, meter).map_err(|ended| match ended {
            Ended::Failed(error) if error.details.is_none() => {
                let message = error.message + hint;
                AppError { message, ..error }.into()
            }
            other => other,
        })
    }

    fn unpack(&self, to: &Path, meter: &mut Meter) -> Result<(), Ended> {
        // The same open file is used for the plan and the contents, so nothing can come in between.
        let (mut archive, plan) = open(&self.zip, self.inside.as_deref(), meter.is_stopped)
            .map_err(|refused| match refused {
                Refused::Stopped => Ended::Stopped,
                Refused::Reason(reason) => self.bad(&reason),
            })?;
        if plan != *self {
            return Err(self.bad(CHANGED));
        }
        let mark = origin::read(&self.zip);
        for part in &self.parts {
            let target = path_in(to, &part.relative);
            match part.file {
                None => {
                    meter.advance(0)?;
                    fs::create_dir(&target).map_err(|error| self.unwritten(error))?;
                }
                Some(file) => self.write_file(&mut archive, file, &target, &mark, meter)?,
            }
        }
        if stamp(&self.zip).ok() != Some(self.stamp) {
            return Err(self.bad(CHANGED));
        }
        Ok(())
    }

    fn write_file(
        &self,
        archive: &mut Archive,
        file: Packed,
        target: &Path,
        mark: &origin::Mark,
        meter: &mut Meter,
    ) -> Result<(), Ended> {
        meter.advance(0)?;
        let mut packed = archive
            .by_index(file.index)
            .map_err(|_| self.bad(DAMAGED))?;
        let mut unpacked = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map_err(|error| self.unwritten(error))?;
        let mut buffer = vec![0; STEP];
        let mut written = 0;
        loop {
            // The reader compares the checksum at the end.
            let count = fill(&mut packed, &mut buffer).map_err(|_| self.bad(DAMAGED))?;
            written += count as u64;
            if written > file.size {
                return Err(self.bad("it holds more than it says"));
            }
            if count == 0 {
                break;
            }
            unpacked
                .write_all(&buffer[..count])
                .map_err(|error| self.unwritten(error))?;
            meter.advance(count as u64)?;
        }
        if written != file.size {
            return Err(self.bad(DAMAGED));
        }
        // Not every drive can hold it.
        let _ = origin::write(mark, target);
        if let Some(modified) = file.modified {
            let _ = unpacked.set_modified(modified);
        }
        settle(&unpacked).map_err(|error| self.unwritten(error))?;
        drop(unpacked);

        let mut again = fs::File::open(target).map_err(|error| self.unwritten(error))?;
        let mut checksum = Crc::new();
        loop {
            let count = fill(&mut again, &mut buffer).map_err(|error| self.unwritten(error))?;
            if count == 0 {
                break;
            }
            checksum.update(&buffer[..count]);
            meter.advance(count as u64)?;
        }
        if checksum.sum() != file.checksum {
            return Err(self.bad("an unpacked file is not the same as in the ZIP file"));
        }
        Ok(())
    }

    fn shown(&self) -> String {
        let name = self.zip.file_name().unwrap_or_default();
        format!("“{}” could not be unpacked", name.to_string_lossy())
    }

    fn bad(&self, reason: &str) -> Ended {
        let message = format!("{}, because {reason}", self.shown());
        AppError::at_path(message, &self.zip).into()
    }

    /// The drive is the problem, not the ZIP.
    fn unwritten(&self, error: io::Error) -> Ended {
        failed(&self.shown(), &self.zip, error).into()
    }
}

/// Hands the file to the drive, which is when a full or broken one may first say so.
#[cfg(target_os = "macos")]
fn settle(file: &fs::File) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    // `sync_all` also waits until the drive has emptied its own memory, several milliseconds for each small file. The
    // original ZIP stays, so a power cut loses nothing.
    // SAFETY: the file is open.
    if unsafe { libc::fsync(file.as_raw_fd()) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(target_os = "macos"))]
fn settle(file: &fs::File) -> io::Result<()> {
    file.sync_all()
}

fn stamp(zip: &Path) -> io::Result<Stamp> {
    fs::symlink_metadata(zip).map(|found| (found.len(), found.modified().ok()))
}

/// The opened ZIP, how many entries it says it has, and what may still be read of it.
pub(super) fn open_archive(file: fs::File) -> Result<(Archive, u64, Rc<Cell<u64>>), Refused> {
    let mut reader = BufReader::new(file);
    // Before the reader makes room for that many.
    let count = zip_entry_count(&mut reader).map_err(|_| DAMAGED)?;
    if count > MAX_ZIP_ENTRIES {
        return Err(TOO_MANY.into());
    }
    let left = Rc::new(Cell::new(MAX_CONTENTS_BYTES));
    let capped = Capped {
        inner: reader,
        left: left.clone(),
    };
    let archive = ZipArchive::new(capped).map_err(|_| DAMAGED)?;
    Ok((archive, count, left))
}

fn open(
    zip: &Path,
    inside: Option<&str>,
    is_stopped: &dyn Fn() -> bool,
) -> Result<(Archive, Plan), Refused> {
    let unreadable = |error: io::Error| Refused::Reason(format!("it can't be read: {error}"));
    let file = fs::File::open(zip).map_err(unreadable)?;
    let found = file.metadata().map_err(unreadable)?;
    let stamp = (found.len(), found.modified().ok());
    let (mut archive, count, left) = open_archive(file)?;
    // The reader keeps only the last of several entries with one name.
    match archive.len() as u64 {
        len if len < count => return Err(SAME_NAMES.into()),
        len if len > count => return Err(DAMAGED.into()),
        _ => {}
    }
    let found = contents(&archive, is_stopped)?;
    if archive.has_overlapping_entries().map_err(|_| DAMAGED)? {
        return Err("its contents overlap".into());
    }
    left.set(u64::MAX);
    // Only after the whole ZIP was checked, so the app says the same about it whatever is taken out.
    let found = match inside {
        Some(inside) => part_of(found, inside)?,
        None => found,
    };
    let uuids = uuids_in(&mut archive, &found)?;
    let (name, parts) = result(zip, found)?;
    let plan = Plan {
        zip: zip.to_path_buf(),
        stamp,
        inside: inside.map(str::to_string),
        name,
        is_folder: parts.first().is_some_and(|part| part.file.is_none()),
        parts,
        uuids,
    };
    Ok((archive, plan))
}

/// Everything in the ZIP by folded path, folders that only show in the path of a file included. A folder comes before
/// what is in it.
type Contents = BTreeMap<String, (String, Option<Packed>)>;

fn contents(archive: &Archive, is_stopped: &dyn Fn() -> bool) -> Result<Contents, Refused> {
    let mut found = Contents::new();
    let mut bytes = 0_u64;
    for index in 0..archive.len() {
        if is_stopped() {
            return Err(Refused::Stopped);
        }
        let entry = archive.by_index_data(index).map_err(|_| DAMAGED)?;
        if entry.encrypted() {
            return Err("it is protected with a password".into());
        }
        // Folders may come without a kind, and so may files from Windows.
        let kind = entry.unix_mode().unwrap_or(0) & 0o170_000;
        if ![0, 0o100_000, 0o040_000].contains(&kind) {
            return Err("it holds a link".into());
        }
        if entry.name_raw().len() > MAX_PATH_BYTES {
            return Err("a path in it is too long".into());
        }
        let name = entry.name().map_err(|_| DAMAGED)?;
        let is_folder = name.ends_with('/') || kind == 0o040_000;
        let Some(path) = safe_path(name.strip_suffix('/').unwrap_or(&name))? else {
            continue;
        };
        let file = if is_folder {
            if entry.size() > 0 {
                return Err(DAMAGED.into());
            }
            None
        } else {
            if ![CompressionMethod::Stored, CompressionMethod::Deflated]
                .contains(&entry.compression())
            {
                return Err("it is packed in a way the app can't read".into());
            }
            bytes = bytes.saturating_add(entry.size());
            if bytes > MAX_BYTES {
                return Err(DAMAGED.into());
            }
            Some(Packed {
                index,
                size: entry.size(),
                checksum: entry.crc32(),
                modified: entry.last_modified().and_then(time),
            })
        };
        add(&mut found, &path, file)?;
    }
    if found.is_empty() {
        return Err("it is empty".into());
    }
    Ok(found)
}

/// A file or folder that only a system needs.
pub(super) fn is_helper(name: &str) -> bool {
    name == "__MACOSX"
        || name.starts_with("._")
        || [".ds_store", "thumbs.db", "desktop.ini"].contains(&name.to_lowercase().as_str())
}

/// The path in its plain form, or none for a helper file that only a system needs.
fn safe_path(path: &str) -> Result<Option<String>, Refused> {
    let names: Vec<_> = path.split('/').filter(|name| *name != ".").collect();
    for name in &names {
        if name.is_empty() || *name == ".." {
            return Err("a path in it leads outside".into());
        }
    }
    if names.is_empty() || names.iter().any(|name| is_helper(name)) {
        return Ok(None);
    }
    for name in &names {
        // Hidden files are fine inside a folder, as in a folder that is added.
        if check_name(name.trim_start_matches('.')).is_err() {
            return Err(Refused::Reason(format!(
                "a name in it can't be used here: {name}"
            )));
        }
    }
    Ok(Some(names.join("/")))
}

fn add(found: &mut Contents, path: &str, file: Option<Packed>) -> Result<(), Refused> {
    let folded = fold(path);
    match found.get(&folded) {
        // A folder that was already there because of a file in it.
        Some((known, None)) if file.is_none() && known == path => return Ok(()),
        Some(_) => return Err(SAME_NAMES.into()),
        None => {}
    }
    let (mut key, mut real) = (folded.as_str(), path);
    while let (Some((folder, _)), Some((real_folder, _))) =
        (key.rsplit_once('/'), real.rsplit_once('/'))
    {
        match found.get(folder) {
            Some((known, None)) if known == real_folder => break,
            Some(_) => return Err(SAME_NAMES.into()),
            None => found.insert(folder.to_string(), (real_folder.to_string(), None)),
        };
        if found.len() as u64 >= MAX_ZIP_ENTRIES {
            return Err(TOO_MANY.into());
        }
        (key, real) = (folder, real_folder);
    }
    found.insert(folded, (path.to_string(), file));
    Ok(())
}

/// The item at `inside` with everything in it, without the folders around it. `inside` is only compared.
fn part_of(found: Contents, inside: &str) -> Result<Contents, Refused> {
    let around = inside.rfind('/').map_or(0, |slash| slash + 1);
    let part: Contents = found
        .into_values()
        .filter(|(path, _)| {
            path.strip_prefix(inside)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
        })
        .map(|(path, file)| {
            let path = path[around..].to_string();
            (fold(&path), (path, file))
        })
        .collect();
    if inside.is_empty() || part.is_empty() {
        return Err("this item is no longer in it".into());
    }
    Ok(part)
}

/// One item alone keeps its name. Several go into a folder named like the ZIP.
fn result(zip: &Path, found: Contents) -> Result<(String, Vec<Part>), Refused> {
    let mut top = found.values().filter(|(path, _)| !path.contains('/'));
    let only = match (top.next(), top.next()) {
        (Some((name, _)), None) => Some(name.clone()),
        _ => None,
    };
    let mut parts = Vec::with_capacity(found.len() + 1);
    let name = match &only {
        Some(name) => name.clone(),
        None => {
            parts.push(Part {
                relative: PathBuf::new(),
                file: None,
            });
            let stem = zip.file_stem().unwrap_or_default().to_string_lossy();
            stem.trim_end_matches(['.', ' ']).to_string()
        }
    };
    if let Err(problem) = check_name(&name) {
        return Err(Refused::Reason(format!(
            "the name “{name}” can't be used: {}",
            problem.message()
        )));
    }
    parts.extend(found.into_values().map(|(path, file)| {
        let inside = match &only {
            Some(name) => path[name.len()..].trim_start_matches('/'),
            None => &path,
        };
        Part {
            // One component at a time: `/` is not a separator in the long paths of Windows.
            relative: inside.split('/').filter(|name| !name.is_empty()).collect(),
            file,
        }
    }));
    Ok((name, parts))
}

/// UUIDs in the tag files. One that isn't valid goes along as it is, and the scan reports it.
fn uuids_in(archive: &mut Archive, found: &Contents) -> Result<Vec<String>, Refused> {
    let mut uuids = Vec::new();
    let mut left = MAX_TAG_BYTES;
    for (path, file) in found.values() {
        let (Some(file), Some(manifest::MANIFEST_NAME)) = (file, path.rsplit('/').next()) else {
            continue;
        };
        left = left
            .checked_sub(file.size)
            .ok_or("its tag files are too large")?;
        let mut bytes = Vec::new();
        archive
            .by_index(file.index)
            .map_err(io::Error::from)
            .and_then(|entry| entry.take(file.size + 1).read_to_end(&mut bytes))
            .map_err(|_| DAMAGED)?;
        if bytes.len() as u64 != file.size {
            return Err(DAMAGED.into());
        }
        if let Ok(manifest) = Manifest::parse(&bytes) {
            uuids.extend(manifest.items.values().map(|entry| uuid_key(&entry.id)));
        }
    }
    Ok(uuids)
}

/// ZIP files hold the local time of the computer that made them.
fn time(packed: zip::DateTime) -> Option<SystemTime> {
    let day = NaiveDate::from_ymd_opt(
        packed.year().into(),
        packed.month().into(),
        packed.day().into(),
    )?;
    let time = day.and_hms_opt(
        packed.hour().into(),
        packed.minute().into(),
        packed.second().into(),
    )?;
    Local.from_local_datetime(&time).earliest().map(Into::into)
}

/// Ends reading once `left` is used up, so that a table of contents can't fill the memory.
pub(super) struct Capped<R> {
    inner: R,
    left: Rc<Cell<u64>>,
}

impl<R: Read> Read for Capped<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let count = self.inner.read(buffer)?;
        match self.left.get().checked_sub(count as u64) {
            Some(left) => self.left.set(left),
            None => return Err(io::Error::other("The table of contents is too large")),
        }
        Ok(count)
    }
}

impl<R: Seek> Seek for Capped<R> {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.inner.seek(to)
    }
}

/// The mark of a file from the internet, which makes the system ask before it opens a program.
#[cfg(target_os = "macos")]
mod origin {
    use std::ffi::CString;
    use std::io;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    const NAME: &std::ffi::CStr = c"com.apple.quarantine";

    pub(super) type Mark = Option<Vec<u8>>;

    pub(super) fn read(path: &Path) -> Mark {
        let path = CString::new(path.as_os_str().as_bytes()).ok()?;
        let mut value = vec![0_u8; 4096];
        // SAFETY: both strings end in a zero byte, and `value` is valid for writes of its length.
        let length = unsafe {
            libc::getxattr(
                path.as_ptr(),
                NAME.as_ptr(),
                value.as_mut_ptr().cast(),
                value.len(),
                0,
                libc::XATTR_NOFOLLOW,
            )
        };
        value.truncate(usize::try_from(length).ok()?);
        Some(value)
    }

    pub(super) fn write(mark: &Mark, path: &Path) -> io::Result<()> {
        let Some(value) = mark else { return Ok(()) };
        let path = CString::new(path.as_os_str().as_bytes())?;
        // SAFETY: both strings end in a zero byte, and `value` is valid for reads of its length.
        let answer = unsafe {
            libc::setxattr(
                path.as_ptr(),
                NAME.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
                libc::XATTR_NOFOLLOW,
            )
        };
        if answer == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
}

#[cfg(windows)]
mod origin {
    use std::ffi::OsString;
    use std::fs;
    use std::io::{self, Read};
    use std::path::Path;

    pub(super) type Mark = Option<Vec<u8>>;

    fn stream(path: &Path) -> OsString {
        let mut stream = path.as_os_str().to_os_string();
        stream.push(":Zone.Identifier");
        stream
    }

    pub(super) fn read(path: &Path) -> Mark {
        let mut value = Vec::new();
        let file = fs::File::open(stream(path)).ok()?;
        file.take(64 * 1024).read_to_end(&mut value).ok()?;
        Some(value)
    }

    pub(super) fn write(mark: &Mark, path: &Path) -> io::Result<()> {
        mark.as_ref()
            .map_or(Ok(()), |value| fs::write(stream(path), value))
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod origin {
    use std::io;
    use std::path::Path;

    pub(super) type Mark = ();

    pub(super) fn read(_path: &Path) -> Mark {}

    pub(super) fn write(_mark: &Mark, _path: &Path) -> io::Result<()> {
        Ok(())
    }
}

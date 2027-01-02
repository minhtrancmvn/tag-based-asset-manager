//! The pictures shown on the cards, kept in the app's cache folder so the next start can show them at once.
//!
//! A kept picture is for showing only; nothing else is ever decided from it. Its file name is a hash of the library's
//! folder, the row, the file's scanned size and time, and `DRAWING`, so a file that changed never finds its old
//! picture. The folder may be emptied at any time, and every failure here only means that a picture is drawn again.
//! The cache holds its own lock, which is never taken with the backend lock held; no call here touches a library.

use crate::backend::Asset;
use base64::Engine as _;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};
use uuid::Uuid;

const FOLDER: &str = "thumbnails";
/// Raise this whenever the page draws thumbnails differently (`src/thumbnailLoaders.ts`, `renderModelThumbnail`).
const DRAWING: u32 = 2;
/// The size of every thumbnail, as `THUMBNAIL_WIDTH` and `THUMBNAIL_HEIGHT` in `src/thumbnails.ts`.
const SIZE: (u32, u32) = (400, 300);
const MAX_PICTURE: usize = 1024 * 1024;
/// All libraries together: above `limit`, the pictures not shown for the longest time go until `target` is left.
const LIMIT: u64 = 500 * 1000 * 1000;
const TARGET: u64 = 450 * 1000 * 1000;
/// How old a picture's own time may get before showing it sets the time anew.
const SHOWN_AGAIN_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

/// One drawing of one file: the row, and the size and time the scan gave it.
#[derive(Clone, Debug)]
pub(crate) struct Drawing {
    pub(crate) asset_id: String,
    pub(crate) size_bytes: u64,
    pub(crate) modified_at: String,
}

impl Drawing {
    fn of(asset: &Asset) -> Option<Self> {
        Some(Self {
            asset_id: asset.id.clone(),
            size_bytes: asset.size_bytes?,
            modified_at: asset.modified_at.clone()?,
        })
    }

    fn file_name(&self, root: &str) -> String {
        let mut hash = Sha256::new();
        for part in [root, &self.asset_id, &self.modified_at] {
            hash.update((part.len() as u64).to_le_bytes());
            hash.update(part.as_bytes());
        }
        hash.update(self.size_bytes.to_le_bytes());
        hash.update(DRAWING.to_le_bytes());
        format!("{:x}", hash.finalize())
    }
}

#[derive(Default)]
struct Writes {
    /// Libraries removed in this run; a save still on its way for one is refused.
    removed: HashSet<String>,
    /// The newest scan whose removals were made, by library.
    pruned: HashMap<String, u64>,
    /// Bytes kept, once counted.
    total: Option<u64>,
}

#[derive(Clone)]
pub(crate) struct ThumbnailCache {
    dir: PathBuf,
    limit: u64,
    target: u64,
    writes: Arc<Mutex<Writes>>,
}

impl ThumbnailCache {
    pub(crate) fn new(cache_folder: &Path) -> Self {
        Self {
            dir: cache_folder.join(FOLDER),
            limit: LIMIT,
            target: TARGET,
            writes: Arc::default(),
        }
    }

    /// Named by a hash, so no ID text ever becomes part of a path.
    fn folder_for(&self, library_id: &str) -> PathBuf {
        self.dir
            .join(format!("{:x}", Sha256::digest(library_id.as_bytes())))
    }

    /// The kept picture as a `data:` address, or none. A damaged one is deleted.
    pub(crate) fn load(&self, library_id: &str, root: &str, drawing: &Drawing) -> Option<String> {
        let path = self.folder_for(library_id).join(drawing.file_name(root));
        let metadata = fs::symlink_metadata(&path).ok()?;
        if !metadata.is_file() {
            return None;
        }
        let mut bytes = Vec::new();
        fs::File::open(&path)
            .ok()?
            .take(MAX_PICTURE as u64 + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        let Some(mime) = picture_type(&bytes) else {
            let _ = fs::remove_file(&path);
            return None;
        };
        let now = SystemTime::now();
        if metadata.modified().is_ok_and(|time| {
            now.duration_since(time)
                .is_ok_and(|age| age > SHOWN_AGAIN_AFTER)
        }) {
            if let Ok(file) = fs::OpenOptions::new().write(true).open(&path) {
                let _ = file.set_modified(now);
            }
        }
        let text = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Some(format!("data:{mime};base64,{text}"))
    }

    /// Keeps one picture. The caller has checked that the file on disk still is the one `drawing` names. Returns
    /// whether it was kept.
    pub(crate) fn save(
        &self,
        library_id: &str,
        root: &str,
        drawing: &Drawing,
        picture: &[u8],
    ) -> bool {
        if picture_type(picture).is_none() {
            return false;
        }
        let folder = self.folder_for(library_id);
        let mut writes = self.writes.lock().unwrap_or_else(PoisonError::into_inner);
        if writes.removed.contains(library_id) || fs::create_dir_all(&folder).is_err() {
            return false;
        }
        let temp = folder.join(format!(".{}.tmp", Uuid::new_v4()));
        // Not synced: a file cut short by a power loss is noticed when it is read.
        let written = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .and_then(|mut file| file.write_all(picture))
            .and_then(|()| fs::rename(&temp, folder.join(drawing.file_name(root))));
        if written.is_err() {
            let _ = fs::remove_file(&temp);
            return false;
        }
        let total = match writes.total {
            Some(total) => total + picture.len() as u64,
            None => self.pictures().iter().map(|picture| picture.bytes).sum(),
        };
        writes.total = Some(if total > self.limit {
            self.trim()
        } else {
            total
        });
        true
    }

    /// Deletes the longest unseen pictures down to `target` and returns how many bytes are left.
    fn trim(&self) -> u64 {
        let mut pictures = self.pictures();
        pictures.sort_by_key(|picture| picture.shown);
        let mut total: u64 = pictures.iter().map(|picture| picture.bytes).sum();
        for picture in pictures {
            if total <= self.target {
                break;
            }
            if fs::remove_file(&picture.path).is_ok() {
                total -= picture.bytes;
            }
        }
        total
    }

    fn pictures(&self) -> Vec<KeptPicture> {
        let mut found = Vec::new();
        for (folder, _) in entries(&self.dir) {
            for (path, metadata) in entries(&folder) {
                if metadata.is_file() {
                    found.push(KeptPicture {
                        path,
                        bytes: metadata.len(),
                        shown: metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                    });
                }
            }
        }
        found
    }

    /// Deletes the pictures of this library that fit no row of a committed scan any more, on a thread of its own.
    /// `sequence` comes from the commit, so an older scan never removes after a newer one. Call it only for a scan
    /// that could read every folder: files that are out of reach keep their pictures.
    pub(crate) fn prune_in_background(
        &self,
        sequence: u64,
        library_id: &str,
        root: &str,
        assets: &[Asset],
    ) {
        if !self.folder_for(library_id).is_dir() {
            return;
        }
        let drawings: Vec<Drawing> = assets.iter().filter_map(Drawing::of).collect();
        let (cache, library_id, root) = (self.clone(), library_id.to_owned(), root.to_owned());
        std::thread::spawn(move || cache.prune(sequence, &library_id, &root, &drawings));
    }

    fn prune(&self, sequence: u64, library_id: &str, root: &str, drawings: &[Drawing]) {
        let keep: HashSet<String> = drawings
            .iter()
            .map(|drawing| drawing.file_name(root))
            .collect();
        let mut writes = self.writes.lock().unwrap_or_else(PoisonError::into_inner);
        let newest = writes.pruned.entry(library_id.to_owned()).or_default();
        if *newest >= sequence {
            return;
        }
        *newest = sequence;
        for (path, _) in entries(&self.folder_for(library_id)) {
            let kept = path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| keep.contains(name));
            if !kept {
                let _ = fs::remove_file(path);
            }
        }
        writes.total = None;
    }

    /// Deletes a removed library's pictures on a thread of its own. If the app closes first, `sweep` does it.
    pub(crate) fn remove_in_background(&self, library_id: &str) {
        let (cache, library_id) = (self.clone(), library_id.to_owned());
        std::thread::spawn(move || cache.remove(&library_id));
    }

    fn remove(&self, library_id: &str) {
        let mut writes = self.writes.lock().unwrap_or_else(PoisonError::into_inner);
        writes.removed.insert(library_id.to_owned());
        writes.total = None;
        let _ = fs::remove_dir_all(self.folder_for(library_id));
    }

    /// Deletes the pictures of libraries the app doesn't have, and unfinished files.
    pub(crate) fn sweep(&self, library_ids: &[String]) {
        let known: HashSet<PathBuf> = library_ids.iter().map(|id| self.folder_for(id)).collect();
        let mut writes = self.writes.lock().unwrap_or_else(PoisonError::into_inner);
        writes.total = None;
        for (folder, metadata) in entries(&self.dir) {
            if !metadata.is_dir() {
                continue;
            }
            if !known.contains(&folder) {
                let _ = fs::remove_dir_all(folder);
                continue;
            }
            for (path, _) in entries(&folder) {
                if path.extension().is_some_and(|extension| extension == "tmp") {
                    let _ = fs::remove_file(path);
                }
            }
        }
    }
}

struct KeptPicture {
    path: PathBuf,
    bytes: u64,
    shown: SystemTime,
}

/// What a folder holds, links not followed; nothing if it can't be read.
fn entries(folder: &Path) -> Vec<(PathBuf, fs::Metadata)> {
    let Ok(read) = fs::read_dir(folder) else {
        return Vec::new();
    };
    read.flatten()
        .filter_map(|entry| Some((entry.path(), entry.metadata().ok()?)))
        .collect()
}

/// The bytes of a picture the page drew, from its `data:` address.
pub(crate) fn picture_bytes(url: &str) -> Option<Vec<u8>> {
    let text = url
        .strip_prefix("data:image/jpeg;base64,")
        .or_else(|| url.strip_prefix("data:image/png;base64,"))?;
    if text.len() > MAX_PICTURE / 3 * 4 + 4 {
        return None;
    }
    base64::engine::general_purpose::STANDARD.decode(text).ok()
}

/// The type of a whole JPEG or PNG of the thumbnail's size, told by its bytes; anything else is none.
fn picture_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() > MAX_PICTURE {
        return None;
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let size = (be(bytes, 16, 4)?, be(bytes, 20, 4)?);
        let whole = bytes.ends_with(b"IEND\xaeB`\x82");
        return (size == SIZE && whole).then_some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) && bytes.ends_with(&[0xff, 0xd9]) {
        return (jpeg_size(bytes)? == SIZE).then_some("image/jpeg");
    }
    None
}

fn be(bytes: &[u8], at: usize, length: usize) -> Option<u32> {
    let part = bytes.get(at..at + length)?;
    Some(
        part.iter()
            .fold(0, |value, byte| value << 8 | u32::from(*byte)),
    )
}

/// Width and height from a JPEG's frame header.
fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2;
    loop {
        if *bytes.get(at)? != 0xff {
            return None;
        }
        match *bytes.get(at + 1)? {
            0xff => at += 1,
            // Frame headers; C4, C8 and CC are other segments.
            0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => {
                return Some((be(bytes, at + 7, 2)?, be(bytes, at + 5, 2)?));
            }
            // The picture data starts, or the file ends, without one.
            0xda | 0xd9 => return None,
            _ => at += 2 + be(bytes, at + 2, 2)? as usize,
        }
    }
}

#[cfg(test)]
#[path = "thumbnail_cache_tests.rs"]
mod tests;

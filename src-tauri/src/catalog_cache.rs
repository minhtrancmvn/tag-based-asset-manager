//! The last committed catalog of each library, saved in the app's own data folder so the next start can show it
//! before the first scan finishes.
//!
//! A saved catalog is a display copy only. It never becomes the edit snapshot: tag, notes, delete, preview and open
//! commands still accept only rows from a scan of this run, so nothing can act on a saved row. The file holds the
//! same names, paths, tags and notes the app already shows; it stays on this computer and is deleted with the
//! library's registration. Files are written whole through a temporary file and a rename, never inside a library.

use crate::backend::{Asset, ScanIssue, ScanResult};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use uuid::Uuid;

const VERSION: u32 = 1;
/// Larger files are not read: a catalog this size would take longer to show than to scan.
const MAX_BYTES: u64 = 256 * 1024 * 1024;
const FOLDER: &str = "catalogs";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedFile {
    version: u32,
    library_id: String,
    root_path: String,
    scanned_at: String,
    assets: Vec<Asset>,
    issues: Vec<ScanIssue>,
}

/// What `load_saved_catalog` returns: rows to show while the first scan runs.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedCatalog {
    pub library_id: String,
    pub scanned_at: String,
    pub assets: Vec<Asset>,
    pub issues: Vec<ScanIssue>,
}

/// The newest write each library has seen, so a slower earlier save never replaces a later one.
#[derive(Default)]
struct Writes {
    newest: HashMap<String, u64>,
}

#[derive(Clone)]
pub(crate) struct CatalogCache {
    dir: PathBuf,
    writes: Arc<Mutex<Writes>>,
}

/// A removed library's sequence: no later save for that ID is written.
const REMOVED: u64 = u64::MAX;

impl CatalogCache {
    /// `app_data` is the folder holding the settings file.
    pub(crate) fn new(app_data: &Path) -> Self {
        Self {
            dir: app_data.join(FOLDER),
            writes: Arc::default(),
        }
    }

    /// The file for a library. Named by a hash of the ID, so no ID text ever becomes part of a path.
    fn file_for(&self, library_id: &str) -> PathBuf {
        let digest = Sha256::digest(library_id.as_bytes());
        self.dir.join(format!("{digest:x}.json"))
    }

    /// Saves a committed scan. `sequence` comes from the commit (taken under the backend lock), so saves of the
    /// same library land in commit order. Best effort: a failure leaves the previous file and is not reported,
    /// because the scan itself succeeded. Call without the backend lock held.
    pub(crate) fn save(&self, sequence: u64, root_path: &str, result: &ScanResult) {
        let mut writes = self.writes.lock().unwrap_or_else(PoisonError::into_inner);
        let newest = writes.newest.get(&result.library_id).copied();
        if newest.is_some_and(|newest| newest == REMOVED || newest >= sequence) {
            return;
        }
        let file = SavedFile {
            version: VERSION,
            library_id: result.library_id.clone(),
            root_path: root_path.to_string(),
            scanned_at: result.scanned_at.clone(),
            assets: result.assets.clone(),
            issues: result.issues.clone(),
        };
        if self.write(&result.library_id, &file).is_ok() {
            writes.newest.insert(result.library_id.clone(), sequence);
        }
    }

    /// `save` on a thread of its own, so returning the scan never waits for the file.
    pub(crate) fn save_in_background(&self, sequence: u64, root_path: &str, result: &ScanResult) {
        let cache = self.clone();
        let root_path = root_path.to_string();
        let result = result.clone();
        std::thread::spawn(move || cache.save(sequence, &root_path, &result));
    }

    fn write(&self, library_id: &str, file: &SavedFile) -> Result<(), String> {
        let bytes = serde_json::to_vec(file).map_err(|error| error.to_string())?;
        fs::create_dir_all(&self.dir).map_err(|error| error.to_string())?;
        let target = self.file_for(library_id);
        let temp = self.dir.join(format!(".catalog-{}.tmp", Uuid::new_v4()));
        let written = (|| {
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)
                .map_err(|error| error.to_string())?;
            out.write_all(&bytes).map_err(|error| error.to_string())?;
            out.sync_all().map_err(|error| error.to_string())?;
            drop(out);
            replace(&temp, &target)
        })();
        if written.is_err() {
            let _ = fs::remove_file(&temp);
        }
        written
    }

    /// The saved catalog of `library_id`, if one exists for this same root. Anything unreadable, too large, of
    /// another version, or saved for another library or root counts as none. Reads only the app's data folder.
    pub(crate) fn load(&self, library_id: &str, root_path: &str) -> Option<SavedCatalog> {
        let path = self.file_for(library_id);
        let metadata = fs::symlink_metadata(&path).ok()?;
        if !metadata.is_file() || metadata.len() > MAX_BYTES {
            return None;
        }
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        fs::File::open(&path)
            .ok()?
            .take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        let file: SavedFile = serde_json::from_slice(&bytes).ok()?;
        if file.version != VERSION || file.library_id != library_id || file.root_path != root_path {
            return None;
        }
        Some(SavedCatalog {
            library_id: file.library_id,
            scanned_at: file.scanned_at,
            assets: file.assets,
            issues: file.issues,
        })
    }

    /// Deletes a removed library's file and refuses any save for it still on its way.
    pub(crate) fn remove(&self, library_id: &str) {
        let mut writes = self.writes.lock().unwrap_or_else(PoisonError::into_inner);
        writes.newest.insert(library_id.to_string(), REMOVED);
        let _ = fs::remove_file(self.file_for(library_id));
    }
}

/// `fs::rename` replaces an existing file on every platform (MoveFileExW with MOVEFILE_REPLACE_EXISTING on Windows).
fn replace(temp: &Path, target: &Path) -> Result<(), String> {
    fs::rename(temp, target).map_err(|error| error.to_string())
}

#[cfg(test)]
#[path = "catalog_cache_tests.rs"]
mod tests;

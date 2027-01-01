//! The folder each library was left in, remembered between starts in `folders.json` (docs/design/quality-of-life.md).
//!
//! Only the page uses these paths, to choose which scanned rows it shows first. Native never opens one. A file that is
//! missing, damaged or of another version counts as "nothing remembered".

use crate::app_data_file::{AppDataFile, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "folders.json";

/// Library ID to the folder's path inside that library, as in `Asset::relative_path`. The library folder has no entry.
type Folders = BTreeMap<String, String>;

#[derive(Serialize, Deserialize)]
struct FoldersFile {
    version: u32,
    folders: Folders,
}

#[derive(Clone)]
pub struct FolderStore(AppDataFile);

impl FolderStore {
    pub fn new(app_data: &Path) -> Self {
        Self(AppDataFile::new(app_data, FILE))
    }

    fn load(&self) -> Option<Folders> {
        let file: FoldersFile = serde_json::from_slice(&self.0.read()?).ok()?;
        (file.version == VERSION).then_some(file.folders)
    }

    fn save(&self, folders: Folders) -> Result<(), String> {
        let file = FoldersFile {
            version: VERSION,
            folders,
        };
        let bytes = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
        // A larger file would not be read again.
        if bytes.len() as u64 > MAX_BYTES {
            return Err("Too many folders to remember".into());
        }
        self.0
            .save(&bytes)
            .map_err(|error| format!("Could not save the open folders: {error}"))
    }
}

#[tauri::command]
pub async fn load_last_folders(store: State<'_, FolderStore>) -> Result<Option<Folders>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_last_folders(
    folders: Folders,
    store: State<'_, FolderStore>,
) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(folders))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the page sends; `lastFolders.test.ts` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/last-folders.json");

    #[test]
    fn folders_are_loaded_unchanged_and_replaced_by_the_next_save() {
        let data = tempfile::tempdir().unwrap();
        let store = FolderStore::new(data.path());
        assert_eq!(store.load(), None);
        let sample: Folders = serde_json::from_str(SAMPLE).unwrap();
        for next in [sample, Folders::new()] {
            store.save(next.clone()).unwrap();
            assert_eq!(FolderStore::new(data.path()).load(), Some(next));
        }
        assert_eq!(fs::read_dir(data.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_damaged_or_newer_file_counts_as_nothing_remembered() {
        let data = tempfile::tempdir().unwrap();
        let store = FolderStore::new(data.path());
        for text in ["{", r#"{"version":2,"folders":{}}"#, r#"{"version":1}"#] {
            fs::write(data.path().join(FILE), text).unwrap();
            assert_eq!(store.load(), None, "{text}");
        }
    }

    #[test]
    fn a_save_that_could_not_be_read_again_leaves_the_earlier_one() {
        let data = tempfile::tempdir().unwrap();
        let store = FolderStore::new(data.path());
        let small = Folders::from([("a".to_string(), "Models".to_string())]);
        store.save(small.clone()).unwrap();
        let large = Folders::from([("a".to_string(), "x".repeat(MAX_BYTES as usize))]);
        assert!(store.save(large).is_err());
        assert_eq!(store.load(), Some(small));
    }
}

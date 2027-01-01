//! Favorite folders of each library, kept in `favorites.json` (docs/design/favorite-folders.md).
//!
//! Only the page uses these paths, to choose which scanned rows it shows. Native never opens one. Unlike the folder a
//! library was left in, these were chosen by the user, so a file that can't be read is an error and is not replaced.

use crate::app_data_file::{AppDataFile, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "favorites.json";
const UNREADABLE: &str = "The favorite folders could not be read";

/// Library ID to the folders' paths inside that library, as in `Asset::relative_path`.
type Favorites = BTreeMap<String, Vec<String>>;

#[derive(Serialize, Deserialize)]
struct FavoritesFile {
    version: u32,
    folders: Favorites,
}

#[derive(Clone)]
pub struct FavoriteStore {
    file: AppDataFile,
    path: PathBuf,
}

impl FavoriteStore {
    pub fn new(app_data: &Path) -> Self {
        Self {
            file: AppDataFile::new(app_data, FILE),
            path: app_data.join(FILE),
        }
    }

    fn load(&self) -> Result<Favorites, String> {
        let Some(bytes) = self.file.read() else {
            return match self.path.symlink_metadata() {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Favorites::new()),
                _ => Err(UNREADABLE.into()),
            };
        };
        serde_json::from_slice::<FavoritesFile>(&bytes)
            .ok()
            .filter(|file| file.version == VERSION)
            .map(|file| file.folders)
            .ok_or_else(|| UNREADABLE.into())
    }

    fn save(&self, folders: Favorites) -> Result<(), String> {
        self.load()?;
        let file = FavoritesFile {
            version: VERSION,
            folders,
        };
        let bytes = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("There are too many favorite folders".into());
        }
        self.file
            .save(&bytes)
            .map_err(|error| format!("The favorite folders could not be saved: {error}"))
    }
}

#[tauri::command]
pub async fn load_favorite_folders(store: State<'_, FavoriteStore>) -> Result<Favorites, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_favorite_folders(
    folders: Favorites,
    store: State<'_, FavoriteStore>,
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

    /// The exact object the page sends; `favoriteFolders.test.tsx` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/favorite-folders.json");

    #[test]
    fn favorites_are_loaded_unchanged_and_replaced_by_the_next_save() {
        let data = tempfile::tempdir().unwrap();
        let store = FavoriteStore::new(data.path());
        assert_eq!(store.load(), Ok(Favorites::new()));
        let sample: Favorites = serde_json::from_str(SAMPLE).unwrap();
        for next in [sample, Favorites::new()] {
            store.save(next.clone()).unwrap();
            assert_eq!(FavoriteStore::new(data.path()).load(), Ok(next));
        }
    }

    #[test]
    fn a_file_that_cannot_be_read_is_never_replaced() {
        let data = tempfile::tempdir().unwrap();
        let store = FavoriteStore::new(data.path());
        for text in ["{", r#"{"version":2,"folders":{}}"#, &" ".repeat(70_000)] {
            fs::write(data.path().join(FILE), text).unwrap();
            assert!(store.load().is_err());
            assert!(store.save(Favorites::new()).is_err());
            assert_eq!(fs::read_to_string(data.path().join(FILE)).unwrap(), *text);
        }
    }

    #[test]
    fn a_save_that_could_not_be_read_again_leaves_the_earlier_one() {
        let data = tempfile::tempdir().unwrap();
        let store = FavoriteStore::new(data.path());
        let small = Favorites::from([("a".to_string(), vec!["Models".to_string()])]);
        store.save(small.clone()).unwrap();
        let large = Favorites::from([("a".to_string(), vec!["x".repeat(MAX_BYTES as usize)])]);
        assert!(store.save(large).is_err());
        assert_eq!(store.load(), Ok(small));
    }
}

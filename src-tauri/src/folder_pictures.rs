//! Files that stand for the folder they are in on its card, kept in `folder-pictures.json`
//! (docs/design/folder-pictures.md). The same kind of file as the single-tag groups. Only the page uses these paths, to
//! choose among scanned rows; native never opens one.

use crate::single_groups::{SingleGroupStore, SingleGroups};
use std::path::Path;
use tauri::State;

#[derive(Clone)]
pub struct FolderPictureStore(SingleGroupStore);

impl FolderPictureStore {
    pub fn new(app_data: &Path) -> Self {
        Self(SingleGroupStore::named(
            app_data,
            "folder-pictures.json",
            "folder pictures",
        ))
    }
}

#[tauri::command]
pub async fn load_folder_pictures(
    store: State<'_, FolderPictureStore>,
) -> Result<SingleGroups, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.0.load())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_folder_pictures(
    pictures: SingleGroups,
    store: State<'_, FolderPictureStore>,
) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.0.save(pictures))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_are_kept_apart_from_the_single_tag_groups() {
        let data = tempfile::tempdir().unwrap();
        let sample: SingleGroups =
            serde_json::from_str(include_str!("../../fixtures/folder-pictures.json")).unwrap();
        FolderPictureStore::new(data.path())
            .0
            .save(sample.clone())
            .unwrap();
        assert_eq!(FolderPictureStore::new(data.path()).0.load(), Ok(sample));
        assert_eq!(
            SingleGroupStore::new(data.path()).load(),
            Ok(SingleGroups::new())
        );
        std::fs::write(data.path().join("folder-pictures.json"), "{").unwrap();
        assert_eq!(
            FolderPictureStore::new(data.path()).0.load(),
            Err("The folder pictures could not be read".into())
        );
    }
}

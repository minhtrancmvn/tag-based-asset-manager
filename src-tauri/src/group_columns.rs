//! Tag groups of each library that have a column of their own in the list, kept in `group-columns.json`
//! (docs/design/group-columns.md). The same kind of file as the single-tag groups, and as little known to native.

use crate::single_groups::{SingleGroupStore, SingleGroups};
use std::path::Path;
use tauri::State;

#[derive(Clone)]
pub struct GroupColumnStore(SingleGroupStore);

impl GroupColumnStore {
    pub fn new(app_data: &Path) -> Self {
        Self(SingleGroupStore::named(
            app_data,
            "group-columns.json",
            "columns for tag groups",
        ))
    }
}

#[tauri::command]
pub async fn load_group_columns(
    store: State<'_, GroupColumnStore>,
) -> Result<SingleGroups, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.0.load())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_group_columns(
    groups: SingleGroups,
    store: State<'_, GroupColumnStore>,
) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.0.save(groups))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn columns_are_kept_apart_from_the_single_tag_groups() {
        let data = tempfile::tempdir().unwrap();
        let sample: SingleGroups =
            serde_json::from_str(include_str!("../../fixtures/group-columns.json")).unwrap();
        GroupColumnStore::new(data.path())
            .0
            .save(sample.clone())
            .unwrap();
        assert_eq!(GroupColumnStore::new(data.path()).0.load(), Ok(sample));
        assert_eq!(
            SingleGroupStore::new(data.path()).load(),
            Ok(SingleGroups::new())
        );
        std::fs::write(data.path().join("group-columns.json"), "{").unwrap();
        assert_eq!(
            GroupColumnStore::new(data.path()).0.load(),
            Err("The columns for tag groups could not be read".into())
        );
    }
}

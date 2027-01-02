//! Tag groups of each library of which an item has one tag at most, kept in `single-groups.json`
//! (docs/design/single-groups.md).
//!
//! Only the page uses them, when it works out which tags to change. Native doesn't look at the names. They were chosen by
//! the user, so a file that can't be read is an error and is not replaced.

use crate::app_data_file::{AppDataFile, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "single-groups.json";
const UNREADABLE: &str = "The single-tag groups could not be read";

/// Library ID to the groups, each in lower case and written `status:`.
type SingleGroups = BTreeMap<String, Vec<String>>;

#[derive(Serialize, Deserialize)]
struct GroupsFile {
    version: u32,
    groups: SingleGroups,
}

#[derive(Clone)]
pub struct SingleGroupStore(AppDataFile);

impl SingleGroupStore {
    pub fn new(app_data: &Path) -> Self {
        Self(AppDataFile::new(app_data, FILE))
    }

    fn load(&self) -> Result<SingleGroups, String> {
        let Some(bytes) = self.0.read_existing().map_err(|()| UNREADABLE)? else {
            return Ok(SingleGroups::new());
        };
        serde_json::from_slice::<GroupsFile>(&bytes)
            .ok()
            .filter(|file| file.version == VERSION)
            .map(|file| file.groups)
            .ok_or_else(|| UNREADABLE.into())
    }

    /// The groups of one library, for a backup.
    pub(crate) fn of_library(&self, library_id: &str) -> Result<Vec<String>, String> {
        Ok(self.load()?.remove(library_id).unwrap_or_default())
    }

    fn save(&self, groups: SingleGroups) -> Result<(), String> {
        self.load()?;
        let file = GroupsFile {
            version: VERSION,
            groups,
        };
        let bytes = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("There are too many single-tag groups".into());
        }
        self.0
            .save(&bytes)
            .map_err(|error| format!("The single-tag groups could not be saved: {error}"))
    }
}

#[tauri::command]
pub async fn load_single_groups(
    store: State<'_, SingleGroupStore>,
) -> Result<SingleGroups, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_single_groups(
    groups: SingleGroups,
    store: State<'_, SingleGroupStore>,
) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(groups))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the page sends; `singleGroups.test.tsx` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/single-groups.json");

    #[test]
    fn groups_are_loaded_unchanged_and_replaced_by_the_next_save() {
        let data = tempfile::tempdir().unwrap();
        let store = SingleGroupStore::new(data.path());
        assert_eq!(store.load(), Ok(SingleGroups::new()));
        let sample: SingleGroups = serde_json::from_str(SAMPLE).unwrap();
        for next in [sample, SingleGroups::new()] {
            store.save(next.clone()).unwrap();
            assert_eq!(SingleGroupStore::new(data.path()).load(), Ok(next));
        }
    }

    #[test]
    fn a_file_that_cannot_be_read_is_never_replaced() {
        let data = tempfile::tempdir().unwrap();
        let store = SingleGroupStore::new(data.path());
        for text in ["{", r#"{"version":2,"groups":{}}"#, &" ".repeat(70_000)] {
            fs::write(data.path().join(FILE), text).unwrap();
            assert!(store.load().is_err());
            assert!(store.save(SingleGroups::new()).is_err());
            assert_eq!(fs::read_to_string(data.path().join(FILE)).unwrap(), *text);
        }
    }

    #[test]
    fn a_save_that_could_not_be_read_again_leaves_the_earlier_one() {
        let data = tempfile::tempdir().unwrap();
        let store = SingleGroupStore::new(data.path());
        let small = SingleGroups::from([("a".to_string(), vec!["Models".to_string()])]);
        store.save(small.clone()).unwrap();
        let large = SingleGroups::from([("a".to_string(), vec!["x".repeat(MAX_BYTES as usize)])]);
        assert!(store.save(large).is_err());
        assert_eq!(store.load(), Ok(small));
    }
}

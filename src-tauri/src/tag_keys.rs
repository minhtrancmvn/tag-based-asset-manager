//! The tags that the number keys add in each library, kept in `tag-keys.json` (docs/design/tag-keys.md).
//!
//! Only the page uses them. Native doesn't look at the names. They were chosen by the user, so a file that can't be read is an error and is not replaced.

use crate::app_data_file::{AppDataFile, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "tag-keys.json";
const UNREADABLE: &str = "The number keys could not be read";

/// Library ID to the keys `1` to `9` that have a tag, each in lower case.
type TagKeys = BTreeMap<String, BTreeMap<String, String>>;

#[derive(Serialize, Deserialize)]
struct KeysFile {
    version: u32,
    keys: TagKeys,
}

#[derive(Clone)]
pub struct TagKeyStore(AppDataFile);

impl TagKeyStore {
    pub fn new(app_data: &Path) -> Self {
        Self(AppDataFile::new(app_data, FILE))
    }

    fn load(&self) -> Result<TagKeys, String> {
        let Some(bytes) = self.0.read_existing().map_err(|()| UNREADABLE)? else {
            return Ok(TagKeys::new());
        };
        serde_json::from_slice::<KeysFile>(&bytes)
            .ok()
            .filter(|file| file.version == VERSION)
            .map(|file| file.keys)
            .ok_or_else(|| UNREADABLE.into())
    }

    fn save(&self, keys: TagKeys) -> Result<(), String> {
        self.load()?;
        let file = KeysFile {
            version: VERSION,
            keys,
        };
        let bytes = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("There are too many number keys".into());
        }
        self.0
            .save(&bytes)
            .map_err(|error| format!("The number keys could not be saved: {error}"))
    }
}

#[tauri::command]
pub async fn load_tag_keys(store: State<'_, TagKeyStore>) -> Result<TagKeys, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_tag_keys(keys: TagKeys, store: State<'_, TagKeyStore>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(keys))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the page sends; `tagKeys.test.tsx` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/tag-keys.json");

    #[test]
    fn keys_are_loaded_unchanged_and_replaced_by_the_next_save() {
        let data = tempfile::tempdir().unwrap();
        let store = TagKeyStore::new(data.path());
        assert_eq!(store.load(), Ok(TagKeys::new()));
        let sample: TagKeys = serde_json::from_str(SAMPLE).unwrap();
        for next in [sample, TagKeys::new()] {
            store.save(next.clone()).unwrap();
            assert_eq!(TagKeyStore::new(data.path()).load(), Ok(next));
        }
    }

    #[test]
    fn a_file_that_cannot_be_read_is_never_replaced() {
        let data = tempfile::tempdir().unwrap();
        let store = TagKeyStore::new(data.path());
        for text in ["{", r#"{"version":2,"keys":{}}"#, &" ".repeat(70_000)] {
            fs::write(data.path().join(FILE), text).unwrap();
            assert!(store.load().is_err());
            assert!(store.save(TagKeys::new()).is_err());
            assert_eq!(fs::read_to_string(data.path().join(FILE)).unwrap(), *text);
        }
    }

    #[test]
    fn a_save_that_could_not_be_read_again_leaves_the_earlier_one() {
        let data = tempfile::tempdir().unwrap();
        let store = TagKeyStore::new(data.path());
        let one = |tag: String| {
            TagKeys::from([("a".to_string(), BTreeMap::from([("1".to_string(), tag)]))])
        };
        let small = one("plain".to_string());
        store.save(small.clone()).unwrap();
        let large = one("x".repeat(MAX_BYTES as usize));
        assert!(store.save(large).is_err());
        assert_eq!(store.load(), Ok(small));
    }
}

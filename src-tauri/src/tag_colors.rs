//! Colors of tags in each library, kept in `tag-colors.json` (docs/design/tag-colors.md).
//!
//! They are only for showing, so they are not in the tag files. Native doesn't look at the names. They were chosen by the
//! user, so a file that can't be read is an error and is not replaced.

use crate::app_data_file::{AppDataFile, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "tag-colors.json";
const UNREADABLE: &str = "The tag colors could not be read";

/// Library ID to the color names by tag in lower case, or by group written `status:`.
type TagColors = BTreeMap<String, BTreeMap<String, String>>;

#[derive(Serialize, Deserialize)]
struct ColorsFile {
    version: u32,
    colors: TagColors,
}

#[derive(Clone)]
pub struct TagColorStore(AppDataFile);

impl TagColorStore {
    pub fn new(app_data: &Path) -> Self {
        Self(AppDataFile::new(app_data, FILE))
    }

    fn load(&self) -> Result<TagColors, String> {
        let Some(bytes) = self.0.read_existing().map_err(|()| UNREADABLE)? else {
            return Ok(TagColors::new());
        };
        serde_json::from_slice::<ColorsFile>(&bytes)
            .ok()
            .filter(|file| file.version == VERSION)
            .map(|file| file.colors)
            .ok_or_else(|| UNREADABLE.into())
    }

    /// The colors of one library, for a backup.
    pub(crate) fn of_library(&self, library_id: &str) -> Result<BTreeMap<String, String>, String> {
        Ok(self.load()?.remove(library_id).unwrap_or_default())
    }

    fn save(&self, colors: TagColors) -> Result<(), String> {
        self.load()?;
        let file = ColorsFile {
            version: VERSION,
            colors,
        };
        let bytes = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("There are too many tag colors".into());
        }
        self.0
            .save(&bytes)
            .map_err(|error| format!("The tag colors could not be saved: {error}"))
    }
}

#[tauri::command]
pub async fn load_tag_colors(store: State<'_, TagColorStore>) -> Result<TagColors, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_tag_colors(
    colors: TagColors,
    store: State<'_, TagColorStore>,
) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(colors))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the page sends; `tagColors.test.tsx` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/tag-colors.json");

    #[test]
    fn colors_are_loaded_unchanged_and_replaced_by_the_next_save() {
        let data = tempfile::tempdir().unwrap();
        let store = TagColorStore::new(data.path());
        assert_eq!(store.load(), Ok(TagColors::new()));
        let sample: TagColors = serde_json::from_str(SAMPLE).unwrap();
        for next in [sample, TagColors::new()] {
            store.save(next.clone()).unwrap();
            assert_eq!(TagColorStore::new(data.path()).load(), Ok(next));
        }
    }

    #[test]
    fn a_file_that_cannot_be_read_is_never_replaced() {
        let data = tempfile::tempdir().unwrap();
        let store = TagColorStore::new(data.path());
        for text in ["{", r#"{"version":2,"colors":{}}"#, &" ".repeat(70_000)] {
            fs::write(data.path().join(FILE), text).unwrap();
            assert!(store.load().is_err());
            assert!(store.save(TagColors::new()).is_err());
            assert_eq!(fs::read_to_string(data.path().join(FILE)).unwrap(), *text);
        }
    }

    #[test]
    fn a_save_that_could_not_be_read_again_leaves_the_earlier_one() {
        let data = tempfile::tempdir().unwrap();
        let store = TagColorStore::new(data.path());
        let small = TagColors::from([(
            "a".to_string(),
            BTreeMap::from([("favorite".to_string(), "red".to_string())]),
        )]);
        store.save(small.clone()).unwrap();
        let large = TagColors::from([(
            "a".to_string(),
            BTreeMap::from([("x".repeat(MAX_BYTES as usize), "red".to_string())]),
        )]);
        assert!(store.save(large).is_err());
        assert_eq!(store.load(), Ok(small));
    }
}

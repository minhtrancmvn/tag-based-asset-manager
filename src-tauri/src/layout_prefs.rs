//! How the catalog window is arranged (list or cards, open panels, columns, sort order), remembered between starts.
//!
//! Kept in a file of its own (`app_data_file.rs`). One that is missing, damaged or of another version counts as "nothing
//! remembered", so the window opens with its defaults.

use crate::app_data_file::AppDataFile;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "layout.json";
/// The narrowest a column can be dragged in the window, and a limit that keeps a damaged file from hiding the others.
const MIN_WIDTH: f64 = 82.0;
const MAX_WIDTH: f64 = 2000.0;
/// The largest of `CARD_WIDTHS` in `src/cardGrid.ts`.
const MAX_CARD_SIZE: u8 = 3;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CatalogLayout {
    List,
    Cards,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SortKey {
    Name,
    Tags,
    Type,
    Path,
    Modified,
    Size,
    Status,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SortDirection {
    Asc,
    Desc,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct VisibleColumns {
    path: bool,
    modified: bool,
    size: bool,
    status: bool,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct ColumnWidths {
    name: f64,
    tags: f64,
    r#type: f64,
    path: f64,
    modified: f64,
    size: f64,
    status: f64,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LayoutPrefs {
    layout: CatalogLayout,
    sort_key: SortKey,
    sort_direction: SortDirection,
    sidebar_open: bool,
    inspector_open: bool,
    visible_columns: VisibleColumns,
    column_widths: ColumnWidths,
    /// Search and filters also look below the open folder. Files saved before this existed mean yes.
    #[serde(default = "search_below_by_default")]
    search_below: bool,
    /// The list shows pictures in place of icons. Off in files saved before this existed, because it reads each listed file.
    #[serde(default)]
    list_pictures: bool,
    /// How large cards are. Files saved before this existed mean the one size there was.
    #[serde(default = "card_size_by_default")]
    card_size: u8,
    /// The sidebar shows the folders as a tree. Off in files saved before this existed.
    #[serde(default)]
    folder_tree: bool,
}

fn card_size_by_default() -> u8 {
    1
}

fn search_below_by_default() -> bool {
    true
}

impl LayoutPrefs {
    fn clamped(mut self) -> Self {
        let widths = &mut self.column_widths;
        for width in [
            &mut widths.name,
            &mut widths.tags,
            &mut widths.r#type,
            &mut widths.path,
            &mut widths.modified,
            &mut widths.size,
            &mut widths.status,
        ] {
            *width = width.clamp(MIN_WIDTH, MAX_WIDTH);
        }
        self.card_size = self.card_size.min(MAX_CARD_SIZE);
        self
    }
}

#[derive(Serialize, Deserialize)]
struct LayoutFile {
    version: u32,
    layout: LayoutPrefs,
}

#[derive(Clone)]
pub struct LayoutStore(AppDataFile);

impl LayoutStore {
    pub fn new(app_data: &Path) -> Self {
        Self(AppDataFile::new(app_data, FILE))
    }

    fn load(&self) -> Option<LayoutPrefs> {
        let file: LayoutFile = serde_json::from_slice(&self.0.read()?).ok()?;
        (file.version == VERSION).then(|| file.layout.clamped())
    }

    fn save(&self, layout: LayoutPrefs) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&LayoutFile {
            version: VERSION,
            layout: layout.clamped(),
        })
        .map_err(|error| error.to_string())?;
        self.0
            .save(&bytes)
            .map_err(|error| format!("Could not save the window layout: {error}"))
    }
}

#[tauri::command]
pub async fn load_layout(store: State<'_, LayoutStore>) -> Result<Option<LayoutPrefs>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_layout(layout: LayoutPrefs, store: State<'_, LayoutStore>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(layout))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the window sends; `layoutPrefs.test.ts` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/layout-prefs.json");

    fn sample() -> LayoutPrefs {
        serde_json::from_str(SAMPLE).unwrap()
    }

    #[test]
    fn a_saved_layout_is_loaded_unchanged_and_replaced_by_the_next() {
        let folder = tempfile::tempdir().unwrap();
        let store = LayoutStore::new(folder.path());
        assert_eq!(store.load(), None);
        store.save(sample()).unwrap();
        assert_eq!(LayoutStore::new(folder.path()).load(), Some(sample()));
        let mut next = sample();
        next.sidebar_open = !next.sidebar_open;
        store.save(next).unwrap();
        assert_eq!(store.load(), Some(next));
        // No temporary file is left behind.
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[test]
    fn the_window_gets_back_the_same_json_it_sent() {
        let sent: serde_json::Value = serde_json::from_str(SAMPLE).unwrap();
        assert_eq!(serde_json::to_value(sample()).unwrap(), sent);
    }

    #[test]
    fn a_damaged_unknown_or_newer_file_counts_as_nothing_remembered() {
        let folder = tempfile::tempdir().unwrap();
        let store = LayoutStore::new(folder.path());
        for text in [
            "".to_string(),
            "{".to_string(),
            format!(r#"{{"version":2,"layout":{SAMPLE}}}"#),
            format!(
                r#"{{"version":1,"layout":{}}}"#,
                SAMPLE.replace("\"cards\"", "\"tiles\"")
            ),
        ] {
            fs::write(folder.path().join(FILE), &text).unwrap();
            assert_eq!(store.load(), None, "{text}");
        }
        // The next save repairs it.
        store.save(sample()).unwrap();
        assert_eq!(store.load(), Some(sample()));
    }

    #[test]
    fn a_file_from_before_the_search_switch_is_kept_and_searches_below() {
        let folder = tempfile::tempdir().unwrap();
        let mut old: serde_json::Value = serde_json::from_str(SAMPLE).unwrap();
        assert_eq!(
            old.as_object_mut().unwrap().remove("searchBelow"),
            Some(false.into())
        );
        old.as_object_mut().unwrap().remove("listPictures");
        old.as_object_mut().unwrap().remove("cardSize");
        old.as_object_mut().unwrap().remove("folderTree");
        let file = serde_json::json!({ "version": 1, "layout": old });
        fs::write(folder.path().join(FILE), file.to_string()).unwrap();
        let mut expected = sample();
        expected.search_below = true;
        expected.list_pictures = false;
        expected.card_size = 1;
        expected.folder_tree = false;
        assert_eq!(LayoutStore::new(folder.path()).load(), Some(expected));
    }

    #[test]
    fn widths_outside_the_usable_range_are_pulled_back() {
        let folder = tempfile::tempdir().unwrap();
        let store = LayoutStore::new(folder.path());
        let mut wild = sample();
        wild.column_widths.name = -5.0;
        wild.column_widths.tags = 1e12;
        store.save(wild).unwrap();
        let widths = store.load().unwrap().column_widths;
        assert_eq!((widths.name, widths.tags), (MIN_WIDTH, MAX_WIDTH));
    }

    #[test]
    fn a_failed_save_is_reported_and_leaves_no_temporary_file() {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join(FILE)).unwrap();
        fs::write(folder.path().join(FILE).join("x"), "x").unwrap();
        assert!(LayoutStore::new(folder.path()).save(sample()).is_err());
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }
}

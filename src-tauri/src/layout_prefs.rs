//! How the catalog window is arranged (list or cards, open panels, columns, sort order), remembered between starts.
//!
//! Kept in a file of its own in the app's data folder, apart from `settings.json`: saving a column width then never
//! waits for the backend lock, never counts as a library change, and never touches a library. A file that is missing,
//! damaged or of another version counts as "nothing remembered", so the window opens with its defaults.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use tauri::State;
use uuid::Uuid;

const VERSION: u32 = 1;
const FILE: &str = "layout.json";
/// The real file is under 1 KiB.
const MAX_BYTES: u64 = 64 * 1024;
/// The narrowest a column can be dragged in the window, and a limit that keeps a damaged file from hiding the others.
const MIN_WIDTH: f64 = 82.0;
const MAX_WIDTH: f64 = 2000.0;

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
        self
    }
}

#[derive(Serialize, Deserialize)]
struct LayoutFile {
    version: u32,
    layout: LayoutPrefs,
}

#[derive(Clone)]
pub struct LayoutStore {
    path: PathBuf,
    /// One save at a time.
    write: Arc<Mutex<()>>,
}

impl LayoutStore {
    pub fn new(app_data: &Path) -> Self {
        Self {
            path: app_data.join(FILE),
            write: Arc::default(),
        }
    }

    fn load(&self) -> Option<LayoutPrefs> {
        let metadata = fs::symlink_metadata(&self.path).ok()?;
        if !metadata.is_file() || metadata.len() > MAX_BYTES {
            return None;
        }
        let mut bytes = Vec::new();
        fs::File::open(&self.path)
            .ok()?
            .take(MAX_BYTES)
            .read_to_end(&mut bytes)
            .ok()?;
        let file: LayoutFile = serde_json::from_slice(&bytes).ok()?;
        (file.version == VERSION).then(|| file.layout.clamped())
    }

    /// Writes the whole file through a temporary one, so a crash leaves the previous layout.
    fn save(&self, layout: LayoutPrefs) -> Result<(), String> {
        let _one_at_a_time = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        let folder = self.path.parent().ok_or("Invalid layout path")?;
        let bytes = serde_json::to_vec_pretty(&LayoutFile {
            version: VERSION,
            layout: layout.clamped(),
        })
        .map_err(|error| error.to_string())?;
        fs::create_dir_all(folder).map_err(|error| error.to_string())?;
        let temp = folder.join(format!(".layout-{}.tmp", Uuid::new_v4()));
        let written = (|| {
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)?;
            out.write_all(&bytes)?;
            out.sync_all()?;
            drop(out);
            fs::rename(&temp, &self.path)
        })();
        if written.is_err() {
            let _ = fs::remove_file(&temp);
        }
        written.map_err(|error| format!("Could not save the window layout: {error}"))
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

//! Tag colors and favorite folders in a metadata backup. The page alone compares and saves them, so this only carries
//! them through. Rules: `docs/design/backup-looks.md`.
use super::*;
use crate::{favorite_folders::FavoriteStore, tag_colors::TagColorStore};

/// As a backup and a preview hold them: those of one library, without its ID.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupLooks {
    /// Color names by tag, or by group written `status:`.
    pub tag_colors: BTreeMap<String, String>,
    pub favorite_folders: Vec<String>,
}

/// The looks of one library for an export, and what could not be read.
#[derive(Debug, Default)]
pub(super) struct ExportedLooks {
    pub looks: BackupLooks,
    pub not_included: Vec<String>,
}

impl ExportedLooks {
    pub(super) fn of(colors: &TagColorStore, favorites: &FavoriteStore, library_id: &str) -> Self {
        let mut found = Self::default();
        match colors.of_library(library_id) {
            Ok(colors) => found.looks.tag_colors = colors,
            Err(_) => found.not_included.push("tag colors".into()),
        }
        match favorites.of_library(library_id) {
            Ok(folders) => found.looks.favorite_folders = folders,
            Err(_) => found.not_included.push("favorite folders".into()),
        }
        found
    }
}

impl BackupLooks {
    /// Reads both fields of a backup. What doesn't have the right type counts as not there.
    pub(super) fn read(colors: serde_json::Value, folders: serde_json::Value) -> Self {
        let text = |value: serde_json::Value| value.as_str().map(str::to_string);
        Self {
            tag_colors: match colors {
                serde_json::Value::Object(colors) => colors
                    .into_iter()
                    .filter_map(|(tag, color)| Some((tag, text(color)?)))
                    .collect(),
                _ => BTreeMap::new(),
            },
            favorite_folders: match folders {
                serde_json::Value::Array(folders) => folders.into_iter().filter_map(text).collect(),
                _ => Vec::new(),
            },
        }
    }
}

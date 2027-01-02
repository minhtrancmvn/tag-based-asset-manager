//! Tag colors, favorite folders and groups with one tag per item in a metadata backup. The page alone compares and saves them, so this only carries
//! them through. Rules: `docs/design/backup-looks.md`.
use super::*;
use crate::{
    favorite_folders::FavoriteStore, single_groups::SingleGroupStore, tag_colors::TagColorStore,
};

/// As a backup and a preview hold them: those of one library, without its ID.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupLooks {
    /// Color names by tag, or by group written `status:`.
    pub tag_colors: BTreeMap<String, String>,
    pub favorite_folders: Vec<String>,
    /// Groups of which an item has one tag at most, written `status:`.
    pub single_groups: Vec<String>,
}

/// The looks of one library for an export, and what could not be read.
#[derive(Debug, Default)]
pub(super) struct ExportedLooks {
    pub looks: BackupLooks,
    pub not_included: Vec<String>,
}

impl ExportedLooks {
    pub(super) fn of(
        colors: &TagColorStore,
        favorites: &FavoriteStore,
        groups: &SingleGroupStore,
        library_id: &str,
    ) -> Self {
        let mut found = Self::default();
        match colors.of_library(library_id) {
            Ok(colors) => found.looks.tag_colors = colors,
            Err(_) => found.not_included.push("tag colors".into()),
        }
        match favorites.of_library(library_id) {
            Ok(folders) => found.looks.favorite_folders = folders,
            Err(_) => found.not_included.push("favorite folders".into()),
        }
        match groups.of_library(library_id) {
            Ok(groups) => found.looks.single_groups = groups,
            Err(_) => found
                .not_included
                .push("groups with one tag per item".into()),
        }
        found
    }
}

impl BackupLooks {
    /// Reads the fields of a backup. What doesn't have the right type counts as not there.
    pub(super) fn read(
        colors: serde_json::Value,
        folders: serde_json::Value,
        groups: serde_json::Value,
    ) -> Self {
        let text = |value: serde_json::Value| value.as_str().map(str::to_string);
        let texts = |value: serde_json::Value| match value {
            serde_json::Value::Array(values) => values.into_iter().filter_map(text).collect(),
            _ => Vec::new(),
        };
        Self {
            tag_colors: match colors {
                serde_json::Value::Object(colors) => colors
                    .into_iter()
                    .filter_map(|(tag, color)| Some((tag, text(color)?)))
                    .collect(),
                _ => BTreeMap::new(),
            },
            favorite_folders: texts(folders),
            single_groups: texts(groups),
        }
    }
}

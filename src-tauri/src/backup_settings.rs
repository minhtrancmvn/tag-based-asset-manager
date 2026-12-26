//! Saved searches and pinned categories in a metadata backup: what an export writes, what an import would change, and
//! how it is taken back. Works on the settings in memory only; `backup_import` decides when they are written.
//! Rules: `docs/design/backup-settings.md`.
use super::*;

/// A saved search as a backup holds it: without IDs, which are made per computer.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupSearch {
    pub name: String,
    pub filters: SearchFilters,
}

/// The saved searches and pinned categories of one library, for an export.
pub(super) fn of_library(inner: &Inner, library_id: &str) -> (Vec<BackupSearch>, Vec<String>) {
    let searches = inner.saved_searches.iter();
    let pins = inner.pinned_categories.iter();
    (
        searches
            .filter(|search| search.library_id == library_id)
            .map(|search| BackupSearch {
                name: search.name.clone(),
                filters: search.filters.clone(),
            })
            .collect(),
        pins.filter(|pin| pin.library_id == library_id)
            .map(|pin| pin.name.clone())
            .collect(),
    )
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SettingKind {
    Search,
    Category,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SettingSkipReason {
    Invalid,
    /// The backup has this name more than once. The first one counts.
    Repeated,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedSetting {
    pub kind: SettingKind,
    /// `None` when it has no readable name.
    pub name: Option<String>,
    pub reason: SettingSkipReason,
}

/// What a backup holds, checked by the same rules as when the user makes one.
#[derive(Debug, Default)]
pub(super) struct BackupSettings {
    pub searches: Vec<BackupSearch>,
    pub categories: Vec<String>,
    pub skipped: Vec<SkippedSetting>,
}

fn same_name(left: &str, right: &str) -> bool {
    left.to_lowercase() == right.to_lowercase()
}

impl BackupSettings {
    /// Reads both fields of a backup. A field that isn't there is `null` and means none.
    pub(super) fn read(searches: serde_json::Value, categories: serde_json::Value) -> Self {
        let mut found = Self::default();
        for value in found.list(searches, SettingKind::Search) {
            let name = value.get("name").and_then(|name| name.as_str());
            let name = name.map(str::trim).filter(|name| !name.is_empty());
            let name = name.map(str::to_string);
            let reason = match (&name, serde_json::from_value::<BackupSearch>(value)) {
                (Some(name), Ok(search)) => {
                    if !found
                        .searches
                        .iter()
                        .any(|seen| same_name(&seen.name, name))
                    {
                        found.searches.push(BackupSearch {
                            name: name.clone(),
                            filters: search.filters,
                        });
                        continue;
                    }
                    SettingSkipReason::Repeated
                }
                _ => SettingSkipReason::Invalid,
            };
            found.skip(SettingKind::Search, name, reason);
        }
        for value in found.list(categories, SettingKind::Category) {
            let typed = value.as_str();
            let reason = match typed.map(normalize_category) {
                Some(Ok(name)) if found.categories.contains(&name) => SettingSkipReason::Repeated,
                Some(Ok(name)) => {
                    found.categories.push(name);
                    continue;
                }
                _ => SettingSkipReason::Invalid,
            };
            found.skip(SettingKind::Category, typed.map(str::to_string), reason);
        }
        found
    }

    fn list(&mut self, field: serde_json::Value, kind: SettingKind) -> Vec<serde_json::Value> {
        match field {
            serde_json::Value::Array(values) => values,
            serde_json::Value::Null => Vec::new(),
            _ => {
                self.skip(kind, None, SettingSkipReason::Invalid);
                Vec::new()
            }
        }
    }

    fn skip(&mut self, kind: SettingKind, name: Option<String>, reason: SettingSkipReason) {
        self.skipped.push(SkippedSetting { kind, name, reason });
    }
}

/// A saved search whose name the library already has, with other filters.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DifferingSearch {
    #[serde(skip)]
    id: String,
    /// As the library spells it.
    pub name: String,
    pub before: SearchFilters,
    pub after: SearchFilters,
}

/// What an import would do. Both modes add the same; only Replace changes the searches in `differing`.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPreview {
    pub new_searches: Vec<BackupSearch>,
    pub differing: Vec<DifferingSearch>,
    pub new_categories: Vec<String>,
    /// Searches and categories that are the same already.
    pub up_to_date: usize,
    pub skipped: Vec<SkippedSetting>,
}

/// How many searches and categories were imported or taken back.
#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SettingsDone {
    pub searches: usize,
    pub categories: usize,
    /// There was more to do, but it was not reached or could not be saved. Then both numbers are 0.
    pub left: bool,
}

/// What an import changed in the settings, to take it back.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct WrittenSettings {
    added: Vec<SavedSearch>,
    replaced: Vec<DifferingSearch>,
    categories: Vec<String>,
}

impl SettingsPreview {
    pub(super) fn compare(backup: BackupSettings, inner: &Inner, library_id: &str) -> Self {
        let mut preview = Self {
            new_searches: Vec::new(),
            differing: Vec::new(),
            new_categories: Vec::new(),
            up_to_date: 0,
            skipped: backup.skipped,
        };
        for search in backup.searches {
            let current = inner
                .saved_searches
                .iter()
                .find(|own| own.library_id == library_id && same_name(&own.name, &search.name));
            match current {
                None => preview.new_searches.push(search),
                Some(own) if own.filters == search.filters => preview.up_to_date += 1,
                Some(own) => preview.differing.push(DifferingSearch {
                    id: own.id.clone(),
                    name: own.name.clone(),
                    before: own.filters.clone(),
                    after: search.filters,
                }),
            }
        }
        for name in backup.categories {
            if is_pinned(inner, library_id, &name) {
                preview.up_to_date += 1;
            } else {
                preview.new_categories.push(name);
            }
        }
        preview
    }

    /// Whether an import would change any setting.
    pub(super) fn changes(&self, replace: bool) -> bool {
        !self.new_searches.is_empty()
            || !self.new_categories.is_empty()
            || (replace && !self.differing.is_empty())
    }

    /// Makes the changes in memory. The settings are still those the preview compared with.
    pub(super) fn apply(
        &self,
        inner: &mut Inner,
        library_id: &str,
        replace: bool,
    ) -> WrittenSettings {
        let mut written = WrittenSettings {
            added: Vec::new(),
            replaced: Vec::new(),
            categories: self.new_categories.clone(),
        };
        for change in self.differing.iter().filter(|_| replace) {
            if let Some(own) = find(inner, library_id, &change.id) {
                own.filters = change.after.clone();
                written.replaced.push(change.clone());
            }
        }
        for search in &self.new_searches {
            let search = SavedSearch {
                id: Uuid::new_v4().to_string(),
                library_id: library_id.into(),
                name: search.name.clone(),
                filters: search.filters.clone(),
            };
            written.added.push(search.clone());
            inner.saved_searches.push(search);
        }
        for name in &self.new_categories {
            inner.pinned_categories.push(PinnedCategory {
                library_id: library_id.into(),
                name: name.clone(),
            });
        }
        written
    }
}

fn is_pinned(inner: &Inner, library_id: &str, name: &str) -> bool {
    let mut pins = inner.pinned_categories.iter();
    pins.any(|pin| pin.library_id == library_id && pin.name == name)
}

fn find<'a>(inner: &'a mut Inner, library_id: &str, id: &str) -> Option<&'a mut SavedSearch> {
    let mut searches = inner.saved_searches.iter_mut();
    searches.find(|search| search.library_id == library_id && search.id == id)
}

impl WrittenSettings {
    pub(super) fn done(&self) -> SettingsDone {
        SettingsDone {
            searches: self.added.len() + self.replaced.len(),
            categories: self.categories.len(),
            left: false,
        }
    }

    /// Takes the changes back in memory and returns the names of the searches that were changed since and stay. What is
    /// already back, or was deleted since, counts as taken back.
    pub(super) fn undo(&self, inner: &mut Inner, library_id: &str) -> Vec<String> {
        let mut kept = Vec::new();
        for added in &self.added {
            match find(inner, library_id, &added.id) {
                Some(own) if *own == *added => {
                    inner.saved_searches.retain(|search| search.id != added.id)
                }
                Some(own) => kept.push(own.name.clone()),
                None => {}
            }
        }
        for change in &self.replaced {
            match find(inner, library_id, &change.id) {
                Some(own) if own.filters == change.after => own.filters = change.before.clone(),
                Some(own) if own.filters != change.before => kept.push(own.name.clone()),
                _ => {}
            }
        }
        inner
            .pinned_categories
            .retain(|pin| pin.library_id != library_id || !self.categories.contains(&pin.name));
        kept
    }
}

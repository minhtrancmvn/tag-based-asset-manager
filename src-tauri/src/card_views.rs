//! From where 3D models are looked at on their cards, kept in `card-views.json` (docs/design/card-view.md).
//!
//! Only for showing, and only the page uses the paths; native never opens one. They were chosen by the user, so a file
//! that can't be read is an error and is not replaced.

use crate::app_data_file::{AppDataFile, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "card-views.json";
const UNREADABLE: &str = "The views of the cards could not be read";

/// Library ID to the views by path: the direction to look from, and the quarter turns of the model.
type CardViews = BTreeMap<String, BTreeMap<String, [f64; 4]>>;

#[derive(Serialize, Deserialize)]
struct ViewsFile {
    version: u32,
    views: CardViews,
}

#[derive(Clone)]
pub struct CardViewStore(AppDataFile);

impl CardViewStore {
    pub fn new(app_data: &Path) -> Self {
        Self(AppDataFile::new(app_data, FILE))
    }

    fn load(&self) -> Result<CardViews, String> {
        let Some(bytes) = self.0.read_existing().map_err(|()| UNREADABLE)? else {
            return Ok(CardViews::new());
        };
        serde_json::from_slice::<ViewsFile>(&bytes)
            .ok()
            .filter(|file| file.version == VERSION)
            .map(|file| file.views)
            .ok_or_else(|| UNREADABLE.into())
    }

    fn save(&self, views: CardViews) -> Result<(), String> {
        self.load()?;
        let file = ViewsFile {
            version: VERSION,
            views,
        };
        // Not pretty: four numbers on lines of their own would take most of the room.
        let bytes = serde_json::to_vec(&file).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("There are too many cards with a view of their own".into());
        }
        self.0
            .save(&bytes)
            .map_err(|error| format!("The view of the card could not be saved: {error}"))
    }
}

#[tauri::command]
pub async fn load_card_views(store: State<'_, CardViewStore>) -> Result<CardViews, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_card_views(
    views: CardViews,
    store: State<'_, CardViewStore>,
) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(views))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the page sends; `cardViews.test.tsx` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/card-views.json");

    #[test]
    fn views_are_loaded_unchanged_and_replaced_by_the_next_save() {
        let data = tempfile::tempdir().unwrap();
        let store = CardViewStore::new(data.path());
        assert_eq!(store.load(), Ok(CardViews::new()));
        let sample: CardViews = serde_json::from_str(SAMPLE).unwrap();
        for next in [sample, CardViews::new()] {
            store.save(next.clone()).unwrap();
            assert_eq!(CardViewStore::new(data.path()).load(), Ok(next));
        }
    }

    #[test]
    fn a_file_that_cannot_be_read_is_never_replaced() {
        let data = tempfile::tempdir().unwrap();
        let store = CardViewStore::new(data.path());
        for text in [
            "{",
            r#"{"version":2,"views":{}}"#,
            r#"{"version":1,"views":{"a":{"b":[1]}}}"#,
        ] {
            fs::write(data.path().join(FILE), text).unwrap();
            assert!(store.load().is_err());
            assert!(store.save(CardViews::new()).is_err());
            assert_eq!(fs::read_to_string(data.path().join(FILE)).unwrap(), *text);
        }
    }

    #[test]
    fn hundreds_of_cards_fit_and_too_many_leave_the_earlier_ones() {
        let data = tempfile::tempdir().unwrap();
        let store = CardViewStore::new(data.path());
        let many = |count: usize| {
            let views = (0..count)
                .map(|index| {
                    (
                        format!("Models/Some folder/part {index}.stl"),
                        [-0.123, 0.456, -0.789, 1.0],
                    )
                })
                .collect();
            CardViews::from([("a".to_string(), views)])
        };
        store.save(many(900)).unwrap();
        assert!(store.save(many(20_000)).is_err());
        assert_eq!(store.load(), Ok(many(900)));
    }
}

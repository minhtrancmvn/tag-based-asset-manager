//! The languages last chosen in the video player, remembered between starts in `player.json` (docs/design/remember-language.md).
//!
//! A file that is missing, damaged or of another version counts as "nothing remembered".

use crate::app_data_file::AppDataFile;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;

const VERSION: u32 = 1;
const FILE: &str = "player.json";
/// Longer than any language code in use.
const MAX_CODE: usize = 35;

/// Codes such as `vi` or `pt-BR`; which track one means is decided in `src/playerPrefs.ts`.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct PlayerPrefs {
    sound: Option<String>,
    /// Empty for a subtitle file that names no language.
    subtitles: Option<String>,
}

fn is_code(text: &str) -> bool {
    let mut parts = text.split('-');
    let word = |part: &str| {
        (1..=8).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_alphanumeric())
    };
    text.len() <= MAX_CODE
        && parts.next().is_some_and(|language| {
            language.len() >= 2 && word(language) && !language.bytes().any(|b| b.is_ascii_digit())
        })
        && parts.all(word)
}

impl PlayerPrefs {
    fn is_valid(&self) -> bool {
        self.sound.as_deref().is_none_or(is_code)
            && self
                .subtitles
                .as_deref()
                .is_none_or(|code| code.is_empty() || is_code(code))
    }
}

#[derive(Serialize, Deserialize)]
struct PlayerFile {
    version: u32,
    player: PlayerPrefs,
}

#[derive(Clone)]
pub struct PlayerStore(AppDataFile);

impl PlayerStore {
    pub fn new(app_data: &Path) -> Self {
        Self(AppDataFile::new(app_data, FILE))
    }

    fn load(&self) -> Option<PlayerPrefs> {
        let file: PlayerFile = serde_json::from_slice(&self.0.read()?).ok()?;
        (file.version == VERSION && file.player.is_valid()).then_some(file.player)
    }

    fn save(&self, player: PlayerPrefs) -> Result<(), String> {
        if !player.is_valid() {
            return Err("Not a language code".into());
        }
        let file = PlayerFile {
            version: VERSION,
            player,
        };
        let bytes = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
        self.0
            .save(&bytes)
            .map_err(|error| format!("Could not save the chosen languages: {error}"))
    }
}

#[tauri::command]
pub async fn load_player_prefs(
    store: State<'_, PlayerStore>,
) -> Result<Option<PlayerPrefs>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_player_prefs(
    player: PlayerPrefs,
    store: State<'_, PlayerStore>,
) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(player))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the page sends; `playerPrefs.test.ts` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/player-prefs.json");

    fn prefs(sound: Option<&str>, subtitles: Option<&str>) -> PlayerPrefs {
        PlayerPrefs {
            sound: sound.map(str::to_string),
            subtitles: subtitles.map(str::to_string),
        }
    }

    #[test]
    fn chosen_languages_are_loaded_unchanged_and_replaced_by_the_next() {
        let folder = tempfile::tempdir().unwrap();
        let store = PlayerStore::new(folder.path());
        assert_eq!(store.load(), None);
        let sample: PlayerPrefs = serde_json::from_str(SAMPLE).unwrap();
        let sent: serde_json::Value = serde_json::from_str(SAMPLE).unwrap();
        assert_eq!(serde_json::to_value(&sample).unwrap(), sent);
        for next in [sample, prefs(None, Some("pt-BR")), prefs(None, None)] {
            store.save(next.clone()).unwrap();
            assert_eq!(PlayerStore::new(folder.path()).load(), Some(next));
        }
        // No temporary file is left behind.
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[test]
    fn only_language_codes_are_accepted() {
        let folder = tempfile::tempdir().unwrap();
        let store = PlayerStore::new(folder.path());
        for code in [
            "",
            "e",
            "en/us",
            "../x",
            "12",
            "en-",
            "en--us",
            "tiếng",
            &"a-b".repeat(20),
        ] {
            assert!(store.save(prefs(Some(code), None)).is_err(), "{code}");
            assert_eq!(store.save(prefs(None, Some(code))).is_ok(), code.is_empty());
        }
    }

    #[test]
    fn a_damaged_unknown_or_newer_file_counts_as_nothing_remembered() {
        let folder = tempfile::tempdir().unwrap();
        let store = PlayerStore::new(folder.path());
        for text in [
            "{".to_string(),
            format!(r#"{{"version":2,"player":{SAMPLE}}}"#),
            r#"{"version":1,"player":{"sound":"not a code","subtitles":null}}"#.to_string(),
            " ".repeat(65 * 1024),
        ] {
            fs::write(folder.path().join(FILE), &text).unwrap();
            assert_eq!(store.load(), None);
        }
        store.save(prefs(Some("vi"), None)).unwrap();
        assert_eq!(store.load(), Some(prefs(Some("vi"), None)));
    }
}

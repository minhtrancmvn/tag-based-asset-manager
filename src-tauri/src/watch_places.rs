//! Where each film was stopped, kept in `watch-places.json` in the app's data folder (docs/design/continue-film.md).
//!
//! A film is known by a hash of its library, its scanned size and time, so it keeps its place when it is renamed or
//! moved, and the file holds no name and no path. A place only decides where the player starts; nothing else is read
//! from it. The store holds its own lock, which is never taken with the backend lock held; nothing here touches a library.

use crate::app_data_file::AppDataFile;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

const VERSION: u32 = 1;
const FILE: &str = "watch-places.json";
/// All libraries together; the films not watched for the longest time go first.
const MAX_FILMS: usize = 200;
/// Longer than any film, in seconds.
const MAX_LENGTH: f64 = 10_000_000.0;

/// In seconds. Which places are worth keeping is decided in `src/watchPlace.ts`.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct WatchPlace {
    at: f64,
    length: f64,
}

impl WatchPlace {
    fn is_valid(&self) -> bool {
        self.length > 0.0 && self.length < MAX_LENGTH && (0.0..=self.length).contains(&self.at)
    }
}

/// The size and time the scan gave a file.
#[derive(Clone, Debug)]
pub(crate) struct Film {
    pub(crate) size_bytes: u64,
    pub(crate) modified_at: String,
}

impl Film {
    fn code(&self, library_id: &str) -> String {
        let mut hash = Sha256::new();
        for part in [library_id, &self.modified_at] {
            hash.update((part.len() as u64).to_le_bytes());
            hash.update(part.as_bytes());
        }
        hash.update(self.size_bytes.to_le_bytes());
        format!("{:x}", hash.finalize())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    library_id: String,
    film: String,
    #[serde(flatten)]
    place: WatchPlace,
    /// Seconds since 1970.
    watched: u64,
}

#[derive(Serialize, Deserialize)]
struct PlacesFile {
    version: u32,
    /// The film watched last comes last.
    films: Vec<Entry>,
}

#[derive(Default)]
struct Places {
    /// Read from the file at the first use.
    films: Option<Vec<Entry>>,
    /// Libraries removed in this run; a save still on its way for one is refused.
    removed: HashSet<String>,
}

#[derive(Clone)]
pub(crate) struct WatchPlaces {
    file: AppDataFile,
    places: Arc<Mutex<Places>>,
}

impl WatchPlaces {
    pub(crate) fn new(app_data: &Path) -> Self {
        Self {
            file: AppDataFile::new(app_data, FILE),
            places: Arc::default(),
        }
    }

    pub(crate) fn load(&self, library_id: &str, film: &Film) -> Option<WatchPlace> {
        let code = film.code(library_id);
        let mut places = self.lock();
        let films = self.films(&mut places);
        films
            .iter()
            .find(|entry| entry.film == code)
            .map(|entry| entry.place)
    }

    /// Keeps the place of one film, or forgets it. A failed write still counts until the app is closed.
    pub(crate) fn save(
        &self,
        library_id: &str,
        film: &Film,
        place: Option<WatchPlace>,
    ) -> Result<(), String> {
        if place.is_some_and(|place| !place.is_valid()) {
            return Err("Not a place in a film".into());
        }
        let code = film.code(library_id);
        let mut places = self.lock();
        if places.removed.contains(library_id) {
            return Ok(());
        }
        let films = self.films(&mut places);
        let before = films.len();
        films.retain(|entry| entry.film != code);
        if place.is_none() && films.len() == before {
            return Ok(());
        }
        if let Some(place) = place {
            films.push(Entry {
                library_id: library_id.into(),
                film: code,
                place,
                watched: now(),
            });
            films.drain(..films.len().saturating_sub(MAX_FILMS));
        }
        self.write(films)
    }

    /// Forgets the films of a removed library. If the write fails, `sweep` does it at the next start.
    pub(crate) fn remove(&self, library_id: &str) {
        let mut places = self.lock();
        places.removed.insert(library_id.into());
        self.keep_only(&mut places, |entry| entry.library_id != library_id);
    }

    /// Forgets the films of libraries that are no longer in the app.
    pub(crate) fn sweep(&self, library_ids: &[String]) {
        self.keep_only(&mut self.lock(), |entry| {
            library_ids.contains(&entry.library_id)
        });
    }

    fn keep_only(&self, places: &mut Places, keep: impl Fn(&Entry) -> bool) {
        let films = self.films(places);
        let before = films.len();
        films.retain(keep);
        if films.len() != before {
            let _ = self.write(films);
        }
    }

    fn lock(&self) -> MutexGuard<'_, Places> {
        self.places.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A file that is missing, damaged or of another version counts as empty.
    fn films<'a>(&self, places: &'a mut Places) -> &'a mut Vec<Entry> {
        places.films.get_or_insert_with(|| {
            self.file
                .read()
                .and_then(|bytes| serde_json::from_slice::<PlacesFile>(&bytes).ok())
                .filter(|file| {
                    file.version == VERSION && file.films.iter().all(|entry| entry.place.is_valid())
                })
                .map(|file| file.films)
                .unwrap_or_default()
        })
    }

    fn write(&self, films: &[Entry]) -> Result<(), String> {
        let file = PlacesFile {
            version: VERSION,
            films: films.to_vec(),
        };
        let bytes = serde_json::to_vec(&file).map_err(|error| error.to_string())?;
        self.file
            .save(&bytes)
            .map_err(|error| format!("Could not save the place in the film: {error}"))
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// The exact object the page gets and sends; `watchPlace.test.ts` pins the same file.
    const SAMPLE: &str = include_str!("../../fixtures/watch-place.json");

    fn film(size_bytes: u64) -> Film {
        Film {
            size_bytes,
            modified_at: "2026-12-28T06:00:00.000Z".into(),
        }
    }

    fn place(at: f64) -> Option<WatchPlace> {
        Some(WatchPlace { at, length: 7200.0 })
    }

    #[test]
    fn a_place_is_kept_for_the_next_start_replaced_and_forgotten() {
        let folder = tempfile::tempdir().unwrap();
        let places = WatchPlaces::new(folder.path());
        let next_start = || WatchPlaces::new(folder.path());
        assert_eq!(places.load("one", &film(5)), None);
        // Forgetting what was never kept writes nothing.
        places.save("one", &film(5), None).unwrap();
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 0);

        let sample: WatchPlace = serde_json::from_str(SAMPLE).unwrap();
        let sent: serde_json::Value = serde_json::from_str(SAMPLE).unwrap();
        assert_eq!(serde_json::to_value(sample).unwrap(), sent);
        for kept in [Some(sample), place(90.0), None] {
            places.save("one", &film(5), kept).unwrap();
            assert_eq!(places.load("one", &film(5)), kept);
            assert_eq!(next_start().load("one", &film(5)), kept);
        }
        // No temporary file is left behind.
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_film_is_known_by_library_size_and_time() {
        let folder = tempfile::tempdir().unwrap();
        let places = WatchPlaces::new(folder.path());
        places.save("one", &film(5), place(90.0)).unwrap();
        let later = Film {
            modified_at: "2026-12-28T06:00:01.000Z".into(),
            ..film(5)
        };
        assert_eq!(places.load("two", &film(5)), None);
        assert_eq!(places.load("one", &film(6)), None);
        assert_eq!(places.load("one", &later), None);
        assert_eq!(places.load("one", &film(5)), place(90.0));
    }

    #[test]
    fn only_the_films_watched_last_are_kept_and_the_file_stays_readable() {
        let folder = tempfile::tempdir().unwrap();
        let places = WatchPlaces::new(folder.path());
        let library = "9b2f0c1e-6a57-4c0b-9a51-0d6a4f1f2b33";
        for size in 0..MAX_FILMS as u64 {
            let at = Some(WatchPlace {
                at: 6_543.123_456_789_012,
                length: 7_654.123_456_789_012,
            });
            places.save(library, &film(size), at).unwrap();
        }
        // Watched again, so film 1 is now the oldest.
        places.save(library, &film(0), place(100.0)).unwrap();
        places.save(library, &film(9_999), place(100.0)).unwrap();
        let next = WatchPlaces::new(folder.path());
        assert_eq!(next.load(library, &film(1)), None);
        assert_eq!(next.load(library, &film(0)), place(100.0));
        assert_eq!(next.load(library, &film(9_999)), place(100.0));
        assert_eq!(next.lock().films.as_ref().unwrap().len(), MAX_FILMS);
    }

    #[test]
    fn a_removed_library_takes_its_films_along_and_a_late_save_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let places = WatchPlaces::new(folder.path());
        for library in ["one", "two", "three"] {
            places.save(library, &film(5), place(90.0)).unwrap();
        }
        places.remove("one");
        places.save("one", &film(5), place(95.0)).unwrap();
        let next = WatchPlaces::new(folder.path());
        assert_eq!(next.load("one", &film(5)), None);
        assert_eq!(next.load("two", &film(5)), place(90.0));
        next.sweep(&["three".into()]);
        let after = WatchPlaces::new(folder.path());
        assert_eq!(after.load("two", &film(5)), None);
        assert_eq!(after.load("three", &film(5)), place(90.0));
    }

    #[test]
    fn the_file_names_no_film() {
        let folder = tempfile::tempdir().unwrap();
        let places = WatchPlaces::new(folder.path());
        places.save("one", &film(5), place(90.0)).unwrap();
        let file: serde_json::Value =
            serde_json::from_slice(&fs::read(folder.path().join(FILE)).unwrap()).unwrap();
        let entry = file["films"][0].as_object().unwrap();
        let mut keys: Vec<_> = entry.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["at", "film", "length", "libraryId", "watched"]);
        assert_eq!(entry["film"].as_str().unwrap().len(), 64);
    }

    #[test]
    fn impossible_places_are_refused_and_a_damaged_file_counts_as_empty() {
        let folder = tempfile::tempdir().unwrap();
        let places = WatchPlaces::new(folder.path());
        for (at, length) in [
            (-1.0, 10.0),
            (11.0, 10.0),
            (0.0, 0.0),
            (f64::NAN, 10.0),
            (1.0, f64::INFINITY),
        ] {
            let wrong = Some(WatchPlace { at, length });
            assert!(places.save("one", &film(5), wrong).is_err());
        }
        for text in [
            "{".to_string(),
            r#"{"version":2,"films":[]}"#.to_string(),
            r#"{"version":1,"films":[{"libraryId":"one","film":"x","at":9,"length":1,"watched":0}]}"#.to_string(),
            " ".repeat(65 * 1024),
        ] {
            fs::write(folder.path().join(FILE), &text).unwrap();
            let next = WatchPlaces::new(folder.path());
            assert_eq!(next.load("one", &film(5)), None);
            next.save("one", &film(5), place(90.0)).unwrap();
            assert_eq!(WatchPlaces::new(folder.path()).load("one", &film(5)), place(90.0));
        }
    }
}

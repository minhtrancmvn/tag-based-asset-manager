//! The programs last used through "Open with", remembered for each file type in `programs.json` (docs/design/open-with.md).
//!
//! A file that is missing, damaged or of another version counts as "nothing remembered".

use crate::app_data_file::{AppDataFile, MAX_BYTES};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};

const VERSION: u32 = 1;
const FILE: &str = "programs.json";
const PROGRAMS_PER_TYPE: usize = 5;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Program {
    /// The application on macOS. On Windows the `.exe`, or whatever name the system gives a program it offers.
    pub path: String,
    pub name: String,
    /// Chosen in the file window. Windows starts such a program directly, not through its list for the file type.
    pub by_hand: bool,
}

impl Program {
    pub fn is_same(&self, other: &Self) -> bool {
        if cfg!(windows) {
            self.path.to_lowercase() == other.path.to_lowercase()
        } else {
            self.path == other.path
        }
    }
}

#[derive(Serialize, Deserialize)]
struct FileType {
    /// In lower case and without the dot; empty for files without one.
    extension: String,
    /// The latest first.
    programs: Vec<Program>,
}

#[derive(Serialize, Deserialize)]
struct ProgramsFile {
    version: u32,
    /// The latest first, so the types unused for longest go when the file gets too large.
    types: Vec<FileType>,
}

#[derive(Clone)]
pub struct ProgramStore {
    file: AppDataFile,
    change: Arc<Mutex<()>>,
}

impl ProgramStore {
    pub fn new(app_data: &Path) -> Self {
        Self {
            file: AppDataFile::new(app_data, FILE),
            change: Arc::default(),
        }
    }

    fn load(&self) -> Vec<FileType> {
        self.file
            .read()
            .and_then(|bytes| serde_json::from_slice::<ProgramsFile>(&bytes).ok())
            .filter(|file| file.version == VERSION)
            .map_or_else(Vec::new, |file| file.types)
    }

    /// The latest first.
    pub(crate) fn used_for(&self, extension: &str) -> Vec<Program> {
        self.load()
            .into_iter()
            .find(|kind| kind.extension == extension)
            .map_or_else(Vec::new, |kind| kind.programs)
    }

    pub(crate) fn remember(&self, extensions: &[&str], program: &Program) -> Result<(), String> {
        let _one_at_a_time = self.change.lock().unwrap_or_else(PoisonError::into_inner);
        let mut types = self.load();
        for extension in extensions {
            let mut programs = types
                .iter()
                .position(|kind| kind.extension == *extension)
                .map_or_else(Vec::new, |index| types.remove(index).programs);
            programs.retain(|known| !known.is_same(program));
            programs.insert(0, program.clone());
            programs.truncate(PROGRAMS_PER_TYPE);
            types.insert(
                0,
                FileType {
                    extension: (*extension).to_string(),
                    programs,
                },
            );
        }
        let mut file = ProgramsFile {
            version: VERSION,
            types,
        };
        loop {
            let bytes = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
            if bytes.len() as u64 <= MAX_BYTES {
                return self.file.save(&bytes);
            }
            file.types.pop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn program(name: &str) -> Program {
        Program {
            path: format!("/Applications/{name}.app"),
            name: name.into(),
            by_hand: false,
        }
    }

    fn names(store: &ProgramStore, extension: &str) -> Vec<String> {
        store
            .used_for(extension)
            .into_iter()
            .map(|program| program.name)
            .collect()
    }

    #[test]
    fn the_last_five_programs_of_each_type_are_remembered_with_the_latest_first() {
        let folder = tempfile::tempdir().unwrap();
        let store = ProgramStore::new(folder.path());
        assert!(names(&store, "stl").is_empty());
        for name in ["A", "B", "C", "A", "D", "E", "F"] {
            store.remember(&["stl"], &program(name)).unwrap();
        }
        store.remember(&["3mf", "stl"], &program("B")).unwrap();
        let store = ProgramStore::new(folder.path());
        assert_eq!(names(&store, "stl"), ["B", "F", "E", "D", "A"]);
        assert_eq!(names(&store, "3mf"), ["B"]);
        assert!(names(&store, "").is_empty());
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_damaged_or_newer_file_counts_as_empty_and_is_replaced() {
        let folder = tempfile::tempdir().unwrap();
        let store = ProgramStore::new(folder.path());
        for text in [
            "{",
            r#"{"version":2,"types":[]}"#,
            r#"{"version":1,"types":[{"extension":"stl"}]}"#,
        ] {
            fs::write(folder.path().join(FILE), text).unwrap();
            assert!(names(&store, "stl").is_empty());
        }
        store.remember(&["stl"], &program("A")).unwrap();
        assert_eq!(names(&store, "stl"), ["A"]);
    }

    #[test]
    fn the_types_unused_for_longest_go_before_the_file_gets_too_large_to_read() {
        let folder = tempfile::tempdir().unwrap();
        let store = ProgramStore::new(folder.path());
        let long = program(&"x".repeat(3000));
        for index in 0..30 {
            store.remember(&[&format!("t{index}")], &long).unwrap();
        }
        assert_eq!(store.used_for("t29").len(), 1);
        assert!(store.used_for("t0").is_empty());
    }
}

//! One small file in the app's data folder that remembers something between starts, apart from `settings.json`: saving
//! it never waits for the backend lock, never counts as a library change, and never touches a library.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use uuid::Uuid;

/// The real files are under 1 KiB.
pub(crate) const MAX_BYTES: u64 = 64 * 1024;

#[derive(Clone)]
pub struct AppDataFile {
    path: PathBuf,
    /// One save at a time.
    write: Arc<Mutex<()>>,
}

impl AppDataFile {
    pub fn new(app_data: &Path, name: &str) -> Self {
        Self {
            path: app_data.join(name),
            write: Arc::default(),
        }
    }

    /// `None` when there is no usable file.
    pub fn read(&self) -> Option<Vec<u8>> {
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
        Some(bytes)
    }

    /// For a file that holds what the user chose: `Ok(None)` only when there is none, and an error when there is one that
    /// can't be read, so that it is not replaced.
    pub fn read_existing(&self) -> Result<Option<Vec<u8>>, ()> {
        match self.read() {
            Some(bytes) => Ok(Some(bytes)),
            None => match fs::symlink_metadata(&self.path) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                _ => Err(()),
            },
        }
    }

    /// Writes the whole file through a temporary one, so a crash leaves the previous content.
    pub fn save(&self, bytes: &[u8]) -> Result<(), String> {
        let _one_at_a_time = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        let folder = self.path.parent().ok_or("Invalid path")?;
        let name = self.path.file_stem().ok_or("Invalid path")?;
        fs::create_dir_all(folder).map_err(|error| error.to_string())?;
        let temp = folder.join(format!(".{}-{}.tmp", name.display(), Uuid::new_v4()));
        let written = (|| {
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)?;
            out.write_all(bytes)?;
            out.sync_all()?;
            drop(out);
            fs::rename(&temp, &self.path)
        })();
        if written.is_err() {
            let _ = fs::remove_file(&temp);
        }
        written.map_err(|error| error.to_string())
    }
}

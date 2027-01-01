//! Lists what is in a ZIP file, without unpacking anything. Rules: `docs/design/look-in-zip.md`.
//!
//! Only the table of contents is read. Unlike `unpack.rs` this refuses nothing that is merely unsafe to unpack: the paths
//! are shown as text and never used.

use super::unpack::{is_helper, open_archive, Refused, DAMAGED, MAX_PATH_BYTES};
use serde::Serialize;

pub(super) const IN_CLOUD: &str =
    "This ZIP file is only in the cloud. Download it first to see what is in it.";
pub(super) const STOPPED: &str = "Another file was selected.";

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipEntry {
    /// With `/` between folders, without one at the end.
    pub(super) path: String,
    pub(super) is_folder: bool,
    /// Unpacked, as the ZIP states it. 0 for a folder.
    pub(super) size_bytes: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipContents {
    /// In the order of the ZIP. A folder may show only in the path of a file.
    pub(super) entries: Vec<ZipEntry>,
    /// Something in it needs a password.
    pub(super) protected: bool,
}

/// The message names why it can't be listed.
pub(super) fn read(
    file: std::fs::File,
    is_stopped: &dyn Fn() -> bool,
) -> Result<ZipContents, String> {
    let sentence = |reason: &str| format!("This ZIP file can't be shown: {reason}.");
    let (archive, _, _) = open_archive(file).map_err(|refused| match refused {
        Refused::Stopped => STOPPED.to_string(),
        Refused::Reason(reason) => sentence(&reason),
    })?;
    let mut contents = ZipContents {
        entries: Vec::with_capacity(archive.len()),
        protected: false,
    };
    for index in 0..archive.len() {
        if is_stopped() {
            return Err(STOPPED.to_string());
        }
        let entry = archive
            .by_index_data(index)
            .map_err(|_| sentence(DAMAGED))?;
        // Also keeps the number of folders inside each other small.
        if entry.name_raw().len() > MAX_PATH_BYTES {
            return Err(sentence("a path in it is too long"));
        }
        let name = entry.name().map_err(|_| sentence(DAMAGED))?;
        let names: Vec<_> = name
            .split('/')
            .filter(|name| !name.is_empty() && *name != ".")
            .collect();
        if names.is_empty() || names.iter().any(|name| is_helper(name)) {
            continue;
        }
        let is_folder =
            name.ends_with('/') || entry.unix_mode().unwrap_or(0) & 0o170_000 == 0o040_000;
        contents.protected |= entry.encrypted();
        contents.entries.push(ZipEntry {
            path: names.join("/"),
            is_folder,
            size_bytes: if is_folder { 0 } else { entry.size() },
        });
    }
    Ok(contents)
}

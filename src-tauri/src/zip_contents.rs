//! Lists what is in a ZIP file, without unpacking anything (`docs/design/look-in-zip.md`), and reads one file of it into
//! memory for a preview (`docs/design/preview-in-zip.md`).
//!
//! For the list only the table of contents is read. Unlike `unpack.rs` this refuses nothing that is merely unsafe to unpack: the paths
//! are shown as text and never used.

use super::unpack::{is_helper, open_archive, Refused, DAMAGED, MAX_PATH_BYTES};
use serde::Serialize;
use std::io::Read;
use zip::result::ZipError;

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

/// The path as the list shows it, or none for what it leaves out.
fn shown_path(name: &str) -> Option<String> {
    let names: Vec<_> = name
        .split('/')
        .filter(|name| !name.is_empty() && *name != ".")
        .collect();
    (!names.is_empty() && !names.iter().any(|name| is_helper(name))).then(|| names.join("/"))
}

/// How much of a file is read into memory.
pub(super) enum Amount<'a> {
    /// All of it, or the message when it is longer.
    Whole(u64, &'a str),
    /// At most that many bytes from its start.
    Beginning(u64),
}

/// Unpacks the file that the list shows as `inside` into memory. The size the ZIP states is not trusted.
pub(super) fn read_item(
    file: std::fs::File,
    inside: &str,
    amount: Amount<'_>,
    is_stopped: &dyn Fn() -> bool,
) -> Result<Vec<u8>, String> {
    let damaged = || format!("This ZIP file can't be shown: {DAMAGED}.");
    let (mut archive, _, left) = open_archive(file).map_err(|refused| match refused {
        Refused::Stopped => STOPPED.to_string(),
        Refused::Reason(reason) => format!("This ZIP file can't be shown: {reason}."),
    })?;
    let mut found = None;
    for index in 0..archive.len() {
        let entry = archive.by_index_data(index).map_err(|_| damaged())?;
        let name = entry.name().map_err(|_| damaged())?;
        if !name.ends_with('/') && shown_path(&name).as_deref() == Some(inside) {
            if entry.encrypted() {
                return Err("This file is protected with a password.".to_string());
            }
            found = Some(index);
            break;
        }
    }
    let index = found.ok_or("This file is no longer in the ZIP file.")?;
    left.set(u64::MAX);
    let mut entry = archive.by_index(index).map_err(|error| match error {
        ZipError::UnsupportedArchive(_) | ZipError::CompressionMethodNotSupported(_) => {
            "This file is packed in a way that the app can't read.".to_string()
        }
        _ => damaged(),
    })?;
    let most = match amount {
        Amount::Whole(most, _) => most + 1,
        Amount::Beginning(most) => most,
    };
    let mut bytes = Vec::new();
    while (bytes.len() as u64) < most {
        if is_stopped() {
            return Err(STOPPED.to_string());
        }
        let step = (most - bytes.len() as u64).min(1024 * 1024);
        // At the end of the file this also compares its checksum.
        let read = entry.by_ref().take(step).read_to_end(&mut bytes);
        if read.map_err(|_| "This file in the ZIP is damaged.")? == 0 {
            break;
        }
    }
    match amount {
        Amount::Whole(most, too_large) if bytes.len() as u64 > most => Err(too_large.to_string()),
        _ => Ok(bytes),
    }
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
        let Some(path) = shown_path(&name) else {
            continue;
        };
        let is_folder =
            name.ends_with('/') || entry.unix_mode().unwrap_or(0) & 0o170_000 == 0o040_000;
        contents.protected |= entry.encrypted();
        contents.entries.push(ZipEntry {
            path,
            is_folder,
            size_bytes: if is_folder { 0 } else { entry.size() },
        });
    }
    Ok(contents)
}

//! The macOS part of pasting files: the file address of each item, as Finder writes it.

use super::*;
use objc2_app_kit::NSPasteboard;
use objc2_foundation::{ns_string, NSURL};

pub(super) fn read() -> Result<Vec<PathBuf>, String> {
    read_from(&NSPasteboard::generalPasteboard())
}

pub(super) fn read_from(clipboard: &NSPasteboard) -> Result<Vec<PathBuf>, String> {
    let kind = ns_string!("public.file-url");
    // The kinds can be seen even when macOS keeps the contents back.
    let has_files = clipboard
        .types()
        .is_some_and(|kinds| kinds.containsObject(kind));
    if !has_files {
        return Ok(Vec::new());
    }
    let items = clipboard
        .pasteboardItems()
        .filter(|items| !items.is_empty())
        .ok_or(REFUSED)?;
    items
        .iter()
        .map(|item| {
            let address = item.stringForType(kind).ok_or(REFUSED)?;
            let url = NSURL::URLWithString(&address).ok_or("An address on it is damaged")?;
            // Finder may name a file by its number on the drive.
            let path = url
                .filePathURL()
                .and_then(|url| url.path())
                .or_else(|| url.path())
                .ok_or("An address on it is damaged")?;
            Ok(PathBuf::from(path.to_string()))
        })
        .collect()
}

const REFUSED: &str = "macOS did not hand over all of the files. If it asked whether the app may paste, allow it. Otherwise save the items to a folder first and copy them there";

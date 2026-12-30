//! The macOS part of copying files: one file address for each item, as Finder does it.

use super::*;
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_app_kit::{NSPasteboard, NSPasteboardWriting};
use objc2_foundation::{NSArray, NSString, NSURL};

pub(super) fn put(paths: &[PathBuf]) -> Result<(), String> {
    write(&NSPasteboard::generalPasteboard(), paths)
}

pub(super) fn write(clipboard: &NSPasteboard, paths: &[PathBuf]) -> Result<(), String> {
    let addresses: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = paths
        .iter()
        .map(|path| {
            let name = NSString::from_str(&path.to_string_lossy());
            ProtocolObject::from_retained(NSURL::fileURLWithPath_isDirectory(&name, path.is_dir()))
        })
        .collect();
    clipboard.clearContents();
    if clipboard.writeObjects(&NSArray::from_retained_slice(&addresses)) {
        Ok(())
    } else {
        Err("macOS refused the files".into())
    }
}

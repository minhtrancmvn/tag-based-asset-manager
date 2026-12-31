//! The Windows part of pasting files: the list of paths that File Explorer and other programs put on the clipboard.
//! Items without a path, such as files inside an open ZIP, are not in it.

use super::*;
use std::time::Duration;
use windows::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
};
use windows::Win32::System::Ole::CF_HDROP;
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

const TRIES: u32 = 10;
const PAUSE: Duration = Duration::from_millis(50);
const HOW_MANY: u32 = u32::MAX;

struct Open;
impl Open {
    /// Another program, often a clipboard manager, can hold the clipboard for a moment.
    fn patiently() -> Result<Self, String> {
        for _ in 1..TRIES {
            // SAFETY: balanced in `drop`.
            if unsafe { OpenClipboard(None) }.is_ok() {
                return Ok(Self);
            }
            std::thread::sleep(PAUSE);
        }
        // SAFETY: as above.
        unsafe { OpenClipboard(None) }.map_err(|error| error.to_string())?;
        Ok(Self)
    }
}
impl Drop for Open {
    fn drop(&mut self) {
        // SAFETY: this thread opened it.
        let _ = unsafe { CloseClipboard() };
    }
}

pub(in crate::backend) fn read() -> Result<Vec<PathBuf>, String> {
    let _open = Open::patiently()?;
    let format = u32::from(CF_HDROP.0);
    // SAFETY: the clipboard stays open, and with it the list, until every path was copied out of it.
    unsafe {
        if IsClipboardFormatAvailable(format).is_err() {
            return Ok(Vec::new());
        }
        let list = HDROP(
            GetClipboardData(format)
                .map_err(|error| error.to_string())?
                .0,
        );
        Ok((0..DragQueryFileW(list, HOW_MANY, None))
            .map(|index| {
                let mut name = vec![0; DragQueryFileW(list, index, None) as usize + 1];
                let length = DragQueryFileW(list, index, Some(&mut name)) as usize;
                PathBuf::from(
                    <std::ffi::OsString as std::os::windows::ffi::OsStringExt>::from_wide(
                        &name[..length],
                    ),
                )
            })
            .collect())
    }
}

//! The Windows part of copying files: the shell's own data object, so File Explorer sees what it would put there itself.
//! Nothing marks the files as cut, so a paste always copies.

use super::super::drag_out::Ole;
use super::super::open_with::data_object;
use super::*;
use std::time::Duration;
use windows::Win32::System::Ole::{OleFlushClipboard, OleSetClipboard};

const TRIES: u32 = 10;
const PAUSE: Duration = Duration::from_millis(50);

pub(super) fn put(paths: &[PathBuf]) -> Result<(), String> {
    let _ole = Ole::start()?;
    let files = data_object(paths).map_err(|error| error.to_string())?;
    // Another program, often a clipboard manager, can hold the clipboard for a moment.
    // SAFETY: OLE runs on this thread, and the data object lives through both calls.
    patiently(|| unsafe { OleSetClipboard(&files) })?;
    // Without it the files could only be pasted while the app is open.
    // SAFETY: as above.
    patiently(|| unsafe { OleFlushClipboard() })
}

fn patiently(call: impl Fn() -> windows::core::Result<()>) -> Result<(), String> {
    for _ in 1..TRIES {
        if call().is_ok() {
            return Ok(());
        }
        std::thread::sleep(PAUSE);
    }
    call().map_err(|error| error.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::System::Ole::OleGetClipboard;
    use windows::Win32::UI::Shell::{SHCreateShellItemArrayFromDataObject, SIGDN_FILESYSPATH};

    /// The only test that uses the real clipboard. Never run on a PC in use: it replaces what is there.
    #[test]
    fn files_on_the_clipboard_can_be_read_back() {
        if std::env::var_os("CI").is_none() {
            return;
        }
        let folder = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(folder.path()).unwrap();
        let paths = vec![root.join("Kệ a b.stl"), root.join("Folder")];
        fs::write(&paths[0], "a").unwrap();
        fs::create_dir(&paths[1]).unwrap();
        put(&paths).unwrap();
        let _ole = Ole::start().unwrap();
        // SAFETY: plain COM calls; each name is freed once, after it was read.
        let found: Vec<String> = unsafe {
            let items: windows::Win32::UI::Shell::IShellItemArray =
                SHCreateShellItemArrayFromDataObject(&OleGetClipboard().unwrap()).unwrap();
            (0..items.GetCount().unwrap())
                .map(|index| {
                    let name = items
                        .GetItemAt(index)
                        .unwrap()
                        .GetDisplayName(SIGDN_FILESYSPATH)
                        .unwrap();
                    let text = name.to_string().unwrap();
                    CoTaskMemFree(Some(name.0.cast()));
                    text
                })
                .collect()
        };
        let wanted: Vec<PathBuf> = paths
            .iter()
            .map(|path| fs::canonicalize(path).unwrap())
            .collect();
        let found: Vec<PathBuf> = found
            .iter()
            .map(|path| fs::canonicalize(path).unwrap())
            .collect();
        assert_eq!(found, wanted);
        // Pasting reads them too. In this test, because two of them would fight over the one clipboard.
        let pasted: Vec<PathBuf> = super::super::super::paste_files::system::read()
            .unwrap()
            .iter()
            .map(|path| fs::canonicalize(path).unwrap())
            .collect();
        assert_eq!(pasted, wanted);
    }
}

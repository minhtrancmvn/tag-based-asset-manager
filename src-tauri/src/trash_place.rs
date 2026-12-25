//! Moves one item to the system Trash and says where it landed there, and takes it back from that place. The `trash`
//! crate doesn't return the place. Rules: `docs/design/undo-delete.md`.

use std::path::Path;
#[cfg(not(windows))]
use std::path::PathBuf;

use crate::backend::{rename_new, RenameError};

/// The system call without Finder. Returns the item's place in the Trash, if the system says it.
#[cfg(target_os = "macos")]
pub(crate) fn move_to_trash(path: &Path) -> Result<Option<PathBuf>, String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let text = path
        .to_str()
        .ok_or_else(|| "The path is not valid Unicode".to_string())?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(text));
    let mut landed = None;
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut landed))
        .map_err(|error| format!("trashItemAtURL failed: {error}"))?;
    Ok(landed
        .and_then(|url| url.path())
        .map(|path| PathBuf::from(path.to_string())))
}

#[cfg(windows)]
pub(crate) use recycle_bin::move_to_trash;

#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) fn move_to_trash(path: &Path) -> Result<Option<PathBuf>, String> {
    trash::delete(path)
        .map(|()| None)
        .map_err(|error| error.to_string())
}

/// Renames an item from its place in the Trash to `to`, which must be free.
pub(crate) fn take_back(place: &Path, to: &Path) -> Result<(), RenameError> {
    rename_new(place, to)?;
    // Windows keeps the old path of `$Rxxxxxx.ext` in `$Ixxxxxx.ext` beside it. Without its item it says nothing.
    #[cfg(windows)]
    if let Some(rest) = place
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("$R"))
    {
        let _ = std::fs::remove_file(place.with_file_name(format!("$I{rest}")));
    }
    Ok(())
}

#[cfg(windows)]
mod recycle_bin {
    use crate::shown_path::shown_path;
    use std::cell::RefCell;
    use std::path::{Path, PathBuf};
    use std::rc::Rc;
    use windows::core::{implement, Ref, Result as WinResult, HRESULT, HSTRING, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::UI::Shell::{
        FileOperation, IFileOperation, IFileOperationProgressSink, IFileOperationProgressSink_Impl,
        IShellItem, SHCreateItemFromParsingName, FOF_ALLOWUNDO, FOF_NO_UI, FOF_WANTNUKEWARNING,
        SIGDN_DESKTOPABSOLUTEPARSING,
    };

    #[derive(Default)]
    struct Seen {
        place: Option<PathBuf>,
        error: Option<HRESULT>,
    }

    /// Only listens: `PostDeleteItem` gets the item as it is in the Recycle Bin.
    #[implement(IFileOperationProgressSink)]
    struct Listener(Rc<RefCell<Seen>>);

    #[allow(non_snake_case)]
    impl IFileOperationProgressSink_Impl for Listener_Impl {
        fn PostDeleteItem(
            &self,
            _: u32,
            _: Ref<IShellItem>,
            result: HRESULT,
            landed: Ref<IShellItem>,
        ) -> WinResult<()> {
            let mut seen = self.0.borrow_mut();
            if result.is_err() {
                seen.error = Some(result);
            }
            if let Some(item) = landed.as_ref() {
                // SAFETY: the name is a string the system allocated for the caller, freed once after it was read.
                seen.place = unsafe {
                    item.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING)
                        .ok()
                        .and_then(|name| {
                            let text = name.to_string().ok();
                            CoTaskMemFree(Some(name.0 as *const _));
                            text
                        })
                }
                .map(PathBuf::from);
            }
            Ok(())
        }
        fn StartOperations(&self) -> WinResult<()> {
            Ok(())
        }
        fn FinishOperations(&self, _: HRESULT) -> WinResult<()> {
            Ok(())
        }
        fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> WinResult<()> {
            Ok(())
        }
        fn PostRenameItem(
            &self,
            _: u32,
            _: Ref<IShellItem>,
            _: &PCWSTR,
            _: HRESULT,
            _: Ref<IShellItem>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PreMoveItem(
            &self,
            _: u32,
            _: Ref<IShellItem>,
            _: Ref<IShellItem>,
            _: &PCWSTR,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PostMoveItem(
            &self,
            _: u32,
            _: Ref<IShellItem>,
            _: Ref<IShellItem>,
            _: &PCWSTR,
            _: HRESULT,
            _: Ref<IShellItem>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PreCopyItem(
            &self,
            _: u32,
            _: Ref<IShellItem>,
            _: Ref<IShellItem>,
            _: &PCWSTR,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PostCopyItem(
            &self,
            _: u32,
            _: Ref<IShellItem>,
            _: Ref<IShellItem>,
            _: &PCWSTR,
            _: HRESULT,
            _: Ref<IShellItem>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PreDeleteItem(&self, _: u32, _: Ref<IShellItem>) -> WinResult<()> {
            Ok(())
        }
        fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> WinResult<()> {
            Ok(())
        }
        fn PostNewItem(
            &self,
            _: u32,
            _: Ref<IShellItem>,
            _: &PCWSTR,
            _: &PCWSTR,
            _: u32,
            _: HRESULT,
            _: Ref<IShellItem>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn UpdateProgress(&self, _: u32, _: u32) -> WinResult<()> {
            Ok(())
        }
        fn ResetTimer(&self) -> WinResult<()> {
            Ok(())
        }
        fn PauseTimer(&self) -> WinResult<()> {
            Ok(())
        }
        fn ResumeTimer(&self) -> WinResult<()> {
            Ok(())
        }
    }

    /// Balances a successful `CoInitializeEx` on this thread.
    struct Com;
    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: made only after `CoInitializeEx` succeeded on this thread.
            unsafe { CoUninitialize() }
        }
    }

    /// The same call and flags as the `trash` crate, with a listener.
    pub(crate) fn move_to_trash(path: &Path) -> Result<Option<PathBuf>, String> {
        let text = path
            .to_str()
            .ok_or_else(|| "The path is not valid Unicode".to_string())?;
        // The shell doesn't take the `\\?\` form.
        let name = HSTRING::from(shown_path(text).as_ref());
        let seen = Rc::new(RefCell::new(Seen::default()));
        // SAFETY: COM is initialized on this thread until `_com` goes, after every COM object made here.
        let aborted = unsafe {
            // An error means the thread already runs COM in another mode, which works as well.
            let _com = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
                .is_ok()
                .then_some(Com);
            (|| -> WinResult<bool> {
                let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
                operation.SetOperationFlags(FOF_NO_UI | FOF_ALLOWUNDO | FOF_WANTNUKEWARNING)?;
                let item: IShellItem = SHCreateItemFromParsingName(&name, None)?;
                let listener: IFileOperationProgressSink = Listener(seen.clone()).into();
                operation.DeleteItem(&item, &listener)?;
                operation.PerformOperations()?;
                Ok(operation.GetAnyOperationsAborted()?.as_bool())
            })()
        }
        .map_err(|error| error.to_string())?;
        let seen = seen.borrow();
        if let Some(error) = seen.error {
            return Err(error.message());
        }
        if aborted {
            return Err("Windows stopped the operation".into());
        }
        Ok(seen.place.clone())
    }
}

#[cfg(all(test, any(target_os = "macos", windows)))]
mod tests {
    use super::*;
    use std::fs;

    /// The real Trash, with names nothing else has. Everything put there is taken back.
    #[test]
    fn a_file_and_a_folder_go_to_the_system_trash_and_come_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let name = format!("tam-trash-test-é-{}", uuid::Uuid::new_v4());
        let file = root.join(format!("{name}.txt"));
        let folder = root.join(&name);
        fs::write(&file, b"one").unwrap();
        fs::create_dir_all(folder.join("sub")).unwrap();
        fs::write(folder.join("sub/inside.txt"), b"in").unwrap();
        let facts = |path: &Path| {
            let found = fs::symlink_metadata(path).unwrap();
            (
                found.is_dir(),
                found.len(),
                found.modified().unwrap(),
                crate::file_id::device_and_id(&found),
            )
        };
        for path in [&file, &folder] {
            let before = facts(path);
            let place = move_to_trash(path).unwrap().expect("the system says where");
            assert!(fs::symlink_metadata(path).is_err());
            assert_eq!(facts(&place), before, "{place:?}");
            // A name that was taken meanwhile is never replaced.
            fs::write(path, b"other").unwrap();
            assert_eq!(take_back(&place, path), Err(RenameError::AlreadyExists));
            assert_eq!(fs::read(path).unwrap(), b"other");
            fs::remove_file(path).unwrap();
            take_back(&place, path).unwrap();
            assert_eq!(facts(path), before);
            assert!(fs::symlink_metadata(&place).is_err());
        }
        assert_eq!(fs::read(&file).unwrap(), b"one");
        assert_eq!(fs::read(folder.join("sub/inside.txt")).unwrap(), b"in");
        #[cfg(windows)]
        assert!(trash::os_limited::list()
            .unwrap()
            .iter()
            .all(|item| !item.name.to_string_lossy().contains(&name)));
    }

    #[test]
    fn an_item_that_is_not_there_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        assert!(move_to_trash(&root.join("gone.txt")).is_err());
    }
}

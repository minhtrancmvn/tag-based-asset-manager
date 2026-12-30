use super::super::drag_out::drag_out_tests::{ids, Setup};
use super::*;

#[test]
fn copy_files_gives_the_clipboard_each_item_once_and_in_order_without_the_backend_lock() {
    let setup = Setup::new(&["b.stl", "Kệ sách/a b.stl", "Empty/"]);
    let names = ["Kệ sách/a b.stl", "b.stl", "Empty", "b.stl"];
    copy_files_domain(&setup.state, "library", &ids(&names), |paths| {
        let wanted: Vec<_> = names[..3]
            .iter()
            .map(|name| setup.root.join(name))
            .collect();
        assert_eq!(paths, wanted);
        assert!(setup.state.inner.try_lock().is_ok());
        Ok(())
    })
    .unwrap();
}

#[test]
fn copy_files_leaves_the_clipboard_alone_when_one_item_cannot_be_copied() {
    let setup = Setup::new(&["a.stl", "deleted.stl"]);
    fs::remove_file(setup.root.join("deleted.stl")).unwrap();
    let refused = |library: &str, names: &[&str]| {
        copy_files_domain(&setup.state, library, &ids(names), |paths| {
            panic!("copied {paths:?}")
        })
        .unwrap_err()
    };
    for bad in ["deleted.stl", "gone.stl"] {
        let path = refused("library", &["a.stl", bad]).path.unwrap();
        assert!(path.ends_with(bad), "{path}");
    }
    refused("library", &["a.stl", "never.stl"]);
    refused("library", &["../a.stl"]);
    refused("library", &[]);
    refused("other", &["a.stl"]);
}

#[test]
fn copy_files_says_why_the_system_refused() {
    let setup = Setup::new(&["a.stl"]);
    let error = copy_files_domain(&setup.state, "library", &ids(&["a.stl"]), |_| {
        Err("in use".into())
    })
    .unwrap_err();
    assert_eq!(error.message, "The items could not be copied");
    assert_eq!(error.details.as_deref(), Some("in use"));
}

/// On a clipboard of its own, never the user's.
#[cfg(target_os = "macos")]
#[test]
fn copy_files_writes_file_addresses_that_can_be_read_back() {
    use objc2_app_kit::NSPasteboard;
    use objc2_foundation::{ns_string, NSURL};
    let setup = Setup::new(&["Kệ sách/a b#1.stl", "Empty/"]);
    let paths = [
        setup.root.join("Kệ sách/a b#1.stl"),
        setup.root.join("Empty"),
    ];
    let clipboard = NSPasteboard::pasteboardWithUniqueName();
    for _ in 0..2 {
        system::write(&clipboard, &paths).unwrap();
        let found: Vec<PathBuf> = clipboard
            .pasteboardItems()
            .unwrap()
            .iter()
            .map(|item| {
                let address = item.stringForType(ns_string!("public.file-url")).unwrap();
                let url = NSURL::URLWithString(&address).unwrap();
                PathBuf::from(url.path().unwrap().to_string())
            })
            .collect();
        let same = |list: &[PathBuf]| -> Vec<PathBuf> {
            list.iter()
                .map(|path| fs::canonicalize(path).unwrap())
                .collect()
        };
        assert_eq!(same(&found), same(&paths));
    }
    clipboard.clearContents();
}

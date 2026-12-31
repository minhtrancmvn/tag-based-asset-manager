use super::super::drag_out::drag_out_tests::Setup;
use super::*;

#[test]
fn pasted_files_wait_under_an_id_like_chosen_ones() {
    let setup = Setup::new(&["a.stl"]);
    let drops = DropState::default();
    let paths = vec![PathBuf::from("/outside/b.stl"), PathBuf::from("/outside/C")];
    let id = paste_files_domain(&setup.state, &drops, "library", || {
        assert!(setup.state.inner.try_lock().is_ok());
        Ok(paths.clone())
    })
    .unwrap()
    .unwrap();
    assert!(!id.contains("outside"));
    assert_eq!(drops.paths(&id), Some(paths));
    let nothing = paste_files_domain(&setup.state, &drops, "library", || Ok(vec![]));
    assert_eq!(nothing.unwrap(), None);
}

#[test]
fn a_clipboard_that_cannot_be_read_is_not_an_empty_one() {
    let setup = Setup::new(&["a.stl"]);
    let drops = DropState::default();
    let error = paste_files_domain(&setup.state, &drops, "library", || Err("in use".into()));
    let error = error.unwrap_err();
    assert_eq!(error.message, "The clipboard could not be read");
    assert_eq!(error.details.as_deref(), Some("in use"));
    let refused = paste_files_domain(&setup.state, &drops, "other", || panic!("read it"));
    assert!(refused.is_err());
}

/// On clipboards of their own, never the user's.
#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use objc2::{rc::Retained, runtime::ProtocolObject};
    use objc2_app_kit::{NSPasteboard, NSPasteboardItem, NSPasteboardWriting};
    use objc2_foundation::{ns_string, NSArray, NSString, NSURL};

    /// One item for each list of kinds and contents.
    fn clipboard(items: &[&[(&str, &str)]]) -> Retained<NSPasteboard> {
        let clipboard = NSPasteboard::pasteboardWithUniqueName();
        clipboard.clearContents();
        let items: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = items
            .iter()
            .map(|contents| {
                let item = NSPasteboardItem::new();
                for (kind, text) in *contents {
                    assert!(item
                        .setString_forType(&NSString::from_str(text), &NSString::from_str(kind)));
                }
                ProtocolObject::from_retained(item)
            })
            .collect();
        assert!(clipboard.writeObjects(&NSArray::from_retained_slice(&items)));
        clipboard
    }

    #[test]
    fn files_and_folders_are_read_by_name_and_by_number() {
        let setup = Setup::new(&["Kệ sách/a b#1.stl", "Empty/"]);
        let paths = [
            setup.root.join("Kệ sách/a b#1.stl"),
            setup.root.join("Empty"),
        ];
        let real = |paths: &[PathBuf]| -> Vec<PathBuf> {
            paths
                .iter()
                .map(|path| fs::canonicalize(path).unwrap())
                .collect()
        };
        for by_number in [false, true] {
            let addresses: Vec<String> = paths
                .iter()
                .map(|path| {
                    let name = NSString::from_str(path.to_str().unwrap());
                    let url = NSURL::fileURLWithPath_isDirectory(&name, path.is_dir());
                    let url = if by_number {
                        url.fileReferenceURL().unwrap()
                    } else {
                        url
                    };
                    url.absoluteString().unwrap().to_string()
                })
                .collect();
            assert_eq!(addresses[0].contains("/.file/id="), by_number);
            let clipboard = clipboard(&[
                &[
                    ("public.file-url", &addresses[0]),
                    ("public.utf8-plain-text", "a b#1.stl"),
                ],
                &[("public.file-url", &addresses[1])],
            ]);
            let found = system::read_from(&clipboard).unwrap();
            assert!(!found[0].starts_with("/.file"), "{found:?}");
            assert_eq!(real(&found), real(&paths));
            clipboard.clearContents();
        }
    }

    #[test]
    fn text_and_pictures_are_no_files() {
        for kind in ["public.utf8-plain-text", "public.url", "public.png"] {
            let clipboard = clipboard(&[&[(kind, "https://example.com/a.stl")]]);
            assert_eq!(system::read_from(&clipboard), Ok(vec![]));
            clipboard.clearContents();
            assert_eq!(system::read_from(&clipboard), Ok(vec![]));
        }
    }

    #[test]
    fn an_item_without_an_address_is_not_left_out_silently() {
        let clipboard = clipboard(&[
            &[(&ns_string!("public.file-url").to_string(), "file:///a.stl")],
            &[("public.utf8-plain-text", "b.stl")],
        ]);
        assert!(system::read_from(&clipboard).is_err());
        clipboard.clearContents();
    }
}

use super::*;
use tempfile::tempdir;

pub(in crate::backend) struct Setup {
    _temporary: tempfile::TempDir,
    pub(in crate::backend) root: PathBuf,
    pub(in crate::backend) state: BackendState,
}

impl Setup {
    /// Files by name; a name that ends with `/` is a folder.
    pub(in crate::backend) fn new(names: &[&str]) -> Self {
        let temporary = tempdir().unwrap();
        let root = temporary.path().join("library");
        fs::create_dir(&root).unwrap();
        let root = fs::canonicalize(root).unwrap();
        for name in names {
            let path = root.join(name);
            if name.ends_with('/') {
                fs::create_dir_all(path).unwrap();
            } else {
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, name).unwrap();
            }
        }
        fs::write(
            root.join(".asset-tags.json"),
            r#"{"schemaVersion":1,"updatedAt":"2026-12-01T00:00:00.000Z","items":{"gone.stl":{"id":"11111111-1111-4111-8111-111111111111","tags":["x"],"updatedAt":"2026-12-01T00:00:00.000Z"}}}"#,
        )
        .unwrap();
        let state = BackendState::load(temporary.path().join("settings.json")).unwrap();
        state
            .mutate(|inner| {
                inner.libraries.push(LibrarySummary {
                    id: "library".into(),
                    name: "Test".into(),
                    root_path: root.to_str().unwrap().into(),
                    asset_count: 0,
                    last_scan_at: None,
                });
                Ok(())
            })
            .unwrap();
        let result = scan_tree(&root, "library", "scan", |_| {}).unwrap();
        record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &result);
        Self {
            _temporary: temporary,
            root,
            state,
        }
    }

    /// The error, with nothing given to the system.
    fn refused(&self, library_id: &str, names: &[&str]) -> AppError {
        drag_out_domain(&self.state, library_id, &ids(names), |paths| {
            panic!("dragged {paths:?}")
        })
        .unwrap_err()
    }
}

pub(in crate::backend) fn ids(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| format!("path:{name}")).collect()
}

#[test]
fn drag_out_gives_the_system_each_item_once_and_in_order_without_the_backend_lock() {
    let setup = Setup::new(&["b.stl", "Kệ sách/a b.stl", "Empty/"]);
    let names = ["Kệ sách/a b.stl", "b.stl", "Empty", "b.stl"];
    for taken in [true, false] {
        let answer = drag_out_domain(&setup.state, "library", &ids(&names), |paths| {
            assert_eq!(
                paths,
                names[..3]
                    .iter()
                    .map(|name| setup.root.join(name))
                    .collect::<Vec<_>>()
            );
            assert!(setup.state.inner.try_lock().is_ok());
            Ok(taken)
        });
        assert_eq!(answer.unwrap(), taken);
    }
}

#[test]
fn drag_out_drags_nothing_when_one_item_cannot_go() {
    let setup = Setup::new(&["a.stl", "deleted.stl", "folder.stl"]);
    fs::remove_file(setup.root.join("deleted.stl")).unwrap();
    fs::remove_file(setup.root.join("folder.stl")).unwrap();
    fs::create_dir(setup.root.join("folder.stl")).unwrap();
    for bad in [
        "deleted.stl",
        "folder.stl",
        "gone.stl",
        "never.stl",
        "../a.stl",
    ] {
        setup.refused("library", &["a.stl", bad]);
    }
    assert!(setup
        .refused("library", &["a.stl", "gone.stl"])
        .message
        .contains("missing"));
    setup.refused("library", &[]);
    setup.refused("other", &["a.stl"]);
    setup
        .state
        .mutate(|inner| {
            inner.libraries.clear();
            Ok(())
        })
        .unwrap();
    setup.refused("library", &["a.stl"]);
}

#[cfg(unix)]
#[test]
fn drag_out_refuses_a_file_that_became_a_link() {
    let setup = Setup::new(&["a.stl"]);
    let outside = setup._temporary.path().join("secret.txt");
    fs::write(&outside, "secret").unwrap();
    fs::remove_file(setup.root.join("a.stl")).unwrap();
    std::os::unix::fs::symlink(outside, setup.root.join("a.stl")).unwrap();
    setup.refused("library", &["a.stl"]);
}

#[test]
fn drag_out_says_why_the_system_refused() {
    let setup = Setup::new(&["a.stl"]);
    let error = drag_out_domain(&setup.state, "library", &ids(&["a.stl"]), |_| {
        Err("no window".into())
    })
    .unwrap_err();
    assert_eq!(
        error.message,
        "The items could not be dragged out of the window"
    );
    assert_eq!(error.details.as_deref(), Some("no window"));
}

#[test]
fn drag_out_is_off_on_windows_only_and_the_page_knows() {
    assert_eq!(SYSTEM_DRAGS, std::env::consts::OS != "windows");
    assert!(include_str!("../../src/systemDrag.ts")
        .contains(r"!/\bWindows\b/.test(navigator.userAgent)"));
}

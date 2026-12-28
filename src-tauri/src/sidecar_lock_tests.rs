use super::asset_operations::delete_assets_with_dispatcher;
use super::tag_rename::{
    apply_tag_rename_domain, normalize_mapping, preview_tag_rename_domain, FsPreviewEnv,
    RenameMode, RenamePreviewOutcome, RenamePreviewRequest,
};
use super::*;
use std::time::Duration;

const SIDECAR: &str = r#"{"schemaVersion":1,"updatedAt":"2026-10-05T00:00:00Z","items":{
"a.stl":{"id":"00000000-0000-4000-8000-000000000001","tags":["status:old"]},
"gone.stl":{"id":"00000000-0000-4000-8000-000000000002","tags":["status:gone"]}}}"#;

/// Tagged `a.stl`, untagged `b.stl` and an entry for the absent `gone.stl`, already scanned.
struct Library {
    _dir: tempfile::TempDir,
    root: PathBuf,
    state: BackendState,
    scan: ScanResult,
}

fn library() -> Library {
    let dir = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap().join("library");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("a.stl"), b"a").unwrap();
    fs::write(root.join("b.stl"), b"b").unwrap();
    fs::write(root.join(manifest::MANIFEST_NAME), SIDECAR).unwrap();
    let state = BackendState::load(dir.path().join("settings.json")).unwrap();
    state
        .mutate(|inner| {
            inner.libraries.push(LibrarySummary {
                id: "library".into(),
                name: "library".into(),
                root_path: root.to_str().unwrap().into(),
                asset_count: 0,
                last_scan_at: None,
            });
            Ok(())
        })
        .unwrap();
    let scan = scan_tree(&root, "library", "setup", |_| {}).unwrap();
    record_edit_snapshot(&mut state.inner.lock().unwrap(), &root, &scan);
    Library {
        _dir: dir,
        root,
        state,
        scan,
    }
}

impl Library {
    fn asset(&self, path: &str) -> &Asset {
        self.scan
            .assets
            .iter()
            .find(|asset| asset.relative_path == path)
            .unwrap()
    }

    fn target(&self, path: &str) -> BulkTagTarget {
        let asset = self.asset(path);
        BulkTagTarget {
            asset_id: asset.id.clone(),
            expected_revision: asset.metadata_revision.clone(),
        }
    }

    fn sidecar(&self) -> String {
        fs::read_to_string(self.root.join(manifest::MANIFEST_NAME)).unwrap()
    }
}

/// Holds the sidecar lock while `write` starts, and checks that `write` neither changes anything
/// nor keeps the backend lock while it waits. Then releases the lock and lets it finish.
fn assert_waits<T: PartialEq + std::fmt::Debug>(
    library: &Library,
    observed: impl Fn() -> T,
    write: impl FnOnce() + Send,
) {
    let before = observed();
    let guard = library.state.sidecar_write_guard();
    std::thread::scope(|scope| {
        let writer = scope.spawn(write);
        std::thread::sleep(Duration::from_millis(100));
        let while_held = observed();
        let backend_free = library.state.inner.try_lock().is_ok();
        // Release before asserting: a failed assertion would otherwise wait for the writer forever.
        drop(guard);
        writer.join().unwrap();
        assert_eq!(while_held, before, "wrote while the sidecar lock was held");
        assert!(backend_free, "waited with the backend lock held");
    });
    assert_ne!(observed(), before, "the writer must finish afterwards");
}

#[test]
fn sidecar_lock_each_writer_waits_tag_edit() {
    let library = library();
    let asset = library.asset("a.stl");
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            edit_tags_domain(
                &library.state,
                "library",
                &asset.id,
                &asset.metadata_revision,
                &["new".into()],
                &[],
            )
            .unwrap();
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_notes_edit() {
    let library = library();
    let asset = library.asset("a.stl");
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            edit_notes_domain(
                &library.state,
                "library",
                &asset.id,
                &asset.metadata_revision,
                "note",
            )
            .unwrap();
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_bulk_edit() {
    let library = library();
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            let result = bulk_edit_tags_domain(
                &library.state,
                "library",
                &[library.target("a.stl"), library.target("b.stl")],
                &["new".into()],
                &[],
            )
            .unwrap();
            assert!(result.error.is_none());
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_change_tags() {
    let library = library();
    let target = library.target("a.stl");
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            let result = change_tags_domain(
                &library.state,
                "library",
                &[TagChange {
                    asset_id: target.asset_id.clone(),
                    expected_revision: target.expected_revision.clone(),
                    add_tags: vec!["new".into()],
                    remove_tags: vec![],
                }],
            )
            .unwrap();
            assert!(result.error.is_none());
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_change_notes() {
    let library = library();
    let target = library.target("a.stl");
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            let result = change_notes_domain(
                &library.state,
                "library",
                &[NotesChange {
                    asset_id: target.asset_id.clone(),
                    expected_revision: target.expected_revision.clone(),
                    notes: "new".into(),
                }],
            )
            .unwrap();
            assert!(result.error.is_none());
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_reconnect() {
    let library = library();
    let missing = library.asset("gone.stl");
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            reconnect_asset_domain(
                &library.state,
                "library",
                &missing.id,
                &missing.metadata_revision,
                "path:b.stl",
            )
            .unwrap();
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_remove_missing() {
    let library = library();
    let missing = library.asset("gone.stl");
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            remove_missing_entry_domain(
                &library.state,
                "library",
                &missing.id,
                &missing.metadata_revision,
            )
            .unwrap();
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_tag_rename() {
    let library = library();
    let request = RenamePreviewRequest {
        library_id: "library".into(),
        scan_id: "preview".into(),
        mode: RenameMode::Prefix,
        source: "status".into(),
        destination: "state".into(),
        normalized_mapping: normalize_mapping(RenameMode::Prefix, "status", "state").unwrap(),
        saved_search_replacements: vec![],
    };
    let outcome =
        preview_tag_rename_domain(&library.state, request, |_| {}, &mut FsPreviewEnv).unwrap();
    let RenamePreviewOutcome::Ready { preview } = outcome else {
        panic!("expected a ready preview");
    };
    assert_waits(
        &library,
        || library.sidecar(),
        || {
            apply_tag_rename_domain(
                &library.state,
                "library",
                &preview.preview_id,
                &mut FsPreviewEnv,
                manifest::write_atomic,
                persist,
            )
            .unwrap();
        },
    );
}

#[test]
fn sidecar_lock_each_writer_waits_delete() {
    let library = library();
    assert_waits(
        &library,
        || library.root.join("a.stl").exists(),
        || {
            let result = delete_assets_with_dispatcher(
                &library.state,
                "library",
                &[library.target("a.stl")],
                |path| fs::remove_file(path).map_err(|error| error.to_string()),
            )
            .unwrap();
            assert!(result.error.is_none());
        },
    );
}

#[test]
fn sidecar_lock_does_not_block_cancel_scan() {
    let library = library();
    let flag = Arc::new(AtomicBool::new(false));
    library
        .state
        .inner
        .lock()
        .unwrap()
        .scan_cancellations
        .insert(("library".into(), "scan".into()), flag.clone());
    let _guard = library.state.sidecar_write_guard();
    assert!(cancel_scan_domain(&library.state, "library", "scan").unwrap());
    assert!(flag.load(Ordering::SeqCst));
}

#[test]
fn sidecar_lock_blocks_update_install() {
    let library = library();
    let guard = library.state.sidecar_write_guard();
    let mut called = false;
    let refused = library.state.with_update_install_lock(|| {
        called = true;
        Ok(())
    });
    assert_eq!(
        refused.unwrap_err(),
        "Finish pending library operations before updating"
    );
    assert!(!called);
    drop(guard);
    library
        .state
        .with_update_install_lock(|| {
            assert!(
                library.state.sidecar_writes.try_lock().is_err(),
                "held through the whole install"
            );
            Ok(())
        })
        .unwrap();
    assert!(library.state.sidecar_writes.try_lock().is_ok());
}

#[test]
fn sidecar_lock_recovers_from_poison() {
    let library = library();
    std::thread::scope(|scope| {
        let poisoner = scope.spawn(|| {
            let _guard = library.state.sidecar_write_guard();
            panic!("poison the sidecar lock");
        });
        assert!(poisoner.join().is_err());
    });
    assert!(library.state.sidecar_writes.is_poisoned());
    let asset = library.asset("a.stl");
    edit_tags_domain(
        &library.state,
        "library",
        &asset.id,
        &asset.metadata_revision,
        &["new".into()],
        &[],
    )
    .unwrap();
    library.state.with_update_install_lock(|| Ok(())).unwrap();
}

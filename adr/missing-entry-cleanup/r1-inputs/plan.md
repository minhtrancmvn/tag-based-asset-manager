# Implementation Plan: Automatic missing-entry cleanup

Status: approved by the owner on 2026-12-23, including the agents it names. Consultation (Gate C) is next.

- Design: `docs/design/missing-entry-cleanup.md`. ADR: `adr/missing-entry-cleanup.md`.
- `$W` means `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`. Every path below is under it.
- Based on `main` at 060e501 (v0.19.1). Find symbols by name, not line number.
- Durations are active work per task. They leave out test runs, builds and waiting for the owner.

## Success Criteria

1. Rename or move a tagged file in Finder or Explorer: within about 15 s its tags show under the new name and no Missing row remains. The same holds after a rename made while the app was closed.
2. Delete a tagged file in the app: no Missing row appears. Put it back from the Trash: its tags return.
3. Delete a tagged file outside the app on APFS or NTFS: its Missing row disappears within about 5 minutes without a click.
4. On an exFAT drive the Missing row stays until 7 days have passed.
5. A file that was never on this computer, an unreadable folder, or two possible matches never causes an automatic change.
6. No asset file changes, and no online-only file is downloaded.
7. Tag, notes, bulk, rename and Delete actions still work while cleanup runs, and no edit is lost.

## Rules for every task

- **Tests first.** Write the named tests, see them fail, then implement. A test filter that matches nothing is not a pass. Prefixes: Rust `sightings_`, `file_id_`, `reconcile_`, `sidecar_lock_`, `trash_entry_`; Vitest `reconcile`.
- **GitNexus.** Run `impact` before editing an existing symbol, and `detect_changes` before each commit. Known now:

  | Symbol | Risk | Handling |
  |---|---|---|
  | `scan_tree_cancellable` | CRITICAL (158 dependents) | Signature and results stay; it becomes a wrapper (T3) |
  | `commit_scan` | HIGH | Not edited |
  | `refresh_blocking` | HIGH | Return values keep their meaning; one field is added (T8) |
  | `volume_info` | HIGH | Not edited; a new function sits beside it (T2) |
  | `delete_assets_with_dispatcher` | MEDIUM | T9 |
  | `createRefreshScheduler` | LOW | T10 |

  Stop and tell the owner if a new HIGH or CRITICAL symbol comes up.
- **Locks.** Order: sidecar write lock, then backend lock. Never hold the sightings lock together with the backend lock. Make no library-volume call under the backend lock on a background path.
- **Test data.** Use temporary folders and disposable libraries only. Never touch the owner's libraries, the installed app's data or `fixtures/sample-library/`. Native test builds use the identifier `com.tagbasedassetmanager.cleanupcheck`.
- **Agents.** Rust stays in the main session. Agent calls send only `description`, `prompt`, `subagent_type` and `model`.
- **Commits.** Local commits per wave. No push, PR, merge or release without the owner's word. Don't commit `.adr-session.json`.
- **End of each wave:** `cargo fmt --check`, clippy with `-D warnings`, `cargo test`, `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` all pass.

## Wave 0: Checks before code

### S1: Do file IDs survive sync?
- **Status**: partly done 2026-12-23. OneDrive and iCloud Drive keep IDs through every local change on macOS (`docs/progress-log.md`). Changes from another computer, Windows, Dropbox and CloudMounter are not tested.
- **Agent**: main session writes the scripts; the owner runs the Windows one
- **Dependencies**: the owner's OK to create a disposable `TAM-cleanup-check` folder in each cloud account, with the service signed in on both computers
- **Duration**: 5 min plus sync time
- **Files**: scripts in the session scratchpad; results in `$W/docs/progress-log.md`
- **Operations**: For OneDrive, Dropbox, iCloud Drive and CloudMounter, record volume type, file ID, size and modified time for five small files. Then: rename one on this computer; rename one on the other computer; move one between folders on the other computer; remove one download ("Free up space"); edit one on the other computer. Record again on both computers. Use `os.stat` on macOS and `fsutil file queryFileID` on Windows. Delete the folders afterwards.
- **Verification**: a table with one row per service, computer and action, each saying same ID, new ID or not tested.
- **Result used by**: T2. A service whose IDs change without a rename goes on the no-lasting-ID list.
- **Parallel-safe**: true

### S2: Does the Windows folder listing return IDs without downloading?
- **Agent**: main session writes a PowerShell script; the owner runs it
- **Dependencies**: S1's folder on Windows
- **Duration**: 4 min
- **Files**: script in the session scratchpad; results in `$W/docs/progress-log.md`
- **Operations**: Call `GetFileInformationByHandleEx` with `FileIdBothDirectoryInfo` on a folder of online-only files. Compare each ID with `fsutil file queryFileID`, and compare file attributes before and after.
- **Verification**: IDs match and every file is still online-only. Otherwise Windows cloud folders go on the no-lasting-ID list.
- **Parallel-safe**: false (after S1)

### Gate C: Consultation
- **Agent**: `/adr-consultation` on the ADR, design and this plan
- **Dependencies**: plan approved; S1 and S2 results, or their gaps, recorded
- **Verification**: PROCEED. If BLOCKED, revise and ask the owner again.

## Wave 1: Foundations

### T1: Sidecar write lock
- **Agent**: main session
- **Dependencies**: Gate C
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/milestone5.rs`, `$W/src-tauri/src/tag_rename.rs`, `$W/src-tauri/src/asset_operations.rs`
- **Operations**:
  - Add `sidecar_writes: Arc<Mutex<()>>` to `BackendState`, and a method `sidecar_write_guard()` that recovers from poisoning (the lock holds no data).
  - Take the guard as the first statement, before `inner.lock()`, in `edit_tags_domain`, `edit_notes_domain`, `bulk_edit_tags_with_writer`, the reconnect writer, `remove_missing_with_writer`, `apply_tag_rename_domain` and `delete_assets_with_dispatcher`.
  - `with_update_install_lock` uses `try_lock` on it first and returns "Finish pending library operations before updating" when it is busy.
- **Tests**: `sidecar_lock_each_writer_waits` (one case per writer: hold the guard, start the writer on a thread, check it has not written after 100 ms, release, check it succeeds); `sidecar_lock_does_not_block_cancel_scan`; `sidecar_lock_blocks_update_install`.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml sidecar_lock_` passes at least 9 tests; the full suite passes.
- **Parallel-safe**: false

### T2: File IDs and volume identity
- **Agent**: main session
- **Dependencies**: Gate C
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/file_id.rs` (new), `$W/src-tauri/src/file_id_tests.rs` (new), `$W/src-tauri/src/lib.rs` (`mod file_id;`), `$W/src-tauri/Cargo.toml` (only if a `windows-sys` feature is missing)
- **Operations**:
  - `FileId(u64)`, serialized as a decimal string.
  - `volume_identity(root) -> Option<String>`: macOS uses `getattrlist` with `ATTR_VOL_UUID`; Windows uses the serial number from `GetVolumeInformationW`.
  - `ids_are_lasting(root) -> bool`: true only for `apfs` or `NTFS`, on a local volume, with a volume identity, and not on the list `NO_LASTING_ID_ROOTS` filled from S1 and S2. Until a service is tested on an operating system, it goes on that list, so an untested service waits 7 days instead of 60 s.
  - `ids_in_folder(dir) -> HashMap<OsString, FileId>` on Windows, one handle per folder. On macOS the caller reads `ino()` from attributes it already has.
- **Tests**: `file_id_survives_rename_and_move`, `file_id_differs_for_a_copy`, `file_id_volume_identity_is_stable`, `file_id_not_trusted_on` (exfat, smbfs, `CloudMounter/googledrive`, unknown), and on Windows `file_id_listing_matches_each_file`.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml file_id_` passes. The Windows cases run in `windows-checks.yml` at T14 and are marked not verified until then.
- **Parallel-safe**: false (shares `lib.rs` with T4)

### T3: Scan observations
- **Agent**: main session
- **Dependencies**: T2
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/backend.rs`
- **Operations**:
  - Add `scan_tree_observed(...) -> Result<(ScanResult, ScanObservations), String>` holding today's body. `scan_tree_cancellable` calls it and returns the first part.
  - `ScanObservations` holds: file ID per relative path; folders whose listing had an error; whether every folder was listed completely; for each valid sidecar, its folder, keys, UUIDs and whether the key was in the listing; folders whose sidecar is blocked; `ids_are_lasting`; and the volume identity.
  - Read Windows IDs only when observations are wanted, so the wrapper costs nothing extra.
  - Nothing is added to `Asset`, and the catalog token stays the same.
- **Tests**: `file_id_scan_token_is_unchanged` (same tree and token through both functions); `file_id_scan_marks_unreadable_folder_incomplete`; `file_id_scan_reports_case_only_rename` (the key is absent from the listing although the old name still opens).
- **Verification**: these tests and the full suite pass with no existing test edited.
- **S3 stop check**: point `refresh_library_scan_cost_benchmark` at `scan_tree_observed` and run it in release at 50,000 items, five times before and after. Stop and ask the owner if the median grows by more than 10%.
- **Parallel-safe**: false

### T4: Sightings store
- **Agent**: main session
- **Dependencies**: T2
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/sightings.rs` (new), `$W/src-tauri/src/sightings_tests.rs` (new), `$W/src-tauri/src/lib.rs`
- **Operations**:
  - File `<app data>/sightings/<sha256 of library id>.json`, version 1, written through a temporary file and rename as in `catalog_cache.rs`. It is bound to library ID and root path.
  - `records` by UUID: path, kind, size, modified time, optional file ID, last seen, optional first missing, and lookalikes (path and first seen).
  - `planned_moves`: UUID, source, destination. `removed`: UUID, path, kind, optional file ID, removal time and the full entry with unknown fields.
  - Load drops removed entries older than 30 days, and drops all file IDs when the volume identity changed. A damaged file, another version or another root loads as empty.
  - `delete(library_id)` removes the file and refuses later saves for that ID.
- **Tests**: `sightings_round_trip_keeps_unknown_fields`, `sightings_expire_after_30_days`, `sightings_damaged_file_is_empty`, `sightings_other_root_is_empty`, `sightings_volume_change_drops_ids`, `sightings_no_save_after_delete`, `sightings_failed_write_keeps_old_file`.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml sightings_` passes 7 tests.
- **Parallel-safe**: false

## Wave 2: Decide and apply

### T5: Update sightings from a scan (pure)
- **Agent**: main session
- **Dependencies**: T3, T4
- **Duration**: 4 min
- **Files**: `$W/src-tauri/src/reconcile.rs` (new), `$W/src-tauri/src/reconcile_tests.rs` (new), `$W/src-tauri/src/lib.rs`
- **Operations**: `observe(&mut Sightings, &ScanResult, &ScanObservations, now)`:
  - An entry whose item is present: refresh its record, clear first missing, and record untagged lookalikes with their first-seen time.
  - An entry that is gone: set first missing if it is empty, and add lookalikes that appeared in this scan.
  - An entry that is no longer in a readable sidecar: drop its record. Keep the record while the sidecar is blocked or its folder was not listed.
  - An entry that was never seen: create no record.
  - If the clock is earlier than first missing, set first missing to now.
- **Tests**: `reconcile_observe_` for each line above, plus a folder that moved with its own sidecar.
- **Verification**: the filter passes at least 7 tests.
- **Parallel-safe**: false

### T6: Planner (pure)
- **Agent**: main session
- **Dependencies**: T5
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/reconcile.rs`, `$W/src-tauri/src/reconcile_tests.rs`
- **Operations**: `plan(&Sightings, &ScanResult, &ScanObservations, now) -> Plan { moves, removals, restores, finish_moves, next_due_ms }`. Implement the design sections "When an entry is moved", "When an entry may be removed" and "When an entry comes back" as written, with constants 5 s, 60 s, 7 days, 10 minutes and 30 days. `next_due_ms` is 0 when something is ready, the shortest wait when something is pending within 5 minutes, and otherwise null, because the regular refresh covers longer waits.
- **Tests**: a table test `reconcile_plan_` with these cases:
  - Moves: same folder, other folder, case-only, legacy folder entry, ID beats lookalike, lookalike created just before the old name vanished.
  - No action: never seen, two ID matches (hard link), two lookalikes, old copy as the only lookalike before the wait is over, two entries claiming one file, target with an empty entry, swapped names, zero-byte lookalike, blocked sidecar, unreadable folder anywhere, `.name.icloud` present.
  - Removal: at 59 s no, at 61 s yes; on a drive without lasting IDs at 6 days no, at 7 days yes.
  - Restore: by ID at a new path, by the same path, not when the UUID is in use, not after 30 days.
  - Interrupted move: the source entry is removed only when it matches a planned move.
- **Verification**: the filter passes every case. Removing any single condition from the planner makes at least one case fail.
- **Parallel-safe**: false

### T7: Apply step and command
- **Agent**: main session
- **Dependencies**: T1, T6
- **Duration**: 5 min, then 5 min for tests
- **Files**: `$W/src-tauri/src/reconcile.rs`, `$W/src-tauri/src/reconcile_tests.rs`, `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/lib.rs`
- **Operations**:
  - Keep the latest plan in memory per library, with its root and `current_generation()`.
  - `reconcile_missing(library_id) -> { moved, removed, restored, failed }`, run in `spawn_blocking`:
    1. Take the sidecar write guard. Under the backend lock, check the library, root and generation, then release it. If anything changed, return zeros.
    2. Validate the root and owning folders with the existing guards. Repeat for each action: the old name is still gone, the target still has its ID or size and time, the target has no entry, and the entry bytes are unchanged.
    3. Save recovery copies and planned moves in sightings. If that save fails, write nothing to the library.
    4. Write each sidecar with `write_atomic`, leaving `updatedAt` unchanged. For a move between folders, write the destination first. A new sidecar copies the source's `updatedAt`.
    5. Stop after 200 sidecar writes. The next pass continues.
    6. Under the backend lock, call `note_mutation` if anything was written. Then release both locks and save sightings.
  - A failed sidecar counts in `failed`. The others continue.
- **Tests**: `reconcile_apply_`:
  - move, removal and restore keep UUID, notes, unknown fields and unrelated entries;
  - file reappears before the write; target gains an entry before the write; sidecar changes before the write;
  - failed sightings save writes nothing;
  - stop between the two writes of a move, then finish on the next pass;
  - two separate copies of one library produce byte-identical sidecars;
  - symlinked folder refused; asset bytes unchanged; pending rename preview rejected afterwards;
  - backend lock is free while a write is held up.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml reconcile_` passes; the full suite passes.
- **Parallel-safe**: false

### T8: Connect scans
- **Agent**: main session
- **Dependencies**: T7
- **Duration**: 4 min
- **Files**: `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/refresh_tests.rs`, `$W/src-tauri/src/watch_tests.rs`
- **Operations**:
  - `scan_library` and `refresh_blocking` use `scan_tree_observed`. After the backend lock is released, they run `observe` and `plan`, save sightings and keep the plan. This also happens when the refresh reports `unchanged`, because waiting times need it. Cancelled and stale scans do nothing.
  - Add `reconcile_in_ms: Option<u64>` to `ScanResult` (outside the token, default null) and `RefreshOutcome`.
  - `remove_library_domain`'s caller deletes the sightings file after the backend lock is released.
- **Tests**: `reconcile_refresh_unchanged_still_advances_the_wait`, `reconcile_refresh_stale_or_cancelled_records_nothing`, `reconcile_scan_writes_no_sidecar`, `reconcile_library_removal_deletes_sightings`, `reconcile_works_after_restart` (new `BackendState`, file renamed in between).
- **Verification**: the filter passes, and the existing `refresh_library_` tests pass with only the new field added.
- **Parallel-safe**: false

### T9: Delete drops the entry
- **Agent**: main session
- **Dependencies**: T7
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/asset_operations.rs`
- **Operations**:
  - After the Trash loop, also when a later item failed, take completed items that had a metadata ID. Read the parent sidecar again and select the entry whose key is the item's name and whose UUID matches. Folders with their own sidecar need nothing.
  - Save the recovery copies first, then write each sidecar once with a new `updatedAt`, because this is a user action.
  - Release the backend lock before the sightings save and keep the sidecar write guard throughout.
  - Add `metadata_left: Vec<String>` to `TrashResult`: IDs of trashed items whose entry could not be dropped.
- **Tests**: `trash_entry_` for: file entry dropped and others kept; two files in one folder cause one write; legacy folder entry; partial Trash failure drops only completed items; failed sidecar write fills `metadata_left` and still reports the item as completed; failed copy save writes no sidecar; restore after the file returns.
- **Existing test**: `trash_dispatches_targets_and_preserves_sidecar_bytes_and_unselected_files` asserts the old rule. Change it to expect only the deleted item's entry to go.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml trash_` passes.
- **Parallel-safe**: false (after T8)

## Wave 3: Frontend

### T10: Types, bridge and scheduler
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T8, T9
- **Duration**: 4 min
- **Files**: `$W/src/types.ts`, `$W/src/native.ts`, `$W/src/native.test.ts`, `$W/src/backgroundRefresh.ts`, `$W/src/backgroundRefresh.test.ts`
- **Operations**:
  - Types: `reconcileInMs: number | null` on `ScanResult` and `RefreshOutcome`; `metadataLeft: string[]` on `TrashResult`; `ReconcileResult { moved; removed; restored; failed }`.
  - Bridge: `reconcileMissing(libraryId)` invokes `reconcile_missing` with only the library ID.
  - Scheduler: `reconcileDue(ms: number | null)` replaces one timer. When it fires, mark a refresh due and evaluate, so the blocked, hidden, paused and minimum-gap rules apply. Null clears it; `dispose` clears it.
- **Verification**: `pnpm exec vitest run src/backgroundRefresh.test.ts src/native.test.ts -t reconcile` passes with tests for fire, replace, clear, blocked, hidden and dispose.
- **Parallel-safe**: false

### T11: Hook
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T10
- **Duration**: 5 min
- **Files**: `$W/src/useLibrary.ts`, `$W/src/useLibrary.test.tsx`
- **Operations**:
  - After a manual scan succeeds, call `reconcileDue(result.reconcileInMs)`.
  - In `refreshQuietly`, after a `changed` or `unchanged` reply: if `reconcileInMs` is above 0 or null, pass it to `reconcileDue`. If it is 0 and the library, epoch and blocked checks still hold, await `client.reconcileMissing(libraryId)` before `finished`. When moved, removed or restored is above 0, call `nudge()` after `finished`. When nothing changed, don't start another refresh, so a sidecar that can't be written causes no loop.
  - Expose `cleanupNotice` with the four counts. Clear it on a library switch and a manual scan.
  - In `deleteAssets`, when `metadataLeft` is not empty, keep the success result and show: "Moved to Trash / Recycle Bin, but the tags entry for N item(s) could not be removed. It shows as Missing."
  - Send no usage event.
- **Verification**: `pnpm exec vitest run src/useLibrary.test.tsx -t reconcile` passes with tests for: call on 0, no call when blocked or after a library switch, one follow-up refresh, no loop on failure, notice cleared, partial delete text.
- **Parallel-safe**: false

### T12: Status text and Delete dialog
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T11
- **Duration**: 4 min
- **Files**: `$W/src/App.tsx`, `$W/src/App.test.tsx`, `$W/src/components/DeleteAssetsDialog.tsx`, `$W/src/components/DeleteAssetsDialog.test.tsx`
- **Operations**:
  - Show the notice in the existing status region beside Last scan, leaving out zero counts and using singular and plural forms: "Kept tags for 2 renamed items. Removed 1 entry for a deleted file. Restored tags for 1 item. Couldn't update tags for 1 item." A refresh problem takes priority.
  - In the Delete confirmation, replace "Metadata in remaining folders is preserved for recovery; a rescan may show missing references." with "Their tags and notes are removed too, and come back if you restore the items within 30 days."
- **Verification**: `pnpm exec vitest run src/App.test.tsx src/components -t reconcile` passes. Check the status area at the narrowest window width in light and Midnight themes with the local review page.
- **Parallel-safe**: false

## Wave 4: Docs, review, proof

### T13: Documentation
- **Agent**: technical-documentation-engineer (Sonnet)
- **Dependencies**: T12
- **Duration**: 5 min
- **Files**: `$W/docs/metadata-format.md`, `$W/docs/privacy-policy.md`, `$W/docs/product-backlog.md`, `$W/docs/manual-test-plan.md`, `$W/docs/progress-log.md`, `$W/README.md`, `$W/CLAUDE.md`, `$W/AGENTS.md`
- **Operations**:
  - Replace the three old rules in `metadata-format.md` ("Do not delete entry automatically", "No automatic matching or hashing", "Scans still never remove entries") with the new behavior. State that scans still write nothing and contents are never hashed.
  - Privacy policy: name the sightings file and the 30-day copies. Say that they stay on the computer and are deleted when the library is removed. The owner sets the effective date.
  - `CLAUDE.md` and `AGENTS.md`: new modules, lock order, the unchanged `updatedAt` rule, and Delete's sidecar write.
  - Test plan: CLEANUP-01 to 12, covering the success criteria on macOS and Windows with the app open and closed, for each cloud service.
- **Verification**: `grep -rn "Do not delete entry automatically\|Scans still never remove entries\|no remaining-sidecar writes" docs CLAUDE.md AGENTS.md README.md` finds nothing outside `docs/design/`.
- **Parallel-safe**: true

### T14: Review and local gates
- **Agent**: `reviewer-concurrency`, `reviewer-silent-failures`, `reviewer-skeptical-senior` (Opus)
- **Dependencies**: T13
- **Duration**: 5 min each, plus fixes
- **Files**: read-only review of the branch; the main session makes fixes
- **Operations**: Review lock order, every path that removes an entry, and interrupted writes. Fix confirmed findings test-first. Then repeat all wave gates. Windows compile and tests need a push, so ask the owner first.
- **Verification**: no open blocking finding; all gates pass; Windows checks pass on the pushed commit.
- **Parallel-safe**: true

### T15: Native proof on macOS
- **Agent**: main session
- **Dependencies**: T14; the owner's OK for cloud test folders
- **Duration**: 5 min plus waiting
- **Files**: results in `$W/docs/manual-test-plan.md` and `$W/docs/progress-log.md`
- **Operations**: Build with the test identifier and run the CLEANUP rows on a disposable local library, an exFAT disk image and each cloud folder. For the 7-day case, change the time stored in the test app's own sightings file. Record the commit SHA. Delete the test data afterwards.
- **Verification**: each row has a result. Any row that was not run says so.
- **Parallel-safe**: false

### T16: Native proof on Windows, then PR
- **Agent**: main session with the owner
- **Dependencies**: T15; the owner's go
- **Duration**: 5 min plus waiting
- **Files**: as T15
- **Operations**: Run the CLEANUP rows on NTFS and each cloud folder in the test account. Rename the same file while the app is open on both computers, and check for conflict copies. Open the PR only when the owner says so.
- **Verification**: rows recorded with SHA and Windows build. `git diff --exit-code <proof SHA> HEAD -- src-tauri src fixtures package.json pnpm-lock.yaml` is empty before the merge request.
- **Parallel-safe**: false

## File conflicts

`backend.rs` is edited by T1, T3, T7 and T8; `asset_operations.rs` by T1 and T9; `lib.rs` by T2, T4, T5 and T7. All code tasks therefore run one after another in number order. Only S1, T13 and the three reviews in T14 can overlap other work.

## Requirements Coverage

| Requirement | Covered by |
|---|---|
| R1 Delete removes the entry | T9, T11, T12 |
| R2 Renames and moves keep tags | T2, T3, T5, T6, T7 |
| R3 Outside deletions remove the entry | T5, T6, T7, T8 |
| R4 Unsure means Missing | T6, T7 |
| R5 Removed entries can come back | T4, T6, T7, T9 |
| R6 Two computers write identical bytes | T7, T16 |
| R7 No downloads or content reads | S2, T2, T3, T15, T16 |
| R8 Never in the user's way | T10, T11 |
| R9 Visible | T11, T12 |
| R10 Existing safety rules stay | T1, T7, T14 |

All 10 requirements are covered.

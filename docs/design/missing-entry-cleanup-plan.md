# Implementation Plan: Automatic missing-entry cleanup

Status: approved by the owner on 2026-12-23, including the agents it names. Revised the same day after consultation rounds 1 to 4; the last check must return PROCEED before Wave 1.

- Design: `docs/design/missing-entry-cleanup.md`. ADR: `adr/missing-entry-cleanup.md`.
- `$W` means `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`. Every path below is under it.
- Based on `main` at 060e501 (v0.19.1). Find symbols by name, not line number.
- Durations are active work per task. They leave out test runs, builds and waiting for the owner.

## Success Criteria

1. Rename or move a tagged file in Finder or Explorer on a watched drive with lasting IDs: its tags show under the new name in about 12 s plus three scans, or about a minute more when the target folder has no sidecar. No Missing row remains. The same holds for a rename made while the app was closed.
2. Swap two tagged files' names, or renumber a series in one folder: each file keeps its own tags.
3. Move tagged files out of a folder and delete that folder while the app is closed: the tags come back at the files' new place.
4. Delete a tagged file in the app: no Missing row appears. Put it back from the Trash: its tags return.
5. Delete a tagged file outside the app on APFS or NTFS: its Missing row disappears within about 5 minutes without a click.
6. On an exFAT drive the Missing row stays until 7 days have passed.
7. Nothing changes by itself for a file that was never on this computer, an unreadable folder, two possible matches, a changed extension, or a sidecar that arrived before its files, however long the files take.
8. The status message names the first file that changed.
9. No asset file changes, and no online-only file is downloaded.
10. Tag, notes, bulk, rename and Delete actions still work while cleanup runs, wait for at most one sidecar change, and lose nothing.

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
- **Locks.** Follow the design section "Locks and runs". Order: sidecar write lock, then backend lock. Never hold the sightings lock together with the backend lock or during a library-volume call. Make no library-volume call under the backend lock on a background path.
- **Unused code.** New modules start with `#![cfg_attr(not(test), allow(dead_code))]`, and new unused items in `backend.rs` get the same attribute. T8 removes all of them.
- **Test data.** Use temporary folders and disposable libraries only. Never touch the owner's libraries, the installed app's data or `fixtures/sample-library/`. Native test builds use the identifier `com.tagbasedassetmanager.cleanupcheck`.
- **Agents.** Rust stays in the main session. Agent calls send only `description`, `prompt`, `subagent_type` and `model`.
- **Commits.** Local commits per wave. No push, PR, merge or release without the owner's word. Don't commit `.adr-session.json`.
- **Existing tests.** Change one only where a task names it.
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
- **Status**: rounds 1 to 4 on 2026-12-23 were BLOCKED. The documents were revised after each.
- **Verification**: PROCEED from all three reviewers on the current hashes.

## Wave 1: Foundations

### T1: Sidecar write lock
- **Agent**: main session
- **Dependencies**: Gate C
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/milestone5.rs`, `$W/src-tauri/src/tag_rename.rs`, `$W/src-tauri/src/asset_operations.rs`, `$W/src-tauri/src/sidecar_lock_tests.rs` (new)
- **Operations**:
  - Add `sidecar_writes: Arc<Mutex<()>>` to `BackendState`, and a method `sidecar_write_guard()` that recovers from poisoning (the lock holds no data).
  - Take the guard as the first statement, before `inner.lock()`, in `edit_tags_domain`, `edit_notes_domain`, `bulk_edit_tags_with_writer`, `reconnect_with_writer`, `remove_missing_with_writer`, `apply_tag_rename_domain` and `delete_assets_with_dispatcher`. The thin wrappers that call these don't take it.
  - `with_update_install_lock` first uses `try_lock` on it, treats a poisoned lock as free, holds the guard through the whole install, and returns "Finish pending library operations before updating" when it is busy.
- **Tests**: `sidecar_lock_each_writer_waits` (one case per writer: hold the guard, start the writer on a thread, check it has not written after 100 ms, release, check it succeeds); `sidecar_lock_does_not_block_cancel_scan`; `sidecar_lock_blocks_update_install`; `sidecar_lock_recovers_from_poison`.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml sidecar_lock_` passes at least 10 tests; the full suite passes.
- **Parallel-safe**: false

### T2: File IDs and volume identity
- **Agent**: main session
- **Dependencies**: Gate C
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/file_id.rs` (new), `$W/src-tauri/src/file_id_tests.rs` (new), `$W/src-tauri/src/lib.rs` (`mod file_id;`), `$W/src-tauri/src/watch.rs` (reuse `volume_info` unchanged; only the visibility of `win32_root` may change)
- **Operations**:
  - `FileId(u64)`, serialized as a decimal string.
  - `volume_identity(root) -> Option<String>`: macOS uses `getattrlist` with `ATTR_VOL_UUID`; Windows uses the serial number from `GetVolumeInformationW`.
  - `ids_are_lasting(dir) -> bool`, asked once per folder with the root's volume cached: true only for `apfs` or `NTFS`, on a local volume, with a volume identity, on the same volume as the library root, and not under an untested cloud root. Tested so far: OneDrive and iCloud Drive on macOS. Any other folder under `~/Library/CloudStorage`, a Dropbox folder, and every known cloud root on Windows (OneDrive from its environment variables, iCloud Drive, Dropbox, `CloudMounter/`) returns false until S1 covers it.
  - `ids_in_folder(dir) -> HashMap<OsString, FileId>` on Windows, one handle per folder. The `windows-sys` features in `Cargo.toml` already cover it. On macOS the caller reads `ino()` from attributes it already has.
- **Tests**: `file_id_survives_rename_and_move`, `file_id_differs_for_a_copy`, `file_id_volume_identity_is_stable`, `file_id_not_trusted_on` (exfat, smbfs, `CloudMounter/googledrive`, unknown, untested cloud roots, a folder on another volume than the root), and on Windows `file_id_listing_matches_each_file`.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml file_id_` passes. The Windows part is checked in T4b.
- **Parallel-safe**: false (shares `lib.rs` with T4)

### T3: Scan observations
- **Agent**: main session
- **Dependencies**: T2
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/scan_observation_tests.rs` (new)
- **Operations**:
  - First record the S3 baseline: `refresh_library_scan_cost_benchmark` in release at 50,000 items, five runs.
  - Add `scan_tree_observed(...) -> Result<(ScanResult, ScanObservations), String>` holding today's body. `scan_tree_cancellable` calls it and returns the first part.
  - `ScanObservations` holds: file ID per relative path; `complete`; per folder one sidecar state (`valid` with keys, entries and `updatedAt`, `absent`, `blocked`, `not_read`); the exact names in each folder that has a sidecar; which folders have lasting IDs; and the volume identity. The T3 tests read every field, because the test build has no `allow(dead_code)`.
  - `complete` is false after any listing error or any `blocked` or `not_read` sidecar. The seven system folders named in the design don't count when they are directly under the root. The silent skip in `merge_manifest_metadata_cancellable`, where a folder fails its check right before the sidecar read, becomes `not_read`.
  - Read Windows IDs only when observations are wanted, so the wrapper costs nothing extra.
  - Nothing is added to `Asset`, rows, issues or the catalog token.
- **Tests**: `file_id_scan_token_is_unchanged`; `file_id_scan_unreadable_folder_is_incomplete`; `file_id_scan_unreadable_system_folder_is_complete`; `file_id_scan_skipped_sidecar_is_not_read`; `file_id_scan_reports_case_only_rename`.
- **Verification**: these tests and the full suite pass with no existing test edited.
- **Parallel-safe**: false

### T4: Sightings store
- **Agent**: main session
- **Dependencies**: T2
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/sightings.rs` (new), `$W/src-tauri/src/sightings_tests.rs` (new), `$W/src-tauri/src/lib.rs`
- **Operations**:
  - File `<app data>/sightings/<sha256 of library id>.json`, version 1, written through a temporary file and rename as in `catalog_cache.rs`. It is bound to library ID and root path.
  - Contents: `records`, `known_untagged` (path hash to first seen) and `copies`, with the fields in the design section "What is remembered".
  - `update(library, sequence, |sightings| ...)`: load, change and save under one short lock, and skip the write when nothing changed. This is for scans only. `next_sequence()` numbers scans when they start. An update is ignored, and says so, when it is older than the newest applied one, when its scan started before the last write finished, or while a write is under way.
  - `begin_write(library)` returns a guard that marks a write as under way until it is dropped, also after a panic. Dropping it takes a new sequence number.
  - `save_copies(library, copies)` and `finish_unit(library, new places)` need that guard and skip the sequence rule. `save_copies` leaves the records in place; `finish_unit` moves, drops or creates them. `save_copies` returns success only when the file is on disk. After `delete` it returns an error.
  - `forget(library, uuid)` drops one record, for Reconnect, and takes a new sequence number so an older scan can't bring it back.
  - A volume change drops file IDs. A damaged file, another version or another root loads as empty.
  - `delete(library_id)` removes the file and refuses later saves for that ID.
- **Tests**: `sightings_round_trip_keeps_unknown_fields`, `sightings_unchanged_update_writes_nothing`, `sightings_damaged_file_is_empty`, `sightings_other_root_is_empty`, `sightings_volume_change_drops_ids`, `sightings_older_sequence_is_ignored`, `sightings_scan_started_before_a_write_is_ignored`, `sightings_scan_during_a_write_is_ignored`, `sightings_copies_are_saved_after_a_newer_scan`, `sightings_save_copies_after_delete_fails`, `sightings_no_save_after_delete`, `sightings_failed_write_keeps_old_file`.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml sightings_` passes 12 tests.
- **Parallel-safe**: false

### T4b: Early Windows check
- **Agent**: main session
- **Dependencies**: T1 to T4 committed; the owner's OK to push the branch
- **Duration**: 2 min plus the run
- **Files**: none
- **Operations**: Push the branch, then run `gh workflow run windows-checks.yml --ref feature/missing-entry-cleanup`, because a push to this branch starts no check by itself. Without the OK, skip it and record that the Windows code is not compiled yet.
- **Verification**: run address and commit SHA in `$W/docs/progress-log.md`.
- **Parallel-safe**: true

## Wave 2: Decide and apply

### T5: Update sightings from a scan (pure)
- **Agent**: main session
- **Dependencies**: T3, T4
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/reconcile.rs` (new), `$W/src-tauri/src/reconcile_tests.rs` (new), `$W/src-tauri/src/lib.rs`
- **Operations**: `observe(&mut Sightings, &ScanObservations, &ScanResult, now)` implements the design sections "What is remembered" and "Keeping records correct". An incomplete scan changes only two things: old copies and old marked records expire, and a copy notes when an item was first seen back at its path. No scan expires a copy while an item at its old path can take the entry.
- **Tests**: `reconcile_observe_` for every table row in "Keeping records correct", plus: incomplete scan; duplicate UUID from a folder copied with its sidecar; folder moved with its own sidecar; sidecar arriving before its files for a rename, a folder move, a renumbering and a manual Reconnect; displaced item keeps its old record; save by replacing refreshes the ID; first scan marks all files old; sidecar deleted earlier and folder deleted later makes no copy; copy with a record and a live UUID is dropped and the record stays; copy without a record and a live UUID becomes a record that is not seen here, or a normal one if the item is present; folder moved with its own sidecar makes no copy; marked record gone from disk after 31 days and an incomplete scan, with its file present, and no restore planned; copy on day 31 with an item at its old path survives two scans 60 s apart, then `plan` restores it; clock set backwards; sidecar follows to an item that is not there yet, then the item arrives; files moved out, then sidecar deleted, then folder deleted; sidecar deleted while files are present; path absent and back counts as new; entry removed while the file stays counts as old; `.blend1` holds the old ID after a Reconnect; copied sidecar inside a dot folder; expired copy gone from disk after an incomplete scan.
- **Verification**: the filter passes at least 29 tests.
- **Parallel-safe**: false

### T6a: Planner, moves and restores (pure)
- **Agent**: main session
- **Dependencies**: T5
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/reconcile.rs`, `$W/src-tauri/src/reconcile_tests.rs`
- **Operations**: `plan(&Sightings, &ScanObservations, &ScanResult, now) -> Plan { units, next_due_ms }`. A unit is everything for one sidecar, or the two sidecars of one move. Implement "Finding a match", "When an entry is moved", "When an entry comes back" and "Finishing an interrupted move". `next_due_ms` is 0 when something is ready, the shortest wait when something is due within 5 minutes, and otherwise absent.
- **Tests**: `reconcile_plan_` with these cases:
  - Moves: same folder, other folder, case-only, legacy folder entry, ID beats lookalike, lookalike first seen just before the loss, 4 s no and 5 s yes, new sidecar 59 s no and 60 s yes.
  - Undone rename: on a drive without lasting IDs, rename and rename back; the tags follow both times.
  - No action: never seen, record elsewhere, not seen here at 61 s and at 8 days, a deleted folder whose sidecar comes back before its files at 61 s and at 8 days, two ID matches (hard link), two lookalikes, old copy as the only lookalike, two entries claiming one file, target with an empty entry, zero-byte lookalike, changed extension with the ID found, target inside `.dropbox.cache`, incomplete scan.
  - Restores: by ID, by path, by lookalike after a removal at 61 s and arrival at 120 s, two lookalikes no, UUID in use no, UUID in a dot-folder sidecar no, after 30 days no, files moved out of a deleted folder, files at 0 s and folder gone at 90 s gives nothing before 150 s.
  - Restores after an incomplete scan: same path yes with a broken sidecar elsewhere; same path no when its own folder or sidecar was not read; by ID or lookalike no. Same path inside a dot folder yes. Item found at the old path on day 31 yes.
  - Interrupted move: finished when all conditions hold; not when the destination entry is missing, differs, or its item is absent.
- **Verification**: the filter passes every case.
- **Parallel-safe**: false

### T6b: Planner, removals and renumbering (pure)
- **Agent**: main session
- **Dependencies**: T6a
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/reconcile.rs`, `$W/src-tauri/src/reconcile_tests.rs`
- **Operations**: Implement "When an entry may be removed" and "Swapped and renumbered names".
- **Tests**: `reconcile_plan_` with these cases:
  - Removal: 59 s no, 61 s yes; record without a current ID 6 days no, 7 days yes; legacy folder entry never; new file with the same extension in the folder no, also under a name that was used before; `.name.icloud` present no; ID found only in a dot folder yes.
  - Groups: two-name swap; 1, 2, 3 to 2, 3, 4; the same with a new file at 1; one member without a trusted ID; one ID found twice; one changed extension; one member in another folder; a last target that has an entry with only notes; a new version renamed over an old file.
- **Verification**: the filter passes every case. Removing any single condition from the planner makes at least one case fail; list the conditions tried in the progress log.
- **Parallel-safe**: false

### T7: Apply step and command
- **Agent**: main session
- **Dependencies**: T1, T6b
- **Duration**: 5 min, then 5 min for tests
- **Files**: `$W/src-tauri/src/reconcile.rs`, `$W/src-tauri/src/reconcile_tests.rs`, `$W/src-tauri/src/sightings.rs`, `$W/src-tauri/src/milestone5.rs`, `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/lib.rs`
- **Operations**:
  - Keep the newest plan per library in memory, inside the sightings store and under its lock, with its root, sequence, time and whether its scan was complete. A plan is refused if a newer scan was applied or it is 60 s old. A plan from an incomplete scan may hold only same-path restores.
  - `reconcile_with(state, library_id, run_id, clock, writer, save)` does the work. `reconcile_missing(library_id, run_id)` runs it in `spawn_blocking` with the real clock, `manifest::write_atomic` and the real save. It registers `run_id` in `scan_cancellations` with the same drop guard as a refresh. `backend.rs` gets small `pub(crate)` accessors for this; `Inner` stays private.
  - For each unit: check the cancel flag; take the sidecar write guard; under the backend lock confirm library and root, then release it; validate root and folders with the existing guards; check the facts again; `begin_write`; `save_copies`; write; call `note_mutation` under the backend lock; `finish_unit`; release both guards.
  - The fresh check for a move, a restore or a group lists the folder and compares exact names, so a case-only rename passes. For a removal it requires "not found" from `symlink_metadata`. Targets must still have the recorded ID, or size, time and extension, and no entry. Entry content must equal the plan's.
  - A move between folders writes the destination first. A new sidecar gets the latest `updatedAt` of its entries.
  - After a successful Reconnect, `reconnect_with_writer` calls `forget` for that UUID, after it has released the backend lock. If that fails, the Reconnect still counts as done.
  - If saving copies fails, skip the unit and count it as failed with its own reason. A fresh check that no longer agrees is skipped and not counted. After a failed unit, keep the folder and the sidecar's byte hash in memory and leave the unit out until the bytes change or 5 minutes pass. The result still reports it as failed. While it waits, `reconcile_in_ms` is its remaining time, never 0.
  - The result has a status (`done`, `nothing`, `cancelled`) and, for each of moved, removed, restored and failed, a count and the first item's display paths. Failures are split into `write` and `copy`. Finishing an interrupted move counts as moved.
- **Tests**: `reconcile_apply_`:
  - move, group, removal and restore keep UUID, notes, unknown fields and unrelated entries; case-only rename on a case-insensitive volume;
  - before the write: file reappears, target gains an entry, sidecar changes, target's own sidecar arrives;
  - failed copy save writes nothing;
  - with the real store: two removals in two folders leave both copies on disk; a scan applied between copy save and write leaves the copy in place; a failed write followed by a later run removes the entry;
  - a stored plan from an incomplete scan restores an entry at the same path; a plan older than the newest applied scan is refused;
  - renamed back before the next scan: the tags follow; Reconnect with `.blend1` present, then a rename: the tags follow;
  - between folders: stop before the destination write, stop after it, destination write fails, destination reverted before the finish, destination edited before the finish, sightings lost between the writes; the entry survives in at least one sidecar every time;
  - two separate copies of one library produce byte-identical sidecars, also for a new sidecar with entries from two folders;
  - library removed during the first write causes no second write; cancel stops before the next unit; an edit completes between two units with a slow writer;
  - a failing sidecar is tried once in 5 minutes;
  - symlinked folder refused; asset bytes unchanged; pending rename preview rejected afterwards;
  - backend lock is free while a write is held up; the result names source and destination.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml reconcile_` passes; the full suite passes.
- **Parallel-safe**: false

### T8: Connect scans
- **Agent**: main session
- **Dependencies**: T7
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/refresh_tests.rs`, `$W/src-tauri/src/watch_tests.rs`, `$W/src-tauri/src/catalog_cache_tests.rs`, `$W/src-tauri/src/tag_rename_tests.rs`
- **Operations**:
  - `scan_library` and `refresh_blocking` take a sequence number at the start and use `scan_tree_observed`. After an explicit `drop(inner)` on both the committed and the not committed path, they run `observe` and `plan` and store both. This also happens when the refresh reports `unchanged`. Cancelled and stale scans store nothing. If the update was ignored, `reconcile_in_ms` is 5000.
  - Add a clock parameter through an inner `refresh_blocking_at`, with `refresh_blocking` as the wrapper the existing tests call.
  - Add `reconcile_in_ms: Option<u64>` to `ScanResult` and `RefreshOutcome` with `skip_serializing_if = "Option::is_none"`, outside the token. The golden fixture `fixtures/tag-rename-dto.json` then stays as it is. Add the field to the struct literals in the four test files above.
  - Removing a library deletes its sightings file after the backend lock is released.
  - Remove every `allow(dead_code)` added in Waves 1 and 2.
- **Tests**: `reconcile_refresh_unchanged_still_advances_the_wait`, `reconcile_refresh_stale_or_cancelled_records_nothing`, `reconcile_refresh_commit_then_run_moves_the_entry`, `reconcile_settings_change_does_not_void_the_plan`, `reconcile_scan_writes_no_sidecar`, `reconcile_late_return_on_day_31_is_restored` (real scans and a run), `reconcile_refresh_reports_a_waiting_failure` (above 0 after a failed write, 0 when another unit is ready), `reconcile_library_removal_deletes_sightings`, `reconcile_works_after_restart` (renamed file; files moved out of a folder that was then deleted).
- **Verification**: the filter passes, and the existing `refresh_library_`, `tag_rename_` and `catalog` tests pass. `grep -rn "allow(dead_code)" src-tauri/src` lists only what `main` has.
- **S3 stop check**: repeat the benchmark with `observe`, `plan` and the save included, at 50,000 items with 5,000 tagged. Stop and ask the owner if the median is more than 10% above the T3 baseline. Repeat on Windows when it is reachable.
- **Parallel-safe**: false

### T9: Delete drops the entry
- **Agent**: main session
- **Dependencies**: T7, T8
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/asset_operations.rs`
- **Operations**:
  - Move the body to `delete_assets_with(state, library_id, targets, dispatch, writer, save)`. `delete_assets_with_dispatcher` stays as a wrapper for the existing tests.
  - After the Trash loop, also when a later item failed, take completed items that had a metadata ID. Release the backend lock and keep the sidecar write guard. For each parent sidecar: confirm library and root under the backend lock, read the sidecar again, select entries whose key is the item's name and whose UUID matches, `begin_write`, `save_copies`, then write once with a new `updatedAt`, because this is a user action, then `finish_unit`. Folders with their own sidecar need nothing.
  - Call `note_mutation` under the backend lock after the last write, also after a partial failure, and only then drop the `begin_write` guard.
  - Add `metadata_left: Vec<String>` to `TrashResult`, skipped when empty: IDs of trashed items whose entry could not be dropped.
  - Correct the comment "Trash does not edit metadata".
- **Tests**: `trash_entry_` for: file entry dropped and others kept; two files in one folder cause one write; legacy folder entry dropped; partial Trash failure drops only completed items; failed sidecar write fills `metadata_left` and still reports the item as completed; failed copy save writes no sidecar; library removed before the second write; a refresh started between the copy save and the write reports `stale` (hold the refresh in its after-scan seam on another thread until Delete is done); restore after the file returns, also with a broken sidecar in another folder, run through `reconcile_with`.
- **Existing test**: `trash_dispatches_targets_and_preserves_sidecar_bytes_and_unselected_files` asserts the old rule. Change it to expect only the deleted item's entry to go.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml trash_` passes.
- **Parallel-safe**: false

## Wave 3: Frontend

### T10: Types, bridge and scheduler
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T8, T9
- **Duration**: 4 min
- **Files**: `$W/src/types.ts`, `$W/src/native.ts`, `$W/src/native.test.ts`, `$W/src/backgroundRefresh.ts`, `$W/src/backgroundRefresh.test.ts`
- **Operations**:
  - Types: optional `reconcileInMs?: number` on `ScanResult` and `RefreshOutcome`, where absent means nothing is waiting; optional `metadataLeft?: string[]` on `TrashResult`; `ReconcileResult` as T7 returns it. Optional fields keep existing typed test data valid.
  - Bridge: `reconcileMissing(libraryId, runId)` invokes `reconcile_missing` with only those two values.
  - Scheduler: `reconcileDue(ms: number | null)` replaces one timer. When it fires, mark a refresh due and evaluate, so the blocked, hidden, paused and minimum-gap rules apply. Null clears it; `dispose` clears it.
- **Verification**: `pnpm exec vitest run src/backgroundRefresh.test.ts src/native.test.ts -t reconcile` passes with tests for fire, replace, clear, blocked, hidden and dispose.
- **Parallel-safe**: false

### T11a: Hook, running the cleanup
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T10
- **Duration**: 5 min
- **Files**: `$W/src/useLibrary.ts`, `$W/src/useLibrary.test.tsx`
- **Operations**:
  - After a manual scan or `recoverStale` gets a result, call `reconcileDue(result.reconcileInMs ?? null)`.
  - In `refreshQuietly`, after a `changed` or `unchanged` reply: if `reconcileInMs` is absent or above 0, pass it to `reconcileDue`. If it is 0 and the library, epoch and blocked checks still hold, register the run as the active refresh, so the existing cancel code stops it, and await `client.reconcileMissing(libraryId, runId)`. If those checks fail, or the run returns `cancelled`, call `reconcileDue(0)`, which waits until unblocked.
  - Catch a rejected `reconcileMissing` on its own. Keep the refresh outcome and show no refresh problem.
  - If anything was moved, removed or restored, call `nudge()` after `finished`. Otherwise start nothing.
  - After the await, check only that the library is the same. A dialog that opened meanwhile must not lose the result.
- **Verification**: `pnpm exec vitest run src/useLibrary.test.tsx -t reconcile` passes with tests for: run on 0; no run when blocked, then one after unblocking; library switch; cancelled; rejected without a refresh problem or retry; one follow-up refresh; no follow-up on failure.
- **Parallel-safe**: false

### T11b: Hook, messages and recovery
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T11a
- **Duration**: 5 min
- **Files**: `$W/src/useLibrary.ts`, `$W/src/useLibrary.test.tsx`, `$W/src/staleMessages.ts`, `$W/src/staleMessages.test.ts`, `$W/fixtures/stale-repair-endings.json` (new)
- **Operations**:
  - Expose `cleanupNotice` following "Status rules" in the design: held until the follow-up refresh has applied its rows, stamped with the time, replaced by a later result with changes, cleared on the listed events, each failure once.
  - In `deleteAssets`, when `metadataLeft` is not empty, keep the success result and show the design's text with the first name. When `error` is also present, show both in one message.
  - Reconnect, its target list and Remove missing entry: on a message that ends with "rescan before reconnecting" or "rescan before removing it", refresh once inside the operation, close the dialog and show the design's text. Show the text only when the refresh succeeded; otherwise show the original error. Put the two endings in a new fixture, `fixtures/stale-repair-endings.json`. `fixtures/stale-messages.json` stays as it is, because three tests read it as a plain list.
  - Send no usage event.
- **Verification**: `pnpm exec vitest run src/useLibrary.test.tsx src/staleMessages.test.ts -t reconcile` passes with tests for each status rule, two identical results in a row, both failure reasons, a failure still waiting while another unit succeeds, a move and a failure in one run, a failure cleared by a refresh with no `reconcileInMs`, `metadataLeft` with one and several items and with `error`, a recovery refresh that fails, and each dialog opened before a deferred run resolves.
- **Parallel-safe**: false

### T11c: Pin the two endings in Rust
- **Agent**: main session
- **Dependencies**: T11b
- **Duration**: 2 min
- **Files**: `$W/src-tauri/src/refresh_tests.rs`, `$W/src-tauri/src/milestone5.rs`
- **Operations**: Add a test that compares `fixtures/stale-repair-endings.json` with `MissingRepair::before()`.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml stale_messages` passes, and fails when one ending is changed.
- **Parallel-safe**: false

### T12a: Status line and focus
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T11c
- **Duration**: 5 min
- **Files**: `$W/src/App.tsx`, `$W/src/App.css`, `$W/src/App.test.tsx`, `$W/src/components/CardGrid.tsx`, `$W/src/components/CardGrid.test.tsx`
- **Operations**:
  - Show the notice in the existing status region with the texts and order from the design. Give the region its own line below the summary and always reserve its height, so neither Rescan nor the list moves. Cut off longer success text with CSS, keep the full text in the DOM and add it as `title`. Let failure text wrap.
  - Show a path instead of a name when the folder changed. Show at most two outcomes in full.
  - After rows change, when focus fell to the page body: in Cards, focus the card now at that index, or the previous one; if a details-panel button had focus and its row is gone, focus the row or card at that index.
- **Verification**: `pnpm exec vitest run src/App.test.tsx src/components/CardGrid.test.tsx -t reconcile` passes with tests for one item, several, an item outside the current folder, a polling drive, and both focus cases. Check that both failure texts can be read in full, and check the longest text, at the narrowest width and 200% zoom in light and Midnight themes with the local review page.
- **Parallel-safe**: false

### T12b: Dialog texts
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T12a
- **Duration**: 4 min
- **Files**: `$W/src/components/DeleteAssetsDialog.tsx`, `$W/src/components/RemoveMissingEntryDialog.tsx`, `$W/src/components/RemoveLibraryDialog.tsx`, `$W/src/components/RecoveryDialog.tsx`, `$W/src/App.tsx` (details of a Missing row), and the test file of each (`RemoveLibraryDialog.test.tsx` is new)
- **Operations**: Use the exact texts and conditions in the design section "Texts". They replace the Delete dialog's subtitle and its "Metadata in remaining folders…" sentence. The sentence about folder contents and sidecars is already there, so show it once.
- **Verification**: `pnpm exec vitest run src/components src/App.test.tsx -t reconcile` passes with Delete cases for a tagged file, an untagged file, a folder and a mixed selection, and one case for each other text.
- **Parallel-safe**: false

## Wave 4: Docs, review, proof

### T13: Documentation
- **Agent**: technical-documentation-engineer (Sonnet)
- **Dependencies**: T12b
- **Duration**: 5 min
- **Files**: `$W/docs/metadata-format.md`, `$W/docs/privacy-policy.md`, `$W/docs/product-backlog.md`, `$W/docs/manual-test-plan.md`, `$W/docs/progress-log.md`, `$W/README.md`, `$W/CLAUDE.md`, `$W/AGENTS.md`
- **Operations**:
  - Replace the old rules with the new behavior: in `metadata-format.md` "Do not delete entry automatically", "No automatic matching or hashing", "Scans still never remove entries" and the "No asset hashing, automatic matching" sentence about `edit_tags`; in `README.md` "no automatic deletion/repair"; in `manual-test-plan.md` TRASH-02 "remaining sidecars unchanged". State that scans still write nothing and contents are never hashed.
  - Privacy policy: list the stored fields (names, places, tags and notes of tagged files, system file IDs, sizes, times, hashes of other file paths). Say: "When the app removes a file's tags, or a tagged file's folder or tag file disappears, the app keeps a copy of the name, tags and notes for 30 days so they can come back. Older copies are deleted the next time the app scans that library, unless the file is back in the same place. Removing the library deletes them at once." Correct "Access to your files" (the app also updates tag files by itself) and "Removing your data" (copies in app data outlive a deleted sidecar). The owner sets the effective date.
  - `CLAUDE.md` and `AGENTS.md`: new modules, lock order, that library removal no longer waits for a sidecar write already under way, the unchanged `updatedAt` rule, and Delete's sidecar write.
  - Test plan: CLEANUP rows for every success criterion on macOS and Windows with the app open and closed, for each cloud service, plus: Remove missing entry opened during the wait, two identical messages with a screen reader, a polling drive, a restore after the library was removed, files arriving before their folder's sidecar, and a read-only sidecar on Windows with the write attempts counted over 5 minutes.
- **Verification**: `grep -rniE "do not delete entry automatically|never remove entries|no remaining-sidecar writes|no automatic (matching|deletion)|remaining sidecars unchanged" docs CLAUDE.md AGENTS.md README.md` finds nothing outside `docs/design/`, dated log entries and the two manual Reconnect rows in `manual-test-plan.md`, which stay true.
- **Parallel-safe**: true

### T14: Review and local gates
- **Agent**: `reviewer-concurrency`, `reviewer-silent-failures`, `reviewer-skeptical-senior` (Opus)
- **Dependencies**: T13
- **Duration**: 5 min each, plus fixes
- **Files**: read-only review of the branch; the main session makes fixes
- **Operations**: Review lock order, every path that removes an entry, interrupted writes, and the privacy text against the fields really stored. Fix confirmed findings test-first. Then repeat all wave gates. With the owner's OK, push and run `gh workflow run windows-checks.yml --ref feature/missing-entry-cleanup`.
- **Verification**: no open blocking finding; all gates pass; the Windows run passes at the recorded SHA.
- **Parallel-safe**: true

### T15: Native proof on macOS
- **Agent**: main session
- **Dependencies**: T14
- **Duration**: 5 min plus waiting
- **Files**: results in `$W/docs/manual-test-plan.md` and `$W/docs/progress-log.md`
- **Operations**: Build with the test identifier and run the CLEANUP rows on a disposable local library, an exFAT disk image, and disposable folders in OneDrive and iCloud Drive (owner's OK given 2026-12-23), plus other services if they are signed in. For the 7-day case, change the time stored in the test app's own sightings file. Record the commit SHA. Delete the test data afterwards.
- **Verification**: each row has a result. Any row that was not run says so.
- **Parallel-safe**: false

### T16: Native proof on Windows, then PR
- **Agent**: main session with the owner
- **Dependencies**: T15; the owner's go
- **Duration**: 5 min plus waiting
- **Files**: as T15
- **Operations**: Finish S1 and S2 on Windows and between two computers. Run the CLEANUP rows on NTFS and each cloud folder in the test account. Rename the same file while the app is open on both computers, and check for conflict copies. Rename a folder on one computer and watch the order in which files and sidecar arrive on the other. Open the PR only when the owner says so.
- **Verification**: rows recorded with SHA and Windows build. `git diff --exit-code <proof SHA> HEAD -- src-tauri src fixtures package.json pnpm-lock.yaml` is empty before the merge request.
- **Parallel-safe**: false

## File conflicts

`backend.rs` is edited by T1, T3, T7 and T8; `asset_operations.rs` by T1 and T9; `milestone5.rs` by T1, T7 and T11c; `refresh_tests.rs` by T8 and T11c; `sightings.rs` by T4 and T7; `lib.rs` by T2, T4, T5 and T7; `App.tsx` by T12a and T12b. All code tasks run one after another in the order listed. Only S1, T4b, T13 and the three reviews in T14 can overlap other work.

## Requirements Coverage

| Requirement | Covered by |
|---|---|
| R1 Delete removes the entry | T9, T11b, T12b |
| R2 Renames and moves keep tags | T2, T3, T5, T6a, T6b, T7 |
| R3 Outside deletions remove the entry | T5, T6b, T7, T8 |
| R4 Unsure means Missing | T5, T6a, T6b, T7 |
| R5 Removed entries can come back | T4, T5, T6a, T7, T9 |
| R6 Two computers write identical bytes | T5, T7, T16 |
| R7 No downloads or content reads | S2, T2, T3, T15, T16 |
| R8 Never in the user's way | T7, T10, T11a |
| R9 Visible | T7, T11b, T12a |
| R10 Existing safety rules stay | T1, T7, T9, T14 |

All 10 requirements are covered.

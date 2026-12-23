# Implementation Plan: Metadata backup import

Status: approved by the owner on 2026-12-23, including the three points below and the three review agents.

- Design: `docs/design/backup-import.md`, approved by the owner on 2026-12-23.
- `$W` means `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/backup-import`. Every path below is under it.
- The branch is rebased on `main` after v0.20.1. Find symbols by name, not line number.

## Approved changes of detail

Reading the code for this plan changed three details of the design. The behavior the owner approved stays the same.

1. **File limit of 1 GiB instead of 256 MiB.** An export writes each sidecar byte as a number on its own line, about 13 characters. By estimate, a library with roughly 90,000 tagged items already gives a 256 MiB file, which the app could then export but not import. The file is read as a stream and that part is skipped, so the higher limit costs time but little memory. T1 measures the real size.
2. **Two preview IDs, one per mode.** Apply takes only the library ID and one opaque ID, as designed. Because the user can switch between Keep and add and Replace without a new scan, the preview returns an ID for each, and the ID decides the mode.
3. **The list is refreshed by a scan after the import.** The rename command returns finished rows instead. An import can create sidecars and entries, so a scan is simpler and always shows what is on disk. It costs one scan of the library.

One Cargo feature is switched on: `raw_value` of `serde_json`, which the app already uses. It lets the backup's entries go through the same checks as a sidecar, without a second set of rules. There is no new package.

## Success criteria

1. Export a library, delete all its sidecars, import the file: every item has its old tags, notes, UUID and unknown fields.
2. Export, change tags in bulk, import with Replace: tags and notes are those of the export.
3. Import with Keep and add never removes a tag or changes an existing note.
4. A file renamed or moved since the export gets its tags at its new place, as long as its sidecar entry still exists.
5. Importing the same file twice changes nothing the second time and writes no file.
6. Before the user confirms, no file in the library changes. Asset files never change.
7. Every entry that is not imported is listed with a reason.
8. After a failed write, the result names what was written, what failed and what was not tried, and a second import finishes the job.
9. A sidecar changed after the preview is never overwritten: nothing is written and the app asks for a new preview.
10. A damaged file, another JSON file, or a backup from a newer version gives a clear message.

## Rules for every task

- **Tests first.** Write the named tests, see them fail, then implement. Prefixes: Rust `backup_read_`, `backup_plan_`, `backup_apply_`; Vitest `backup import`.
- **GitNexus.** Run `impact` before editing an existing symbol and `detect_changes` before each commit. Tell the owner before editing a HIGH or CRITICAL symbol.
- **Locks.** Sidecar write lock first, then the backend lock. The file picker and reading the backup hold neither. The preview scan holds neither.
- **Test data.** Temporary folders and disposable libraries only. App tests use the identifier `com.tagbasedassetmanager.importcheck`.
- **Commits.** Local commits per wave. No push, PR, merge or release without the owner's word. Don't commit `.adr-session.json`.
- **End of each wave:** `cargo fmt --check`, clippy with `-D warnings`, `cargo test`, `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.
- **Who does the work.** The main session writes everything. Three review agents run once, in Wave 4.

## Wave 1: Read and plan, without writing

T1 and T2 use separate files and don't depend on each other's code, except for the types T1 defines first.

### T1: Read a backup file
- **Files**: `src-tauri/src/backup_import.rs` (new), `src-tauri/src/backup_import_tests.rs` (new), `src-tauri/src/milestone5.rs`, `src-tauri/Cargo.toml`
- **Operations**:
  1. Turn on `raw_value` for `serde_json`.
  2. Add `read_backup(path) -> CommandResult<BackupFile>`. Refuse a link, a reparse point, anything but a regular file, and a file over 1 GiB. Read `backupVersion` first, so that a newer version gets its own message. Then read `library`, `exportedAt`, `assets` (path, kind and status only) and `manifests`, and skip `rawBytes`.
  3. Pass each `valid` manifest's `metadata` text to `manifest::Manifest::parse`. A blocked or failing manifest becomes a skipped folder with its error.
  4. Accept a manifest path only if it ends in `.asset-tags.json` and every part before it is a plain name: no empty part, `.`, `..` or absolute path. (macOS folder names may hold `:` or `\`, and the path is only ever compared with scanned rows.) Refuse the whole file if two manifests have the same path.
  5. Give each entry its item path and kind. `.` is the folder itself. Other keys take the kind from `assets`; if the item was already missing at export time, the kind is unknown.
  6. In `milestone5.rs`, share the version number and field names with the reader. The exported bytes stay the same.
- **Tests**: `backup_read_` for a real export, not JSON, other JSON, version 2, over the limit (with the limit as a parameter), a link, each bad path, a blocked manifest, a duplicate key, and an entry with a bad UUID. A test exports 5,000 tagged items and prints the size per item.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml backup_read_` runs at least 12 tests, and all `export_` tests pass unchanged.

### T2: Match and combine
- **Files**: `src-tauri/src/backup_import.rs`, `src-tauri/src/backup_import_tests.rs`
- **Operations**:
  1. Add `match_entries(backup, library) -> Matches`, a pure function without disk access. `library` lists the current items (path, kind, blocked or not) and the current entries (UUID, sidecar, key). Apply the four matching rules, the conflict rules and the skip reasons of the design. An entry of unknown kind may match either kind.
  2. Add `combine(current, from_backup, mode) -> Entry`, one branch per cell of the design's table. Tags go through `manifest::normalize_tags`.
  3. Skip reasons are an enum: `notFound`, `missing`, `duplicateInLibrary`, `duplicateInBackup`, `kindChanged`, `blocked`, `sameTarget`, `unreadableInBackup`.
- **Tests**: `backup_plan_`, one per table cell, one per skip reason, plus renamed file, moved file, two files that swapped names, a folder entry held by the parent, names that differ only in case, names in another Unicode form, and "combining twice equals combining once" for both modes.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml backup_plan_` runs at least 22 tests.
- **After**: T1's types

## Wave 2: Commands

### T3: Preview command
- **Files**: `src-tauri/src/backup_import.rs`, `src-tauri/src/backup_import_tests.rs`, `src-tauri/src/backend.rs`, `src-tauri/src/lib.rs`
- **Operations**:
  1. Add `preview_backup_import(library_id, scan_id, on_progress)`. The native picker opens first. Cancelling it returns nothing.
  2. Then read the file, note the current generation, and scan with `scan_tree_cancellable`, registered in `scan_cancellations` so that `cancel_scan` stops it.
  3. The scan returns every parsed sidecar (`scan_tree_observed`). Read each sidecar that would change once more and keep the SHA-256 of its bytes. Work out the changes for both modes with T2. A folder without an entry gets its own `.` entry; a folder whose entry is in the parent keeps it there, as in `prepare_tag_target`.
  4. Take the backend lock briefly. Return `cancelled` or `discarded` if the library, its root or the generation changed. Otherwise store one pending import in its own managed state, `ImportState`, with the generation and two IDs. (`Inner` stays as it is: GitNexus rates it CRITICAL.)
  5. Return the backup's library name, folder and date, whether it is another library, both IDs, and for each mode the counts of new, changed and up-to-date items with tags and notes before and after. Skipped entries come once, with reasons.
  6. The preview changes no setting, no scan snapshot and no generation. Pending rename previews stay valid.
- **Tests**: picker cancelled, scan stopped, library removed or switched during the scan, an edit during the scan, both modes from one scan, another library's backup, and nothing on disk changed (hash of every file).
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml backup_apply_preview_` passes.
- **After**: T1, T2

### T4: Apply command
- **Files**: same as T3
- **Operations**:
  1. Add `apply_backup_import(library_id, preview_id)`. Take the sidecar write lock, then the backend lock. Remove the pending import, so each ID works once. Refuse an unknown ID, an older generation, a changed root, or settings that failed to load.
  2. Before the first write, check that every target still exists with the same kind, that its owner is the same, and that every sidecar's bytes are those of the preview. If anything differs, write nothing.
  3. Call `note_mutation`, then write each changed sidecar once with `manifest::write_atomic`, with a new `updatedAt`. Create missing ones. Leave unrelated entries and unknown sidecar fields as they are.
  4. Stop at the first failure. Return written, failed and unattempted items, the failing sidecar and the error.
- **Tests**: `backup_apply_` for the full round trip (criterion 1), Replace after a bulk edit (2), Keep and add (3), a second import writes nothing (5), asset hashes equal, a sidecar changed, removed or created after the preview, a target deleted after the preview, a write that fails on the second of three sidecars and a second import that finishes, an ID used twice, an ID after an edit, a removed library, a waiting cleanup run and tag edit that both finish after the import, and a rename preview that becomes invalid.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml backup_apply_` runs at least 20 tests.
- **After**: T3

## Wave 3: Interface

### T5: Types, client and hook
- **Files**: `src/types.ts`, `src/native.ts`, `src/native.test.ts`, `src/useLibrary.ts`, `src/useLibrary.test.tsx`, `fixtures/backup-import-preview.json` (new, read by a Rust test and a Vitest test so both sides keep the same shape)
- **Operations**: Add `previewBackupImport` and `applyBackupImport` to the client and the hook. Both use the hook's single-operation lock. Ignore answers for another library. After an apply that wrote anything, run one refresh inside the operation and clear the applied token, as other edits do. If that refresh fails, keep the result and ask the scheduler for another.
- **Tests**: `backup import` for busy, cancelled, discarded, applied, partial, failed, a library switch while waiting, and a failed refresh after a successful import.
- **Verification**: `pnpm exec vitest run src/useLibrary.test.tsx src/native.test.ts -t "backup import"` passes.
- **After**: T4

### T6: Dialog
- **Files**: `src/components/BackupImportDialog.tsx` (new), `src/components/BackupImportDialog.test.tsx` (new), `src/App.css`
- **Operations**: Build the steps from the design's Interface section: backup details, mode choice, counts, changed items with before and after, skipped entries by reason, **Export current metadata first**, the confirmation with its exact Replace text, and the result. Long lists use the paged list of `TagRenameDialog.tsx`, moved to its own file. Focus, Tab, Escape and announcements follow that dialog. **Import** is disabled when nothing would change.
- **Tests**: both modes, switching modes without a new preview, each skip reason's text, another library's warning, export and return, confirm and cancel, Escape while writing does nothing, partial result, focus.
- **Verification**: `pnpm exec vitest run src/components/BackupImportDialog.test.tsx` runs at least 15 tests.
- **After**: T5's types

### T7: Sidebar and blocking rules
- **Files**: `src/App.tsx`, `src/App.test.tsx`
- **Operations**: Add **Import JSON backup** under **Export JSON backup**. While the dialog is open, background refresh, cleanup and update installation wait, with the message "Backup import open. Finish or close it before updating." Focus returns to the button when the dialog closes. No usage event.
- **Tests**: the button is off while busy and without a library, the dialog opens and closes, refresh and updates are blocked, focus returns, and no usage event is sent.
- **Verification**: `pnpm exec vitest run src/App.test.tsx -t "backup import"` passes.
- **After**: T6

## Wave 4: Documents, review and app test

### T8: Documents
- **Files**: `docs/metadata-format.md`, `README.md`, `docs/privacy-policy.md`, `docs/manual-test-plan.md`, `docs/product-backlog.md`, `docs/progress-log.md`, `CLAUDE.md`, `AGENTS.md`, `adr/backup-import.md`
- **Operations**: Describe the rules, and remove every statement that import does not exist. Add test rows IMPORT-01 to IMPORT-10, one per success criterion.
- **Verification**: `git grep -n -i "import is not implemented\|no .*import"` finds no outdated statement in these files.

### T9: Review
- **Agents**: `reviewer-silent-failures`, `reviewer-concurrency` and `reviewer-skeptical-senior`, once each on the whole change.
- **Verification**: each finding is fixed with a test, or listed with the reason it stays.
- **After**: T1 to T8

### T10: App test on macOS
- **Operations**: Build the app with the test identifier and run IMPORT-01 to IMPORT-10 on disposable libraries, on the internal disk and on an exFAT image. Record the results. Windows is not run unless the owner asks. "Windows checks" still compiles the code and runs the tests there.
- **Verification**: the results table has a line for every row.
- **After**: T9

## Files changed by more than one task

| File | Tasks | Order |
|---|---|---|
| `backup_import.rs`, `backup_import_tests.rs` | T1, T2, T3, T4 | One after another |
| `backend.rs`, `lib.rs` | T3, T4 | One after another |
| `App.css`, `TagRenameDialog.tsx` | T6 | One task |

The main session does the tasks in number order, so no two tasks edit a file at the same time.

## Requirements coverage

| Design requirement | Tasks | Checked by |
|---|---|---|
| 1. Pick a file, preview, write only after confirming | T3, T4, T6, T7 | Criterion 6 |
| 2. Tags, notes, UUIDs and unknown fields come back | T1, T2, T4 | Criteria 1, 2, 4 |
| 3. Nothing is lost unless the user chose Replace | T2, T4, T6 | Criteria 3, 9 |
| 4. Only sidecars are written | T4 | Criterion 6 |
| 5. Entries not imported are listed with a reason | T1, T2, T6 | Criteria 7, 10 |
| 6. Exact result after a failure, repeatable | T4, T5, T6 | Criteria 5, 8 |

## Risks

- **Large libraries.** The preview keeps the backup's matched entries in memory until it is applied or replaced by another.
- **Writing holds the backend lock**, like the rename command. The app can't start another action until the import ends.
- **Cloud folders.** Reading a sidecar that is online only downloads it, as a scan does today.

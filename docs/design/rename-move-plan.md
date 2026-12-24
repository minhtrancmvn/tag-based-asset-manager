# Implementation Plan: Rename and move files

Status: Approved by the owner on 2026-12-24, with the three review agents and small test folders in OneDrive and iCloud Drive that are removed after the test.

- Design: `docs/design/rename-move.md`, approved by the owner on 2026-12-24.
- `$W` means `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/rename-move`. Every path below is under it.
- The branch starts from `main` after pull request #41. Find symbols by name, not line number.

## What reading the code and testing added to the design

1. **The empty placeholder works.** Tested on 2026-12-24 on APFS, exFAT and FAT32 test disks: creating it fails if the name exists, also in other letter case; a file renamed over it keeps its size and date; and a folder is never renamed over a folder that has something in it. A placeholder for a file must be a file and for a folder a folder. What is left of the risk: for a file, another program would have to write into the empty placeholder in the instant before the rename.
2. **The note about a planned move must be cleared** when an item is put back after a failed write. Otherwise a later copy of the folder could look to automatic cleanup like a move that stopped halfway.
3. **Records of items inside a moved folder need no work.** Their sidecars travel with the folder, and the next scan finds the UUIDs there. T3 tests this.

## Success criteria

1. After a rename or move, tags, notes, UUID and unknown fields are at the new place, and the file's bytes and modification time are the same.
2. An existing file, folder or metadata entry is never replaced, also when the name appears after the checks.
3. If any check fails, nothing on disk changes.
4. After a failure or stop at any step, every file and every entry still exists, and the result names what moved and what did not.
5. After a stop, the existing cleanup finishes the move wherever the design says it can.
6. The app keeps the selection, and the current folder follows its new path.
7. The interface never sends a path, and the content security policy and the frontend's permissions are unchanged.

## Rules for every task

- **Tests first.** Write the named tests, see them fail, then implement. Prefixes: Rust `move_name_`, `move_disk_`, `move_apply_`; Vitest `rename and move`.
- **GitNexus.** Run `impact` before editing an existing symbol and `detect_changes` before each commit. Tell the owner before editing a HIGH or CRITICAL symbol.
- **Locks.** Sidecar write lock first, then the backend lock, as in Delete. The lock of the local records is never held during a file operation.
- **Test data.** Temporary folders, small disk images and disposable libraries only. App tests use a separate app identifier, never the installed app's data.
- **Commits.** Local commits per wave. No push, pull request, merge or release without the owner's word.
- **End of each wave:** `cargo fmt --check`, clippy with `-D warnings`, `cargo test`, `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` pass.

## Wave 1: Names and the rename on disk

T1 and T2 don't depend on each other.

### T1: Name rules
- **Files**: `src-tauri/src/asset_move.rs` (new), `src-tauri/src/asset_move_tests.rs` (new), `src/assetName.ts` (new), `src/assetName.test.ts` (new), `fixtures/asset-names.json` (new)
- **Operations**: Add `check_name(name) -> Result<(), NameProblem>` in Rust and `nameProblem(name)` in TypeScript with the design's rules. Rust decides; the TypeScript copy is only there to show the problem while typing. The fixture lists names with the expected answer, and both sides test against it. A name that passes also passes `manifest::validate_key`.
- **Tests**: `move_name_` and Vitest, each reading the fixture: every forbidden character, control characters, leading dot, trailing dot and space, each reserved Windows name with and without an extension, 255 and 256 bytes, Vietnamese and Japanese names, repeated dots.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml move_name_` and `pnpm exec vitest run src/assetName.test.ts` pass on the same fixture.

### T2: Rename without overwriting
- **Files**: `src-tauri/src/asset_move.rs`, `src-tauri/src/asset_move_tests.rs`, `src-tauri/Cargo.toml` only if a Windows feature is missing
- **Operations**:
  1. Add `rename_new(from, to) -> Result<(), RenameError>`, with `AlreadyExists`, `OtherVolume`, `InUse` and `Other`.
  2. macOS: `renamex_np` with `RENAME_EXCL`. On `ENOTSUP`, create the placeholder with "create new" (a file for a file, a folder for a folder), then rename over it. If that rename fails, remove the placeholder only if it is still empty and still the one the app created.
  3. Windows: `MoveFileExW` with write-through, without the replace and copy flags, so that it neither overwrites nor copies to another drive.
  4. A change of case only uses an ordinary rename after checking that both names are the same item. On Windows the same call as in step 3 does it.
- **Tests**: `move_disk_` for file and folder, name taken by a file, an empty folder and a filled folder, case only, contents and modification time unchanged, and the placeholder way forced on an ordinary folder, with a failing rename that leaves no placeholder. A test marked `#[ignore]` runs the same cases in a folder given by an environment variable, for exFAT and FAT32 images.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml move_disk_`, then the ignored test on an exFAT and a FAT32 image.

## Wave 2: Commands

### T3: Checks, writes and commands
- **Files**: `src-tauri/src/asset_move.rs`, `src-tauri/src/asset_move_tests.rs`, `src-tauri/src/sightings.rs`, `src-tauri/src/backend.rs`, `src-tauri/src/lib.rs`, `fixtures/asset-move-result.json` (new)
- **Operations**:
  1. Add `rename_asset(library_id, asset_id, new_name)`, which adds the current extension of a file itself, and `move_assets(library_id, asset_ids, folder_id)`. Both build the same list of steps (item, new folder, new name) and use one function.
  2. Run the design's seven checks for all items before the first change. Reuse the path, link, size and time checks of Delete; share them instead of copying them.
  3. For each source folder, in order: note the moves (`begin_moves`), rename the items one by one, write the destination's sidecar, write the source's sidecar, save the new records (`finish_unit`). A new sidecar and both existing ones get the current time as `updatedAt`.
  4. If the destination's sidecar can't be written, put the items of the group back with `rename_new`, last one first, and clear their notes with a new `WriteGuard::cancel_moves`.
  5. Call `note_mutation` as soon as anything changed. Remove the old rows from the scan snapshot, as Delete does, so that no command can use them until the refresh.
  6. Return `moved` (old and new row ID), `notMoved` (row ID), `leftElsewhere` (an item that couldn't be put back, with both places), `oldEntriesLeft` (true if the source's sidecar could not be written) and `error`. The fixture pins this shape for Rust and TypeScript.
- **Tests**: `move_apply_` for:
  - each check, with a hash of the whole library before and after;
  - a name that appears between the check and the rename;
  - rename in one folder with one sidecar write, and a move with two;
  - a destination without a sidecar, items without metadata, notes and unknown fields;
  - a folder with its own entry, one whose entry is in the parent, tagged items inside a moved folder, and the scan after it;
  - items from three source folders with a failure in the second;
  - each row of the design's table of failures, by making that step fail;
  - a stop after each step, followed by the existing cleanup;
  - cleared notes after putting back;
  - a pending rename preview that is refused afterwards, and a library removed before the call.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml move_apply_` runs at least 25 tests, and all `trash_`, sightings and cleanup tests pass unchanged.
- **After**: T1, T2

## Wave 3: Interface

### T4: Types, client and hook
- **Files**: `src/types.ts`, `src/native.ts`, `src/native.test.ts`, `src/useLibrary.ts`, `src/useLibrary.test.tsx`
- **Operations**: Add `renameAsset` and `moveAssets`. Both use the hook's single-operation lock. If anything changed, clear the applied token and refresh once inside the operation with `refreshInOperation`. "Rescan before…" errors use the existing recovery. The result goes back to the app with the old and new row IDs. No usage event.
- **Tests**: `rename and move` for success, partial result, refusal, an outdated row, a library switch while waiting, a failed refresh afterwards, and no usage event.
- **Verification**: `pnpm exec vitest run src/useLibrary.test.tsx src/native.test.ts -t "rename and move"` passes.
- **After**: T3's result shape

### T5: Dialogs
- **Files**: `src/components/RenameAssetDialog.tsx`, `src/components/MoveAssetsDialog.tsx` and a test file for each (all new), `src/App.css`
- **Operations**: Build both dialogs as the design describes. Long folder lists use `PagedList`. Focus, Tab, Escape and announcements follow `DeleteAssetsDialog`. The note about subtitles appears when a scanned `.srt` or `.vtt` file beside a video has its name.
- **Tests**: extension shown and not editable, each name problem, Enter with a valid and an invalid name, a folder with a dot in its name, search in the folder list, folders that can't be chosen, the subtitle note, partial result, Escape while working does nothing, and focus.
- **Verification**: `pnpm exec vitest run src/components/RenameAssetDialog.test.tsx src/components/MoveAssetsDialog.test.tsx` runs at least 16 tests.
- **After**: T1

### T6: Menu, F2 and following the new path
- **Files**: `src/App.tsx`, `src/App.test.tsx`, `src/folderBrowse.ts`, `src/folderBrowse.test.ts`
- **Operations**: Add **Rename…** and **Move to…** to the row menu, F2 on a focused row or card, and **Move to…** to the selection bar. Add a pure function `followMoves(path, moves)` and use it for the current folder, the Back and Forward history and the selection. While a dialog is open, background refresh, cleanup and app updates wait. Close an open preview of a moved item before the call, so a playing video doesn't hold the file on Windows. Tag drafts of moved rows block the action, as other edits do.
- **Tests**: menu entries off for Missing rows and while busy, F2 not acting in a text field, selection and folder after renaming the current folder and one above it, history, blocked refresh and update, and focus on the row at its new place.
- **Verification**: `pnpm exec vitest run src/App.test.tsx src/folderBrowse.test.ts -t "rename and move"` passes.
- **After**: T4, T5

## Wave 4: Documents, review and app test

### T7: Documents
- **Files**: `docs/metadata-format.md`, `README.md`, `docs/privacy-policy.md`, `docs/manual-test-plan.md`, `docs/product-backlog.md`, `CLAUDE.md`, `AGENTS.md`
- **Operations**: Describe the rules, correct every statement that the app never renames or moves files, and add test rows MOVE-01 onwards.
- **Verification**: `git grep -n -i "never rename\|asset rename\|rename/move"` finds no outdated statement.

### T8: Review
- **Agents**: `reviewer-silent-failures`, `reviewer-concurrency` and `reviewer-skeptical-senior`, once each on the whole change, because this feature changes the user's files. They run only if the owner agrees.
- **Operations**: Check each finding against the code, fix the real ones test first, and list the others with the reason.

### T9: App test on macOS
- **Operations**: Run the MOVE rows in the real app with a disposable library on APFS and on an exFAT image: rename, change of case, move of files and folders, taken names, a video that is playing, subtitles, and a comparison of every file's hash before and after. OneDrive and iCloud Drive with an online-only file need a test folder in the owner's cloud storage, so they run only if the owner agrees.
- **Not covered**: the app on Windows. Automated tests run there with every pull request.

## Risks

| Risk | Answer |
|---|---|
| A user's file is lost or overwritten | Only calls that refuse an existing name, tests that make the name appear at the worst moment, and hashes of the whole library in the tests |
| Tags end up on another file | Metadata is written only after the file is at its new place, and an entry under the new name blocks the action |
| A cloud drive reacts slowly or downloads an online-only file | Only names change and no content is read. Checked in T9 if the owner agrees |
| Windows behaves differently | Automated tests run on Windows. The app itself stays untested there and the documents say so |

# Metadata backup import

Status: Approved by the owner on 2026-12-23. The [plan](backup-import-plan.md) is approved too. The owner left the open questions to the recommendations below.

## Problem

The app can export a library's tags and notes to a JSON file but can't load that file back. If sidecars are lost, or a bulk edit or tag rename goes wrong, the export holds everything needed to recover, and the only way to use it is by hand.

## Requirements

1. The user picks a backup file. The app shows what importing it into the active library would change, and writes nothing until the user confirms.
2. Tags, notes, UUIDs and unknown fields come back from the backup.
3. Nothing in the library is lost unless the user chose to replace it.
4. Only sidecars are written. Asset contents, names and places never change.
5. Whatever can't be imported is listed with a reason.
6. If a write fails, the result says exactly what was written and what was not. Importing the same file again finishes the job.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| An item already has different tags or notes | One choice for the whole import. **Keep and add** (default): current tags stay, missing ones are added, and notes are filled in only where there are none. **Replace**: tags and notes become those in the backup | Adding can't lose anything, but it can't undo a bad bulk edit or tag rename either. That needs Replace. A choice per item doesn't work for hundreds of items |
| How an entry finds its item | By UUID first, then by exact path | A file renamed or moved since the backup keeps its UUID, so its tags land on the right file. When the sidecar is gone there is no UUID left, only the path |
| The item no longer exists | Skip it and list it | An entry without a file would only add a Missing row that automatic cleanup never removes, because the app never saw the file |
| Which library | Any library. The preview shows the backup's library name, folder and date, and says so when it is not the active library | Paths in the backup are relative, so moving a library to another computer works. A wrong file shows up as few or no matches |
| Undo | No undo command at first; it followed in [undo-import.md](undo-import.md). The dialog offers **Export current metadata first** | The export plus a Replace import brings back changed items. It does not remove entries that the import added, and the dialog says so |

## Approaches

1. **Copy the sidecars back byte for byte.** Simple, but it overwrites every change made since the backup, ignores files that moved, and brings back entries for deleted files. Rejected.
2. **Merge entry by entry, with a native preview and apply.** Selected. It follows the pattern of the whole-library tag rename: native code owns the list of changes, and the interface confirms it by an opaque ID.
3. **Restore selected items only.** Useful, but it needs a list with its own selection and filters. Not requested, so left out. It followed later, with the selection made in the list of the app: [restore-selected.md](restore-selected.md).

## Rules

### Reading the file

- A native file picker chooses the file. The path never goes to or comes from the webview.
- The file must be a regular file of at most 1 GiB with `backupVersion` 1. A newer version is refused with a message to update the app.
- Entries come from the parsed `metadata` of manifests with state `valid`, checked by the same rules as a sidecar. `rawBytes` is ignored while reading, so it takes no memory. A manifest that was blocked at export time, or fails the check, is listed and not imported.
- Each manifest path must be `.asset-tags.json` inside a relative folder. Absolute paths, `..` and empty parts are refused.

### Matching

The preview starts with a fresh read-only scan of the library. For each entry in the backup:

1. If its UUID is in exactly one sidecar of the library and that item exists, that item is the target, wherever it is now.
2. If its UUID is there but the file is missing, or it is there more than once, the entry is skipped.
3. If the UUID is nowhere, the item at the same path is the target. Names are compared exactly, including case and Unicode form.
4. The kind must be the same: a file entry never goes to a folder. A folder's tags may come from its own `.` entry or from its parent, and go where the current ownership rules put them.

An item with a blocked sidecar is skipped. If two backup entries want the same item, the one matched by UUID gets it and the other is skipped. If that doesn't decide it, both are skipped. A UUID that appears twice in the backup is skipped. This also affects folders that were copied outside the app, because the copy has the same UUIDs.

### Combining

| | Item has no entry | Keep and add | Replace |
|---|---|---|---|
| UUID | From the backup | Current one stays | Current one stays |
| Tags | From the backup | Current plus the backup's | The backup's |
| Notes | From the backup | Current, or the backup's if there are none | The backup's, also when it has none |
| Unknown fields | From the backup | Current, plus those missing | The backup's win, other current ones stay |

Tags are normalized as in any edit. Items that the backup doesn't mention are never changed, in either mode. An item that would not change is counted as already up to date and not written.

Current UUIDs stay because other parts of the app, such as the cleanup records, refer to them.

### Writing

- Apply takes the library ID and the preview ID, nothing else. The preview returns one ID for each mode, so the ID decides the mode. A preview is used once. A new scan with changes, any edit, or a library switch makes it invalid.
- Before the first write, every sidecar is read again. If one changed since the preview, nothing is written and the user is asked to preview again.
- Each sidecar is written once, atomically, with a new `updatedAt`. A missing sidecar is created. Unrelated entries stay as they are.
- Writes stop at the first failure. The result lists written, failed and unattempted items. There is no rollback across folders.
- Every write calls `note_mutation`.

### Automatic cleanup

- Import takes the sidecar write lock, then the backend lock, like every other sidecar writer.
- While the dialog is open, background refresh and cleanup wait, as for other dialogs.
- If the app holds a 30-day copy of an entry that the import brings back, the next scan drops that copy, because the entry is in a sidecar again.
- A file renamed a moment ago may not have its tags back yet. The import then skips or adds its entry like any other, and cleanup never overwrites an item that has metadata.

## Interface

**Import JSON backup** sits under **Export JSON backup** in the sidebar.

1. The file picker opens.
2. The dialog shows the backup's library, folder and date, then the choice **Keep and add** or **Replace**.
3. Counts follow: items that get new entries, items that change, items already up to date, and skipped entries. Changed items can be opened to show tags and notes before and after. Skipped entries are listed by reason.
4. **Export current metadata first** runs the normal export and returns to the dialog.
5. **Import** asks for confirmation. For Replace the text is: "This replaces the tags and notes of 12 items with those in the backup. There is no undo. To go back later, export the current metadata first. Entries added by this import would stay."
6. The result stays until it is closed. After a failure it names the sidecar and says that importing the same file again continues.

Switching the mode uses the same scan, so it doesn't read the library again.

Escape, focus and keyboard handling follow the existing dialogs. Import is not a usage event.

## Components

- `src-tauri/src/backup_import.rs` (new): reading the file, matching, combining and the preview state. Matching and combining are pure functions.
- `milestone5.rs`: the backup types become readable as well as writable. The export format does not change.
- `backend.rs`, `lib.rs`: two commands, `preview_backup_import` and `apply_backup_import`, plus the picker.
- `src/components/BackupImportDialog.tsx` (new), `useLibrary.ts`, `native.ts`, `types.ts`, `App.tsx`.
- Documents: `metadata-format.md`, `README.md`, `privacy-policy.md` (checked, a change is only needed if it says import doesn't exist), `manual-test-plan.md`, `product-backlog.md`, `CLAUDE.md`, `AGENTS.md`.

No new permission for the webview, no CSP change and no network use.

## Tests

- **Round trip:** export, delete all sidecars, import: every entry is equal to the original, including UUID, notes and unknown fields.
- **Undoing a bulk edit:** export, edit, import with Replace: tags and notes equal the export.
- **Matching:** renamed and moved files, missing files, duplicate UUIDs in the library and in the backup, two entries for one item, a file where a folder was, folder entries held by the parent.
- **Combining:** each cell of the table above, and a second import that changes nothing.
- **Bad files:** not JSON, other JSON, newer version, over the limit, `..` in a path, a blocked manifest.
- **Safety:** a sidecar changed after the preview, a write that fails halfway, a library switched or removed, an edit and a cleanup run racing the import. Asset hashes stay equal.
- **Interface:** both modes, skipped list, cancel, keyboard use, focus return, and a failed import.
- **In the app:** a round trip on macOS with disposable libraries, and the same on Windows if the owner wants it.

## Domain agents

- `general-purpose` for the Rust work
- `typescript-frontend-engineer` for the dialog and hook
- `testing-automation-engineer` for the interface tests
- `reviewer-silent-failures`, `reviewer-concurrency` and `reviewer-skeptical-senior` for review

None is started without the owner's approval of the plan.

## Trade-offs accepted

- Undo by re-importing is incomplete: entries that the import added stay.
- Files renamed after their sidecar was lost can't be found, because neither UUID nor path matches. They are listed as not found.
- A name stored in another Unicode form does not match and is listed.
- Settings are not in the backup, so they are not imported. Saved searches and pinned categories were added later: [backup-settings.md](backup-settings.md).

## Open questions

None that block the plan. The five questions above were decided by recommendation and can be changed at review.

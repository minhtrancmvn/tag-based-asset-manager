# Rename and move files

Status: Approved by the owner on 2026-12-24. The [plan](rename-move-plan.md) was approved the same day and is built on `feature/rename-move`.

## Problem

Files can't be renamed or moved in the app. The user does it in Finder or File Explorer, and the app then has to work out what happened. Automatic cleanup gets most of these right, but not always: on a drive without lasting file IDs a renamed folder can't be recognized, and a file that was edited after it was moved can't either. Its tags then wait on a Missing row. When the app makes the change itself, it knows exactly where the tags belong.

## Requirements

1. The user can rename one file or folder, and move one or more to another folder of the same library.
2. Tags, notes, UUID and unknown fields stay with the item.
3. Nothing is ever overwritten: no file, no folder and no metadata.
4. File contents never change.
5. A failure or crash at any point loses no file and no tags. The result says exactly what was moved and what was not.

This is the first feature that changes the names and places of the user's files. Delete, which uses the Trash, is the only other action that touches them.

## Decisions

The owner confirmed these on 2026-12-24.

| Question | Decision | Reason |
|---|---|---|
| How many at once | Rename one item at a time. Move any selection to one folder | Renaming many files needs name patterns and a preview list, which is a feature of its own. Added later: [batch-rename.md](batch-rename.md), where `rename_assets` replaced `rename_asset` |
| The name is already taken | Refuse and say so | Replacing could destroy a file. Adding a number would give a name the user didn't choose |
| Changing the extension | Not possible. The dialog shows it beside the field | It doesn't convert the file and can make it impossible to open |
| Choosing the destination | A **Move to…** dialog with a searchable list of the library's folders | It works the same in List and Cards and with the keyboard. Dragging was added later, see [new folder and dragging](new-folder-and-drag.md) |
| Making a new folder | Left out. A folder made in Finder or File Explorer appears in the app after the next refresh | Not requested, and it would be another way to change the library. Added later, see [new folder and dragging](new-folder-and-drag.md) |
| Moving to another library or drive | Left out; added later, see [move-library.md](move-library.md) | Between drives a move is a copy and a delete, with its own ways to fail halfway |
| Undo | At first no undo command. Since then the latest rename or move can be undone, see [undo-move.md](undo-move.md) | Both directions work the same way and keep the tags |

## Approaches

1. **Change the file and let automatic cleanup move the tags.** Little code, but it takes a minute or more, and it fails in exactly the cases described above. Rejected.
2. **Change the metadata first, then the file.** If the app stops in between, two items can end up with the wrong tags, or tags sit on a name that doesn't exist. Rejected.
3. **Change the file first, then the metadata, and put the file back if the metadata can't be saved.** Selected. If the app stops in between, the old entry is still there as a Missing row, and automatic cleanup already knows how to finish that.

## What the user sees

- The row menu gets **Rename…** and **Move to…**. F2 opens Rename for the focused row. The bar shown for a selection gets **Move to…**.
- **Rename** shows the current name without its extension, selected, and the extension beside it. Problems with the name appear while typing. Enter confirms.
- **Move to…** shows how many items will move and the list of folders. The folder the items are in, the items themselves and anything inside them can't be chosen.
- If a video has subtitle files beside it that carry its name, both dialogs offer to take them along. At first they only warned; see [move-subtitles.md](move-subtitles.md).
- After a rename or move the item stays selected. If the current folder or one above it was renamed or moved, the app stays in it under its new path.
- If only some items were moved, the dialog stays open and lists the ones that were not, with the reason.

Both actions are off while a scan or another operation runs, and for Missing rows and the library folder itself. While a dialog is open, background refresh, cleanup and app updates wait. No usage events are added.

## Rules

### Names

The same rules hold on macOS and Windows, because a library can be used on both. A new name must not:

- be empty, longer than 255 bytes in UTF-8, or the same as the current one,
- contain `/ \ : * ? " < > |` or control characters,
- start with a dot, or end with a dot or a space,
- be a name Windows reserves, such as `CON`, `NUL` or `COM1`, with or without an extension.

An existing name that breaks a rule can still be moved, except one that the metadata format doesn't allow. The name is written exactly as typed, without changing its Unicode form. Changing only upper and lower case is allowed.

### Checks before anything changes

All items are checked first. If one fails, nothing changes.

1. The library is approved, and the item and the destination folder are in the latest scan, inside the library and not links.
2. Kind, size and modification time are as in the scan.
3. The new name is free in the destination folder, compared without case and Unicode form.
4. No entry in the destination's sidecar uses the new name. A Missing entry there would give its tags to the moved item, so the message asks the user to reconnect or remove that entry first.
5. Every sidecar that will change can be read, and the item's UUID is in one place only.
6. The destination is on the same drive and is not the item itself or inside it.
7. The selection doesn't hold both a folder and something inside it, and no two items would get the same name.

### Never overwriting

The check in step 3 is not enough, because another program can create the name right after it. The system itself has to refuse:

- **Windows:** `MoveFileExW` without the replace flag refuses an existing name.
- **macOS on APFS:** `renamex_np` with `RENAME_EXCL` refuses an existing name. Tested on 2026-12-24 for files and folders; it also allows a change of case only.
- **macOS on exFAT and FAT32:** the same call answers "Operation not supported" (tested on 2026-12-24), and an ordinary rename replaces an existing file without a word. There the app first creates an empty file or folder under the new name, which fails if the name exists, and then renames over its own empty item. If the app stops between the two, an empty item stays behind. This was tested on exFAT and FAT32 test disks on 2026-12-24: an existing name is refused, a folder with something in it is never replaced, and the moved file keeps its size and date. A change of case only uses an ordinary rename there, after checking that both names are the same item.
- **Network drives** that refuse the call use the same way as exFAT.

### Order of the writes

Items are handled in groups, one per source folder. For each group:

1. The app notes the planned moves in its local record, as automatic cleanup does.
2. Files and folders are renamed or moved one by one. Each is checked again right before. The first failure stops this step, and the items already moved go on to step 3.
3. The destination's sidecar is written once, with all the entries.
4. The source's sidecar is written once, without them.
5. The local record gets the new places.

A rename inside one folder needs one sidecar write instead of two. Items without metadata need none. Both sidecars get a new `updatedAt`, because this is an action of the user. A folder's own `.` entry travels inside the folder and needs no write; an entry for the folder in its parent's sidecar moves to the new parent's sidecar. The first group with a failure ends the run.

### When something goes wrong

| What happens | Result |
|---|---|
| An item can't be moved, for example because another program has it open on Windows | It stays where it was. Items moved before it keep their new place, with their tags |
| Step 3 fails | The items of this group are put back, also without overwriting. The note from step 1 is cleared. If one can't be put back, the result names its old and new place. Its entry is still in the old folder as a Missing row |
| Step 4 fails | The items are in their new place with their tags. The old entries remain, so the UUIDs show as duplicates until automatic cleanup finishes the move by its existing rules |
| The app stops during step 2 or before step 3 | The old entries show as Missing. Automatic cleanup moves them by file ID or, for files, by size and time. If it can't, the entry stays Missing with its tags |
| The app stops between steps 3 and 4 | As when step 4 fails |

In every row the tags are still in a sidecar. The weakest case is a folder whose tags are in its parent's sidecar, on a drive without file IDs, when the app stops in the middle: the user has to add its tags again by hand, reading them from the Missing row.

## Components

- `src-tauri/src/asset_move.rs`, new: the commands `rename_asset(library_id, asset_id, new_name)` and `move_assets(library_id, asset_ids, folder_id)`. The webview sends row IDs and one name, never a path. The function that renames on disk and the sidecar writer are parameters, so tests can make each step fail.
- Locks as for Delete: the sidecar write lock first, then the backend lock. The commands call `note_mutation`, so open rename and import previews become invalid.
- `src/components/RenameAssetDialog.tsx` and `src/components/MoveAssetsDialog.tsx`, new. `useLibrary` runs the operation and refreshes once afterwards inside the same operation, as backup import does.
- `src/App.tsx`: menu entries, F2, and following the selection and the current folder to their new paths.
- `docs/metadata-format.md`, which said that the app never renames or moves assets.

No change to the content security policy, to the frontend's permissions or to the sidecar format.

## Testing

- Rust tests with temporary libraries: every check, every row of the table above by making that step fail, a name that appears between the check and the rename, case-only changes, folders with their own entry and with an entry in the parent, tagged items inside a moved folder, and unknown fields.
- A test that stops after each step and then runs the existing cleanup on the result.
- By hand on a disposable library: APFS, exFAT, OneDrive and iCloud Drive on macOS, with online-only files, and with a video playing while it is renamed. Windows needs its own run, above all for files that another program has open.

## Trade-offs accepted

- Files that belong together, other than a video and its subtitles, are not moved together unless the user selects them all.
- Links to a renamed file from other programs, such as a slicer project, break as they do in Finder.
- On exFAT, FAT32 and some network drives, a crash at the wrong moment can leave an empty item behind, and a program that writes into the reserved empty file in the instant before the rename loses what it wrote. The app checks that the file is still empty right before, which can't close the gap completely.

## Open questions

None.

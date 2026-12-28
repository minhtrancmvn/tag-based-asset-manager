# Undo for Delete

Status: approved and built on `feature/undo-delete` (2026-12-26). The round trip through the real Recycle Bin is an automated test that passes on GitHub's Windows computer. It extends [undo-move.md](undo-move.md) and [undo-tags.md](undo-tags.md), which left Delete out. Subtitles that are deleted with their video were added later, see [delete-subtitles.md](delete-subtitles.md).

## Problem

Delete moves items to the Trash or Recycle Bin. To take that back today, the user opens the Trash, finds the items among everything else there, and puts each one back in its old folder. Because of how macOS works, Finder often doesn't offer "Put Back" for items that an app moved there. The tags return only later, when automatic cleanup sees the file again.

## Requirements

1. The user can undo the latest Delete in one step, for one item or many.
2. Items return to their old place with their tags, notes and unknown fields.
3. Nothing is ever replaced, and nothing in the Trash that the app didn't put there is touched.
4. If going back isn't possible, the app says why, and the items stay in the Trash.

## What was checked

**macOS 27, on 2026-12-26,** with a small separate app and throwaway files, on APFS and on an exFAT disk image:

| Question | Result |
|---|---|
| Does the app learn where an item landed in the Trash? | Yes. `trashItemAtURL` returns the path. The `trash` crate the app uses throws it away, so the app has to make this call itself |
| May the app take the item out again without extra permission? | Yes. macOS refused to let the app list the Trash, but allowed it to rename the two items it had put there back to their old place |
| Is it the same item afterwards? | Yes: same file ID, size, times and content, also for a folder with content |
| Two deleted items with the same name | The second gets a new name in the Trash, and the returned path is that one. Both came back under their old name |
| The old name is taken | The rename is refused and nothing is replaced. exFAT has no such call for a free name; there the app already reserves the name first |

**Windows, from Microsoft's documentation only:** the shell reports the item's place in the Recycle Bin after each delete ([PostDeleteItem](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ifileoperationprogresssink-postdeleteitem)), and reports nothing when the item was deleted for good. How an item is best moved out again is not tried yet.

**Not checked:** iCloud Drive and OneDrive. When the direct call fails, as it does for online-only OneDrive items, the app asks Finder, and then it doesn't learn where the item went.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| One undo or several | The same single offer as for rename, move and tag edits: the latest action counts | One line, one shortcut |
| Does the confirmation before Delete stay | Yes, both steps | Undo ends with the next action or when the app closes, and the Trash can be emptied |
| Some deleted items can't be brought back by the app | Undo is not offered for that Delete | Half an undo is harder to understand than none. The dialog's text about the Trash still applies |
| A Delete that stopped halfway | Undo covers the items that were moved | As for a move |
| The old folder is gone | Refused, with its name. The app doesn't make it again | As for a move |
| Undo after a restart | No | It would need a list of Trash paths on disk, which gets out of date |
| Windows | Included only if tests with the real Recycle Bin pass on GitHub's Windows computer. Otherwise Windows gets no Undo for Delete at first | No test on the owner's PC for now, and this must not be a guess |

## Approaches

1. **The app remembers where each item landed and renames it back itself.** Works without permission on macOS, uses the rename that never replaces, and touches only what the app put there. **Selected.**
2. **Ask Finder to put the items back.** Needs the user's permission to control Finder, and Finder doesn't know the old place of items an app moved there.
3. **Don't use the Trash at first, but a hidden folder in the library, and empty it later.** Undo would be simple, but deleted files would stay in the library folder, sync to other computers, and be left behind after a crash.

## What the user sees

- After Delete the line below the list says "Moved a.stl to Trash / Recycle Bin" or "Moved 3 items to Trash / Recycle Bin", as elsewhere in the app, with **Undo** and a close button. **Cmd+Z / Ctrl+Z** does the same with the rules it has now.
- Afterwards it says "Brought back 3 items", without an Undo button. The items are selected if their folder is on screen.
- If it is refused or stops halfway, the dialog used by the other undos says why and lists the items that are still in the Trash.
- When Undo isn't offered, the line still says what was deleted.
- The text in the Delete dialog gets one sentence: Undo below the list brings the items back until the next action, and what to do when it isn't offered.

## Rules

- **What is remembered, in native memory only:** for each item its place in the Trash, its old place, kind, size, time and file ID, and the metadata entry that was removed. The page gets an opaque ID, never a path in the Trash.
- **When it ends:** with the next Delete, rename, move or tag edit, on success, when the line is closed, and on a library switch or removal. The page drops the offer; native keeps its memory until the next Delete that moved something, and checks everything again anyway.
- **Checks before anything changes,** for all items:
  - the item is still at its place in the Trash and is the same one (kind, size, time, and file ID where IDs last);
  - the old folder is there, inside the library, and not a link;
  - the old name is free, without case and Unicode form;
  - no other metadata entry has that name, and the sidecar can be read.
- **Order:** the items go back one by one with the rename that never replaces. Then each sidecar is written once with the entries put back. The first failed item stops the run.
- **Entries** return exactly as they were removed, with their UUID. A folder's own sidecar went to the Trash inside the folder and returns with it. If the same UUID is in use in the library again by then, the item returns without its entry, and the dialog says so.
- **If the sidecar can't be written,** the items stay in their old place without tags. The copy that Delete saves for 30 days is still there, and automatic cleanup puts the tags back from it as today. The same happens if the app stops between the two steps.
- **After success** that saved copy is removed, so cleanup doesn't act on it later.
- **Emptied Trash:** the app says that the items are no longer in the Trash.
- Locks as for Delete: the sidecar lock first, then short backend locks, and `note_mutation`.
- No usage event.

## Changes

- `src-tauri/src/trash_place.rs`, new: moves one item to the Trash and returns its place, or nothing if the system doesn't tell; takes an item back from there. macOS: `trashItemAtURL` directly, with Finder as the fallback as today. Windows: the shell call with a progress sink.
- `src-tauri/src/asset_operations.rs`: Delete remembers the places and the removed entries. `TrashResult` gets `undoId`.
- `src-tauri/src/undo_delete.rs`, new: the command `undo_delete(library_id, undo_id)`.
- `src-tauri/src/asset_move.rs`: its rename that never replaces is shared.
- `src/deleteUndo.ts`: the texts of the line. `src/useLibrary.ts`, `src/native.ts`, `src/App.tsx`, `DeleteAssetsDialog.tsx`: the call, the line, the shortcut and the sentence.
- Docs: README, `metadata-format.md`, backlog, manual test plan, progress log, CLAUDE.md.
- No change to the sidecar format, the content security policy or the capabilities. On Windows the `windows` crate and its `windows-core`, and on macOS `objc2-foundation`, become direct dependencies; `trash` already brings all three in.

## Tests

- Rust, with an injected Trash folder: every check above; several items from several folders; a folder with its own sidecar; a failure in the middle; a failed sidecar write followed by the existing cleanup; an item replaced in the Trash by another; a name taken between the check and the rename; the memory ending when it should.
- Rust with the real Trash and throwaway files: one file and one folder, there and back. On Windows it runs on GitHub's computer.
- Frontend: the line, the shortcut, no offer without `undoId`, the partial result, the selection.
- In the real app on macOS: APFS, an exFAT image, a name taken in Finder, an item deleted from the Trash by hand, a folder. iCloud Drive and OneDrive only with the owner's permission for a small test folder.

## Risks

- A future macOS version may stop letting an app take its own items out of the Trash. Undo would then be refused with the system's reason, and the items would stay in the Trash.
- Finder keeps its own note about where a trashed item came from. After Undo such a note can stay behind in the Trash without an item. It has no effect.
- Large folders on exFAT or a network drive have their own Trash on the same drive, so bringing them back is a rename and quick. If the Trash is on another drive, the app refuses instead of copying.

## Left out

- Undo for older Deletes, or after a restart.
- A list of the Trash inside the app.
- Making a missing parent folder again.

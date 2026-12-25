# New folder inside the Move dialog

Status: approved by the owner on 2026-12-26, built on `feature/move-new-folder`. It replaces the "New folder inside the Move dialog" item under "Left out" in [new-folder-and-drag.md](new-folder-and-drag.md).

## Problem

Often the user notices only in the Move dialog that the right folder doesn't exist yet. Today that means closing the dialog, choosing **New folder** above the list, which selects the new folder instead of the items, selecting all the items again, opening the dialog again and finding the new folder in it. If the library has no other folder at all, the dialog can only tell the user to do that.

## Requirements

1. The user can make a folder without leaving the Move dialog, and it is then the chosen destination.
2. The user sees where the folder will be made before making it.
3. The folder can be made where the items are now, although that folder itself is no destination. "Sort these files into a new subfolder" is the most common case.
4. The selection stays, and nothing moves before the user confirms the move.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| When is the folder made | At once, with its own button **Make folder**. Moving is a second step | The user sees the result in the list, and a problem with the name appears before the move. If the move then fails, it is clear what was done |
| Cancel after making a folder | The empty folder stays | The user asked for it with its own button, as in the save dialogs of macOS and Windows. The app has no command that removes a folder except Delete |
| Where it is made | In the folder the items are in now. If a folder is chosen in the list, in that one, and the user can switch between the two | Covers "a new subfolder here" and "a new folder over there" without a second folder list |
| First text in the name field | The text in "Find a folder" if no folder matches it, otherwise "New folder" as in the toolbar's dialog | Who searched for "Dragons" and found nothing usually wants to make exactly that |
| Several levels at once (`A/B`) | No, `/` is refused as in every name | Rare, and the user can make the second folder inside the first |
| When items were dropped on a folder | Not offered | That dialog has no list. The folder was chosen by the drop |

## Approaches

1. **The dialog calls the existing `create_folder`, then the user moves.** No native change. The name rules, the check for a Missing entry with that name and the refresh are there already. **Selected.**
2. **One new native command that makes the folder and moves.** One confirmation less and no empty folder after Cancel. But when the move is refused after the folder was made, the app has to remove it again, or explain it, and this new path needs its own crash rules.
3. **Open the toolbar's New folder dialog on top.** Little new code, but two dialogs on top of each other, with two titles and two Cancel buttons.

## What the user sees

- To the right of "Find a folder" is a button **New folder**. If nothing matches the search, it is also below "No folder matches." as **Make "Dragons"…**, which opens the same row with that name. If the library has no other folder, the button stands in place of the list, and the hint to close the dialog is gone.
- The button opens a row between the list and the dialog's buttons: a name field with its text selected, "In", and **Make folder** and **Cancel**. "In" is plain text with the current folder, or a choice between the current and the chosen folder when one is chosen. A folder chosen in the list while the row is open becomes the place for the new one.
- Problems with the name appear while typing, with the same words as in the toolbar's dialog. Enter makes the folder and never moves anything. Escape closes only this row; a second Escape closes the dialog.
- While the row is open, **Move** is off, so that a typed name can't be overlooked.
- Afterwards the row closes, the search is cleared, and the new folder is in the list, chosen and scrolled into view. The focus is on it, so Enter moves the items. A key that is still held down does nothing.
- If the folder can't be made, the reason is shown and the row stays open with the text.
- After the move everything is as today. **Undo** moves the items back; the folder made before stays.

## Rules

- **Checks** are those of the toolbar's dialog, in the page and again in native: name rules, a taken name without case and Unicode form, and a Missing entry with that name.
- **Refresh.** `createFolder` reads the library again once inside its operation, as today. The items to be moved keep their row IDs. If one changed on disk meanwhile, the move is refused as it is today.
- **If that refresh fails,** the folder exists but the list doesn't have it. The dialog says "The folder was made, but the list could not be read again. Close this and choose Rescan." It doesn't guess a row, because native would refuse it.
- **The view behind the dialog stays.** Unlike the toolbar's dialog, this one doesn't clear filters and doesn't select the new folder, because the items are still selected.
- **While a folder is being made** the dialog can't be closed and all its controls are off, as during a move.
- **Subtitles, typed drafts, updates and background refresh:** no change, the dialog already covers them.
- No usage event.

## Changes

- `src/components/NewFolderRow.tsx`, new: the row. `folderNameProblem` in `src/assetName.ts` holds the check and its texts, shared with `NewFolderDialog.tsx`.
- `src/components/MoveAssetsDialog.tsx`: the button, the row, choosing the new folder. HTML doesn't allow a form inside a form, so the row handles Enter itself.
- `src/components/PagedList.tsx`: the list shows 25 folders at first; it needs a way to show enough of them for the new one to be visible.
- `src/App.tsx`: passes `createFolder` and the content of each folder to the dialog. The current folder is the one the items are in.
- `src/App.css`: the row and the button.
- Docs: README, `new-folder-and-drag.md`, manual test plan, progress log, CLAUDE.md.
- No change to native code, the sidecar format, the CSP or the capabilities.

## Tests

- Frontend: made in the current and in a chosen folder; the name from the search; each name problem; Enter and Escape in the row; Move off while it is open; the new folder chosen beyond the first 25; no other folder in the library; a refusal; a failed refresh; not offered after a drop; the selection kept after Cancel.
- In the real app on macOS: make and move with the keyboard only, make and then Cancel, a name taken in Finder at the last moment, Undo after the move.

## Risks

- A user can leave empty folders behind by making one and cancelling. They are visible in the list and easy to delete.
- On a slow drive the refresh after making the folder takes as long as any other, and the dialog waits for it.

## Left out

- Making folders on several levels at once.
- Removing the folder again on Cancel or Undo.
- Renaming or deleting folders in the dialog.

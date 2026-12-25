# Undo for rename and move

Status: approved by the owner on 2026-12-25, built on `feature/undo-move`. It replaces the "No undo command" decision in [rename-move.md](rename-move.md).

## Problem

A wrong move or rename has to be put right by hand: find the items in the other folder, select exactly those, and move them back. That is easy for one file and tedious for twenty that now sit among others. Dragging makes a wrong folder more likely, although it asks first.

## Requirements

1. The user can undo the latest rename or move, however it was started (menu, F2, selection bar or dragging).
2. The items go back to their old folder or name with the tags and notes they have now.
3. Nothing is ever replaced. If something changed so that going back isn't safe, nothing happens and the app says why.
4. It is always visible what Undo would do before it is used.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| How many steps | Only the latest rename or move | The app can then always show what Undo will do. With a history, a key press could move files the user no longer has in mind |
| How long | Until the next rename or move, until the notice is closed, or until the library is switched or the app closed | Nothing new is stored on disk. After a restart the item can still be moved by hand |
| Confirmation | None | Undo is asked for explicitly, the notice names the action, and going back can't replace anything |
| Tags changed since | They stay as they are now | Undo puts the item back in its place. It is not a history of its tags |
| One item can't go back | None goes back, and the app names the item | The same rule as for a move, so there is no half-done state to explain |
| Redo | None | The item can be renamed or moved again |

## Approaches

1. **Run the existing commands in the other direction.** Undoing a move is `move_assets` to the old folder; undoing a rename is `rename_asset` with the old name. The page remembers what was moved. No new native command, and every existing check, the crash safety and the result shape apply as they are. **Selected.**
2. **A native journal and an `undo_move` command.** Handles items that came from several folders in one step and could survive a restart. It needs new state, a new command and changes to how moves are grouped. Not worth it: a selection is made in one folder, so several source folders hardly occur.
3. **A lasting history with many steps.** Everything outside the app would have to be checked against it as well. Out of proportion.

## What the user sees

- After a rename or move, the footer of the list shows for example "Moved 3 items to Models" or "Renamed a.stl to b.stl" with an **Undo** button and a close button. It takes the place of the hint about selecting multiple items, so no row moves or is covered. It has no timer.
- **Cmd+Z / Ctrl+Z** does the same while that notice is shown. In a text field the key keeps undoing text. It does nothing while a dialog or menu is open, and holding it does nothing more.
- Afterwards the footer says "Moved 3 items back to F", without an Undo button. The app stays in the folder on screen. Items that are visible there are selected.
- If it is refused or fails halfway, a dialog says why, with the same item list that a move shows.
- Undo is off, with the reason, while a scan or another operation runs, or while a typed tag or note on one of the items is unsaved.

## Rules

- **What is remembered:** the kind of action, the old folder or name, and for each moved item its new row ID, its kind and its metadata ID. Only in memory, in the page.
- **When it is offered:** when at least one item was moved and native reported neither `leftElsewhere` nor `oldEntriesLeft`. After a move that stopped halfway it covers the items that did move. It is not offered when the items came from several folders, or when the old name breaks today's name rules, because native would refuse it.
- **Before it runs:** every remembered row must still be there, not Missing or blocked, with the same kind. An item that had metadata must still have the same metadata ID, so a different file that now has the name is not moved in its place. An item without metadata can't be told from a replacement of the same kind. The old folder must still be in the list; it is not made again.
- **Native then checks as for any move:** the item on disk is as scanned, the old name is free, no Missing entry holds it, and the drive is the same.
- **After a refusal** the notice stays, so the user can fix the cause and try again. If only some items went back, it covers the rest.
- **Forgotten** on the next rename or move, on success, when closed, and on a library switch or removal. A refresh, a tag edit, a tag rename or a backup import does not remove it; the checks above decide.
- Subtitles that went along with a video are items of the same action ([move-subtitles.md](move-subtitles.md)). Each has its own old name remembered since [batch-rename.md](batch-rename.md), so after a partial undo they can also go back without the video. A rename of several items is one action, and undoing it gives each its old name.
- No usage event.

## Changes

- `src/moveUndo.ts`: builds the remembered action from targets and result, its texts, and the check against the current rows. Pure, with its own tests.
- `src/App.tsx`: the state, the footer notice, the shortcut in `handleShortcut`, and the call to the existing `moveAssets` or `renameAsset` with `followRelocation`.
- `src/components/UndoMoveDialog.tsx`: a small dialog for a refusal or a result that is not complete, with the wording "moved back" and "renamed back" in `MoveOutcome.tsx`.
- `docs`: this decision in `rename-move.md`, README, backlog, manual test plan.
- Native code: no change.

## Risks

- On macOS the app's standard Edit menu has its own Undo with Cmd+Z. Tried in the real app on 2026-12-25: the page receives the key first, so the shortcut works.
- Undo moves files on one key press. The visible notice and the checks limit this; nothing can be lost, because nothing is replaced.

## Left out

- Undo for tag rename, backup import and New folder. Tag edits and Delete were left out as well and followed in [undo-tags.md](undo-tags.md) and [undo-delete.md](undo-delete.md); the latest action can now be any of the four.
- Several steps, redo, and undo after a restart.

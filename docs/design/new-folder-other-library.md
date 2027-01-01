# New folder in another library

Status: approved by the owner on 2027-01-01, built on `feature/new-folder-other-library`. It adds what [move-library.md](move-library.md) left out, and extends [move-new-folder.md](move-new-folder.md) to the other library.

## Problem

The Move dialog can make a folder in the open library, but as soon as another library is chosen under **Library**, the **New folder** button is gone. If the right folder doesn't exist there yet, the user has to close the dialog, open the other library, make the folder, come back, select the items again and wait for the other library to be read again. Or the items land in the library folder and have to be sorted later.

## Requirements

1. The user can make a folder in the chosen other library without leaving the Move dialog, and it is then the chosen destination.
2. It works and looks the same as in the open library.
3. The other library is not read a second time. In a big library or on a network drive that can take minutes.
4. The selection stays, and nothing moves before the user confirms the move.
5. Nothing changes for moves inside one library.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| When is the folder made? | At once, with **Make folder**. Moving stays a second step | As in the open library |
| Where is it made? | In the folder chosen in the list, otherwise in the library folder. The user can switch between the two | The items are in another library, so there is no "folder they are in now" |
| Cancel, a stopped copy, or Undo afterwards | The empty folder stays | As in the open library. The app removes folders only with Delete |
| A name that is already taken there | The names of folders are checked while typing, those of files and Missing entries when **Make folder** is pressed | The dialog knows only the folders of the other library. Sending every file name just for this check would be a lot of data in a big library |

## Approaches

1. **A new native command that makes the folder and adds it to the list the app already holds.** Nothing is read again, and the page still sends only IDs and a name. **Selected.**
2. **Use the existing `create_folder` with the other library's ID, then read that library again.** That command needs a scan of the library from this run, which a library that wasn't opened yet doesn't have. Every new folder would also cost a full reading.
3. **Send the new folder's name along with the move, and make it there.** One step less, but if the move is then refused or stopped, the app has to remove the folder again or explain it, and a crash in between needs its own rules.

## What the user sees

- **New folder** stands to the right of "Find a folder" for the other library, too, once its folders are listed. While they are being read, or if the library can't be reached, it isn't there.
- The row that opens is the known one: a name, "In", **Make folder** and **Cancel**. A search without a match offers **Make "Dragons"…**.
- "In" shows the other library's name for its library folder.
- Afterwards the new folder is in the list, chosen and scrolled into view, with the focus on it. Enter moves the items.
- If the name is taken by a file or held by a Missing entry, the reason appears in the row, and the typed name stays.
- If the folder it should go in is gone by now, the row says "This folder is no longer in Prints." and offers **Read again**, which reads the folders of that library again. The items stay selected.

## Rules

- **Which library and folder.** The command takes the open library's ID, the ID of the latest list of folders, the ID of the folder to make it in, and the name. It never takes a path. It works only while that list is the latest one and the other library is still in the app at the same place, and only for a folder on the list. These are the rules of the move itself.
- **Checks before making it** are those of `create_folder`, by the same code: name rules, no link on the way, a taken name without case and Unicode form, a Missing entry with that name, and a tag file that can be read. An existing folder is never reused or replaced.
- **Locks.** The lock for tag files is held from the checks until the folder is there, as today. The lock of the folder list is never held while the drive answers.
- **After it,** the folder is added to the native list, so the move accepts it. The list of used metadata IDs stays as it is, because a new folder has none.
- **The open library isn't refreshed.** Nothing in it changed. The other library isn't opened, and its saved rows aren't touched. It is scanned anyway when it is opened, and the folder then shows up.
- **The move checks everything again,** as it does today. If the new folder was removed meanwhile, the move is refused and nothing changes.
- **While the folder is being made** the dialog can't be closed and all its controls are off. Making one folder can't be stopped.
- **No answer.** If the drive disconnects while the folder is being made, the error is shown. The folder may be there; a second try then says that the name is taken. **Read again** is offered beside every refusal, so the user can look.

## Changes

- `src-tauri/src/asset_move.rs`: the part of `create_folder_in` after the lookup of the folder becomes a function of its own that takes the library's place on disk and the folder.
- `src-tauri/src/library_move.rs`: the command `create_move_folder`, which returns the new folder in the shape of the others on the list.
- `src/native.ts`, `src/types.ts`, `src/useLibrary.ts`: the call, inside the operation lock and without a refresh.
- `src/components/MoveAssetsDialog.tsx`: the button and the row for the other library; the new folder is added to the list on the page.
- `src/components/NewFolderRow.tsx`: works with the folders of both kinds of list, and shows **Read again**.
- `fixtures/library-move.json`: the answer of the new command, pinned on both sides.
- Docs: README, `move-library.md`, backlog, manual test plan, progress log, CLAUDE.md. The README's section on limits also still says that items can't be moved to another library; that sentence is corrected.
- No new dependency, no change to the format of tag files, the content security policy or the frontend's permissions. No usage event.

## Tests

- **Rust,** with two temporary libraries: made in the library folder and in a subfolder; a move into it right afterwards, and Undo; a name taken by a folder, by a file, in another case and in another Unicode form; a Missing entry; an unreadable tag file; a folder that is gone, or was replaced by a link; an old list; a folder ID that isn't on the list; a library removed from the app meanwhile. After each refusal nothing has changed on disk.
- **Page:** the button only once the folders are listed; the place with and without a chosen folder; the name from the search; the new folder chosen and movable, also beyond the first 25; each refusal and **Read again**; switching the library with the row open; no second reading after making a folder.
- **In the real app on this Mac,** with throwaway libraries: one on the same drive and one on an exFAT disk image, with the keyboard only; make and then Cancel; a name taken in Finder; Undo after the move.
- **Windows:** the automated checks. The app itself is not tested there for now.

## Left out

- Making several levels at once (`A/B`).
- Removing the folder again on Cancel or Undo.
- **New folder** in another library anywhere else than in the Move dialog.

## Open questions

None beyond the table of decisions.

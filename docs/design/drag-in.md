# Drag files into the app

Status: approved by the owner on 2026-12-30 and built on `feature/drag-in`. The trial passed on macOS; the one on Windows is open, so the feature is off there (owner's decision, 2026-12-30). See "To try first". It extends [new-folder-and-drag.md](new-folder-and-drag.md), which left this out. For dragging files out of the app see [drag-out.md](drag-out.md).

## Problem

A new model lands in the Downloads folder. To get it into the library, the user opens Finder or File Explorer, finds the right folder of the library there, copies the file, goes back to the app and looks for it to tag it. Dropping the file on the app does nothing today.

## Requirements

1. The user can drop one or more files and folders from Finder or File Explorer on a folder in the app, and they are added there.
2. Nothing in the library is ever replaced, and the dropped originals stay as they are.
3. The added items can be tagged right away.
4. A failure or a crash leaves no half-copied file under a real name.
5. The page never gets or sends a path.
6. It works on macOS and Windows. For now it is off on Windows: a drag over the window shows nothing and a drop does nothing, as before.

## What the user sees

1. While files are dragged over the window, the folder under the pointer is highlighted, and a label says "Add 3 items to Dragons". Targets are the same as when dragging inside the app: folder rows and cards, the folder path and the Up button. Anywhere else in the list means the folder that is open.
2. The drop opens a small dialog, **Add to library**. It names the folder and lists the items. **Nothing is copied before the user confirms**, as with a drop inside the app. One Enter is enough.
3. If a name is already taken, the list shows the new name beforehand, for example "dragon 2.stl".
4. During a long copy the dialog shows how much is done and offers **Stop**. After a stop nothing has been added.
5. Afterwards the new items are selected and scrolled into view, so **Edit tags…** works on all of them at once. The line below the list says "Added 3 items to Dragons" and offers **Undo**, which puts the added copies in the Trash or Recycle Bin.

If the app can't take the files, for example because a dialog is open or a copy is running, the label says why and the drop does nothing.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| Copy or move the dropped files? | Always copy | Nothing is lost if something goes wrong, and it matches dragging out. The price: the file also stays in Downloads |
| Ask before copying? | Yes, one short dialog | A slip of the hand in a long list is easy, and the dialog has room for new names, progress and errors |
| The name is taken | Add the item under a free name with a number, shown beforehand | Never replacing is a rule of the app. Refusing would send the user back to Finder to rename the file |
| Files that already are in a library of this app | Refuse, and point to **Move to…** | A copy would have no tags, and the user most likely wants to move the file |
| A folder with a tag file inside | Its tags come along | The tag file travels in the folder, as when copying it in Finder. If one of its IDs is already used in the library, the folder is refused, because two items with one ID block each other's tags |
| Files that are only in the cloud | Refuse, and ask the user to download them first | As in the move to another library: the download could be long and can't be shown or stopped |
| Tags in the dialog | Not in the first version | The new items are selected afterwards, so tagging them is one step away |
| An **Add files…** button for the keyboard | Not in the first version; built afterwards, see [add-files.md](add-files.md) | It would open the system's file picker and then the same dialog, so it is easy to add. Without it, this feature needs a mouse |

## What can't be dropped

- Pictures dragged from a web page, attachments from some mail programs, photos from Photos, and files inside an open ZIP on Windows. These programs offer the contents and not a file on the drive, and the part of Tauri that receives drops doesn't pass them on. The label doesn't appear. The user saves the file first.
- Links, and folders that hold links.
- A single tag file (`.asset-tags.json`), and names the scan doesn't show or Windows doesn't allow. The dialog names them, and the other items can still be added.
- A folder that contains the library.

## Approaches

1. **HTML drag and drop in the page.** On Windows the page doesn't get these events while Tauri's file drop handling is on. Turning that off would let a dropped file replace the page. Rejected.
2. **Tauri's drop events in the page.** They are ready to use, but they give the page full paths, and the page would have to send them back. Rejected, because the native part could no longer tell a dropped path from any other.
3. **Tauri's drop events in Rust.** The native part keeps the paths and tells the page only what it needs to show. **Selected.** It needs no new dependency and no change to the configuration.

## How it works

### Native: receiving the drop

- `lib.rs` handles the window's drag and drop event. The paths go into one place in memory under a random ID. It is forgotten once something was added or when the dialog closes, and at most four sets wait at once.
- The page asks for these events once, through a channel, as it does for changes in the library. It gets the phase, the position and the number of items while dragging, and after a drop the ID.
- `preview_drop(library_id, folder_id, drop_id, run_id)` looks at the items: name, kind, number of files, size, the name each will get, and the reason if one can't be added. It only reads, can be stopped, and runs off the main thread, because a folder can be large or on a slow drive.

### Native: adding

`add_dropped(library_id, folder_id, drop_id, run_id)` in `src-tauri/src/drop_add.rs` uses what the move to another library already has (`library_move_copy.rs`):

1. All checks run again. There must be enough free space.
2. The items are copied into a hidden working folder inside the target folder, noted in the app's data, and compared with the originals byte by byte. Dates and extended attributes are kept. No lock is held.
3. With the lock for tag files held, the target folder is read again, names that were taken meanwhile get another number, and each copy is renamed to its place with the call that never replaces anything. A name whose tags still wait on a Missing entry counts as taken; otherwise the new file would silently get those tags.
4. The working folder is deleted. After a crash the next start deletes it.

An item that can't be added is skipped and listed, and the others go on. If the user stops or the copying fails, nothing is added, not even the items that were already copied, and the message says so. In step 3 an item that fails stays out, and the result lists what was added.

No tag file is written, so there is nothing to roll back. The command calls `note_mutation`, so a refresh that began earlier can't bring back the old list.

### Page

- `DragToFolder.tsx` already finds the folder under a position, highlights it and scrolls near the edges. This part is shared, so both kinds of drag behave the same.
- `AddDroppedDialog.tsx`, new, shows the preview, the progress and the result. While it is open, refresh, cleanup and updates wait.
- `useLibrary.addDropped` runs the command as an operation, reads the list again, and hands the new row IDs to the app, which clears filters that would hide them and selects them.
- Undo is the usual Delete of exactly these items. It is offered until the next change, like every other undo. It refuses when an added item, or anything inside an added folder, was changed, added or removed since, because it would delete that too.

No change to the content security policy, the frontend's permissions, the settings or the format of tag files, and no usage event.

## To try first

What follows was read in the source of the versions in use (Tauri 2.12.1, wry 0.57.0), not tried. A small trial on both systems comes before the rest:

1. The position fits the element under the pointer. The two systems count it differently (points on macOS, pixels on Windows), so it is tested on a screen with scaling.
2. The original stays where it is after a drop from File Explorer. Tauri doesn't tell the source which action was taken, and File Explorer could take that for a move. If it does, the feature can't be released on Windows before that is solved.
3. The drop reaches the app while its window is in the background.
4. Together with dragging out: files dragged out of the app and dropped back on it are still ignored.

If one fails, the design is changed and shown to the owner again.

**Result on macOS (2026-12-30, one Mac, real pointer, throwaway files dragged from Finder):** 1 and 3 hold, after one fix. At first a drop landed one row too low: on this macOS version the web view reaches under the title bar, and Tauri counts from its top, while the page starts below the title bar. The native part now sends the height of the web view along, and the page subtracts the difference. After that a folder row, a card, the folder path, an empty place, a file row and the sidebar all gave the right answer, with one item and with several, files and a folder. Escape took the label away. Drops also arrived while Finder was the active program. The dragged originals and the library were unchanged. Nothing is copied in the trial, so this says nothing about copying yet. Still open: 4, a second screen with another scaling, and all of Windows, above all 2.

## Tests

- Rust: every row of the tables above, a drop ID that is unknown or used twice, a stop and an error at each step, a name taken between preview and adding, names that differ only in case or Unicode form, and a folder whose tag file has a used ID. Renaming and copying are parameters, so tests can make them fail.
- Page: highlight and label, the open folder as target, the blocked states, new names, progress, stopping, partial results, selection afterwards, and Undo.
- In the real app: a file, several files and a folder from Finder and File Explorer, onto a row, a card, the folder path and an empty place, a taken name, and a target on another drive. The originals and the library's tag files are compared before and after.

A real drop needs the real mouse pointer. The owner does these drags by hand, or lets the test move the pointer for a few minutes.

## Risks

- Windows is the unknown again. This feature, like dragging out, is not finished before it has been tried on a Windows PC, so `SYSTEM_DRAGS` in `drag_out.rs` switches both off there.
- Both change `DragToFolder.tsx`. It is easier to build this one after dragging out is merged. If it is built first, the second one needs some work to fit.

## Left out

- Moving the originals, or putting them in the Trash afterwards.
- Keeping a video and its subtitles together when a name is taken. Each file gets its own number, so they can end up with different ones. The dialog shows the names beforehand.
- Bringing the added copies back after Undo.
- Dropping on another library, on a tag in the sidebar or on the details panel.
- Unpacking ZIP files.
- Pasting files with Cmd/Ctrl+V.
- Finding out whether the library already has the same file. **Find copies…** does that afterwards.

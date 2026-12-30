# Add files with a button

Status: waiting for the owner's approval (2026-12-30). It builds on [drag-in.md](drag-in.md), which left this out, and needs that change merged first.

## Problem

Files get into the library from inside the app only by dragging them in. That needs a mouse and a second window beside the app, and it is off on Windows until it has been tried there. On Windows the user still has to copy files in File Explorer and find them again in the app.

## Requirements

1. The user can choose one or more files, or one or more folders, and add them to the open folder.
2. It works with the keyboard alone, on macOS and Windows.
3. Everything after choosing is the same as after a drop: the dialog with new names and problems, progress, **Stop**, selection of the new items, and **Undo**.
4. Nothing is replaced, and the originals are only read.
5. The page never gets or sends a path.

## What the user sees

1. **Add…** stands beside **New folder** above the list. It opens a small menu with **Files…** and **Folders…**.
2. The system's own window for choosing files opens. Several can be chosen. Cancel changes nothing, and the focus goes back to the button.
3. The dialog **Add to library** opens as after a drop. It names the target folder, and nothing is copied before the user confirms.

The target is always the open folder, also while a search shows items from its subfolders. The button is off while another action runs, and on the saved list that is shown before the first scan has ended.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| One button for files and folders? | One button with a menu of two | On Windows the system's window shows either files or folders, never both. macOS could show both, but only with a system call of our own, and the two systems would differ |
| On for Windows at once? | Yes | Dragging in is off there because File Explorer might take a drop for a move and remove the original. Here no other program takes part and the originals are only read. The copying is covered by the automated tests, which also run on Windows. The app itself stays untried there, and the release notes should say so |
| Choose the target folder in the dialog? | Not in the first version | The open folder is what the user sees. **New folder** and **Move to…** cover the rest |
| Also in the row menu of a folder? | Not in the first version | Opening the folder first is one double-click |
| A keyboard shortcut? | Not in the first version | The button and its menu can be reached with Tab and the arrow keys |

## Approaches

1. **The page opens the system's window.** The dialog plugin can do that, but the page would get paths and need a new permission. Rejected.
2. **A command that chooses and adds in one step.** Short, but the user would not see new names and problems first, and the dialog of the drop could not be reused. Rejected.
3. **A command that only chooses.** It keeps the paths in memory and gives the page a random ID, exactly like a drop. **Selected.** `preview_drop` and `add_dropped` then work without a change to how they check and copy.

## How it works

### Native

- `choose_files(library_id, kind)`, new, in `drop_add.rs`; `kind` is `files` or `folders`. It checks that the library is approved, opens the system's window with the calls the plugin already offers (`blocking_pick_files`, `blocking_pick_folders`) away from the main thread, stores the paths under a new ID, and returns the ID, or nothing after Cancel. The window is a parameter of the inner function, so tests open none.
- It doesn't check `SYSTEM_DRAGS`, which stays the switch for dragging only.
- **Waiting items must survive a drag.** Today only the latest drop is kept, and another drag that merely enters the window clears it. If the dialog is open at that moment, **Add** then answers that the files are no longer waiting. Nothing is lost, but the user has to start again. This was read in the code, not tried. With the button it gets more likely, so each set of items is kept under its own ID until the page is done with it: after adding, on closing the dialog, or when a drop is refused. A page that reloads clears all of them, and at most four are kept.
- The message "Drop them again" becomes "Choose them again", which fits both ways.

### Page

- `AddMenu.tsx`, new: the button and its menu, with arrow keys, Escape and focus as in the other menus.
- `useLibrary.chooseFiles` runs as an operation, so nothing else starts while the system's window is open, and background refresh waits, as when a backup is imported. If the library changed meanwhile, the ID is given back and nothing opens.
- App then sets the same state as after a drop, so the dialog, selection and Undo need no change. The dialog's texts that mention dropping become neutral.
- In a narrow window the button shows only its icon, with its name for screen readers.

No change to the content security policy, the frontend's permissions, the settings or the format of tag files, and no usage event.

## Tests

- Rust: files and folders, Cancel, a library that is no longer approved, an ID that is given back, two sets waiting at once, a drag that enters or drops while a set waits, and the limit of four.
- Page: the menu with mouse and keyboard, the open folder as target also during a search, Cancel with the focus back on the button, the blocked states, a library switch while choosing, and the dialog afterwards.
- In the real app on the Mac: several files, a folder with tags, a taken name, Cancel, Undo, and a drag across the window while the dialog is open. The first three can be done with the keyboard; only the last needs the mouse pointer.
- On Windows: the same, once a PC is at hand.

## Risks

- The app's part on Windows has not been seen in use. The worst case is that the system's window does not open or adding fails with a message; the originals are never written to.
- The row of buttons above the list gets fuller. The layout is checked at the smallest window size.

## Left out

- Moving the originals, pasting with Cmd/Ctrl+V, unpacking ZIP files, and tags in the dialog, as for dragging in.
- Showing files and folders in one window on macOS.

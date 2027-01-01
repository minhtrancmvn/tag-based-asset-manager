# Everyday use: keys, folders and the preview window

Status: built on `feature/quality-of-life` on 2027-01-01. The owner left the choice of topics to the developer; the owner has not reviewed this design yet.

## Problem

The app can do a lot with files, but moving around in it takes more steps than in Finder or File Explorer:

- To look through ten models, the preview window has to be closed and opened ten times.
- There is no Back, and going up from a folder starts again at the top of the list.
- The keyboard moves the focus but can't select several rows, delete, open, or jump to a name.
- F5 and Ctrl+R on Windows load the page again, which loses typed tags and notes.
- Every start shows the library folder in a window of 1440 by 900, wherever the user was before.
- Nothing says how large a folder or a selection is.

## What changes

| Topic | Behavior |
|---|---|
| Preview window | The left and right arrow keys, or two buttons, go to the previous and next file of the list that can be shown. The heading says "3 of 12". The selection follows, and closing puts the focus on the file shown last |
| Back and Forward | Buttons beside Up, Cmd+[ and Cmd+] on a Mac, Alt+Left and Alt+Right elsewhere, and the side buttons of a mouse. Each folder comes back with the filters it had |
| Up | Also Cmd+Up or Alt+Up. The folder that was left is selected and in view |
| List and cards | Shift with the arrows, Page, Home and End selects several. Page Up and Page Down move by a screen. Typing letters jumps to a name, with or without accents. Cmd/Ctrl+A selects all, Escape clears the selection, Cmd/Ctrl+O or Cmd/Ctrl+Down opens, Delete or Cmd+Backspace opens the Delete dialog |
| Rescan | F5 and Cmd/Ctrl+R |
| Overview | The button with a keyboard in the top bar, or `?`, lists every shortcut |
| Sizes | The bar for a selection and the details of a folder show the size of the files in them, subfolders included |
| Next start | Each library opens in the folder it was left in, and the window has the size and place it had |

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Do plain arrow keys select? | No, they only move the focus, as before | The details panel would read every model and PDF on the way |
| Which arrows step in the preview window? | Left and right only | Up and down scroll long texts |
| A video player or 3D view that has the focus | It keeps the arrow keys | They seek and move the view. Right after opening, the window itself has the focus |
| Shift+Delete | Does nothing | On Windows it means deleting for good, which the app never does |
| Files in the size of a folder | Those the scan lists, Missing ones not counted | No extra reading. Hidden helper files are not included |
| A remembered folder that is gone | The nearest folder above it opens | Same rule as when the open folder disappears |
| A remembered place on a screen that is no longer connected | The window opens at the default place | It could not be reached otherwise |
| Full screen | Not remembered | The size before it is |

## How it works

**Keys.** `handleListShortcut` in `src/App.tsx` holds the keys that don't depend on a row's own position. It runs only without an open dialog, menu or text field. Rows (`handleRowKeyDown`) and cards (`CardGrid`) handle arrows, Page, Home and End, and leave arrows with Cmd, Ctrl or Alt to it. `src/listKeys.ts` holds ranges and the jump to a name.

**Folders.** `src/folderHistory.ts` is the list behind Back and Forward: only in memory, at most 100 steps, emptied when the library changes, and changed along with renamed and moved folders.

**Preview window.** It stays mounted while it goes from file to file; only its content is replaced. When another file than the first is shown at the end, App brings that row into view with `setRevealId`.

**Last folder.** `src/lastFolders.ts` and `src-tauri/src/last_folders.rs` keep `folders.json` in the app's data folder: library ID to the folder's path inside the library. Native never opens these paths. Removed libraries are dropped.

**Window.** `src-tauri/src/window_place.rs` keeps `window.json` there. The window is created hidden (`visible` in `tauri.conf.json`) and shown once it has its place, so it doesn't jump. It is written when the app ends.

No metadata, sidecar or library file is touched, the page gets no new rights, and no usage event is added.

## Not included

Tabs, a second window, favorite folders, remembering the scroll position or the selection, and changing the shortcuts.

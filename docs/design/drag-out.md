# Drag files out of the app

Status: approved by the owner on 2026-12-30. Built on `feature/drag-out`. The trial passed on macOS; the Windows part is written and compiles, but it is switched off until its trial (owner's decision, 2026-12-30). It extends [new-folder-and-drag.md](new-folder-and-drag.md), which left this out.

## Problem

A model in the list can't be dropped into a slicer, a Finder or File Explorer window, or an email. The user has to use Open with, or reveal the file and drag it from there. For several files from different folders, that means one trip per folder.

## Requirements

1. The user can drag one or more files and folders from the list or the cards into another program.
2. The library stays as it is: no file moves, and no tag file is written.
3. Dragging onto a folder inside the app works as before.
4. The page still never sends a path.
5. It works on macOS and Windows. For now it is off on Windows, where a drag stays inside the window as before.

## What the user sees

1. The drag starts as today, on a row or a card. If the row is part of the selection, the whole selection goes.
2. Inside the window everything is as today, and a drop on a folder opens the Move dialog. The label beside the pointer now says "Drop on a folder, or outside to copy".
3. When the pointer leaves the window, the system takes over the drag. The label is replaced by the system's own picture of the files, and other programs react as if the files came from Finder or File Explorer.
4. Dropped in a folder window or on the desktop, the files are **copied**. Dropped on a slicer or another program, the program does what it always does with a dropped file, usually open it. An email gets an attachment.
5. Escape cancels. So does dropping the files back on the app's own window: once the drag has left the window, the app no longer takes it.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| Copy or move when dropped in a folder window? | Always copy | A move would leave the tags behind on a Missing entry, and a slip of the hand would take a file out of the library. Move to… is there for moving |
| When does the drag become a system drag? | When the pointer leaves the window | No key to learn, and dragging onto folders keeps working. The price is in the next two rows |
| The pointer leaves by accident and comes back | The drag can't end on a folder in the app any more; the user starts again | Taking the drag back needs a second way of finding the folder under the pointer, on each system. It can be added if it turns out to annoy |
| The app fills the whole screen (macOS full screen) | Not possible there | The pointer can't leave the window. A maximized window works where the Dock or taskbar can be reached |
| Folders? | Yes | Finder and File Explorer copy them with everything inside |
| Items that can't be moved, for example with a half-typed tag | Can be dragged out | Copying changes nothing. The label still says why they can't be moved, and that they can be copied |
| Missing entries | Refused, also when only one of the selection is missing | There is no file. Leaving it out silently would look as if everything had been copied |

## What happens to the tags

- A copied file has no tags, because they are in the tag file of its folder. This is the same as copying it in Finder.
- A copied folder takes the tag files inside it along. If it is dropped somewhere in the same library, both folders then hold entries with the same IDs, which the scan reports, as it does today after a copy in Finder.
- A program that opens the dropped file works on the original. Saving there changes the file in the library, as with Open.

## Approaches

1. **The `drag` crate or `tauri-plugin-drag`.** Ready for both systems and maintained. The plugin lets the page send paths and needs a new capability, so it is out. The crate (2.2.0, Apache-2.0 or MIT) could be used from Rust, but it brings a second, much older version of the `windows` crate, needs a picture made for every drag, and on macOS starts the drag without checking that the button is still down.
2. **HTML drag and drop.** The web view can't put real files on the drag, and on Windows the page doesn't get these events while Tauri's file drop handling is on, which must stay on. Rejected.
3. **Own calls to the system.** macOS and Windows each have one call for this, and the app already depends on the crates that contain them; only more of their features are switched on. **Selected.**

## How it works

### Page

- `DragToFolder.tsx` already follows the pointer. The page keeps getting pointer events outside the window while the button is down. When the position is outside, it calls `drag_out(library_id, asset_ids)` once with the targets and removes its own label and highlight.
- `beginDrag` in `App.tsx` also says whether the items can leave the window. Only a missing entry prevents it, and then leaving the window does what it does today.
- The hook runs the command as an operation, like Open. Until it returns, nothing else can change the items, and refresh and cleanup wait. After it, changes made by the drop, for example a copy into the same library, are found by the usual background refresh.
- A successful drop shows nothing. An error is shown like one from Open.

### Native

- `drag_out(library_id, asset_ids)` in a new file `src-tauri/src/drag_out.rs`. It takes row IDs only.
- Every row is resolved with the checks of Open: approved library, row of the last scan, inside the library, not a link, same kind as scanned. If one fails, nothing is dragged and the item is named. The checks run off the main thread, and the backend lock is released before the drag starts.
- The drag itself starts on the main thread. If the button is up by then, for example because a network drive answered slowly, nothing happens.
- **macOS:** `beginDraggingSessionWithItems` on the window's view, one file address per item, with the file's icon. macOS adds the number of items. The source allows only `Copy`, inside and outside the app. The command returns when the system says the drag has ended. The web view is then told that the button is up, because the system keeps that event to itself.
- **Windows:** a shell data object for the files and `SHDoDragDrop`, which brings the picture, the cursor and the handling of Escape. Only `DROPEFFECT_COPY` is allowed. Paths are given without the `\\?\` prefix. The call returns when the drag has ended.
- The result says only whether something was dropped. The system doesn't say where, and the app doesn't need it.

No change to the CSP, capabilities, settings or tag files, and no new usage event. It writes nothing, so it needs no sidecar lock and no `note_mutation`.

### To try first

These decide whether the design holds, so they are built as a small trial before the rest:

1. macOS: the page gets pointer positions outside the window, and a drag started from there is accepted by Finder.
2. Windows: the same with WebView2, which runs in a process of its own. `SHDoDragDrop` has to see that the button is down. It also keeps the main thread busy until the drop, so the app must stay responsive meanwhile. If it does not, the drag needs a thread of its own.
3. Both: after the drop the page knows that the button is up, and the next click works.

If one fails, the design is changed and shown to the owner again.

**Result on macOS (2026-12-30, one Mac, real pointer, throwaway library):** 1 and 3 hold. One file dropped on a folder in Finder was copied byte for byte, and two STL files dropped together on Blender were offered for import. Escape and a drop back on the app did nothing, a drag onto a folder in the app still opened the Move dialog, and the library's files and tag files stayed as they were. At first the web view believed after a drop that the button was still down: the next press marked text and started no drag. The app now tells it that the button is up when the system's drag ends, and the next drag works after a drop, after Escape and after a drop back on the app. Not tried: a slicer (Bambu Studio was not set up on that Mac), an email, and dragging a card.

## Tests

- Rust: row IDs to paths, with missing, linked, changed and unknown rows and a library that is no longer approved; nothing is dragged when one of several fails; the prefix is dropped on Windows (already tested with Open with, whose data object is used). The system call is passed in, so tests start no real drag.
- Page: leaving the window calls the command once with the selection; a drag that stays inside never does; a missing entry; the label texts; other actions wait until the drag has ended, and work again after success, cancel and error; a drag onto a folder still opens the Move dialog.
- In the real app: one file and several from different folders into a Finder window, a folder, a slicer, an email, Escape, dropping back on the app, and a card. On Windows the same with File Explorer. The library's tag files are compared before and after.

A real drop needs the real mouse pointer. On the Mac the owner does these drags by hand, about ten, or lets the test move the pointer for a few minutes.

## Risks

- Windows is the bigger unknown, and its app test is open for the last features as well. The Windows part can't be called finished before it has been tried on a Windows PC, so it is off: `SYSTEM_DRAGS` in `drag_out.rs` refuses the command, and `systemDrags` in `src/systemDrag.ts` keeps the page from offering it. For the trial, turn on both.
- Some programs accept only a drag that allows a move or a link. They would refuse the files. None is known yet; the slicers at hand are part of the test.
- Files that are only in the cloud are downloaded by the program that receives them, as with Open.

## Left out

- Moving files out of the library by dragging.
- Taking the drag back into the app, and dragging out of macOS full screen.
- Dragging files from other programs into the app.
- Copy and paste of files with the clipboard. It would be the way to do this with the keyboard.
- Dragging from the details panel, the preview window or other dialogs.

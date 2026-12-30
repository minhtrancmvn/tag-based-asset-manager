# Copy files with Cmd/Ctrl+C

Status: approved by the owner on 2026-12-31. Built on `feature/copy-files`. It extends [drag-out.md](drag-out.md), which left the clipboard out.

## Problem

Files get out of the library only by dragging, by **Open with**, or by revealing them and copying them there. Dragging needs a mouse and a visible target window, doesn't work in macOS full screen, and is off on Windows. For several files from different folders, revealing means one trip per folder.

## Requirements

1. The user can copy one or more files and folders in the list or the cards and paste them in Finder, File Explorer or another program that takes files.
2. It works with the keyboard alone, on macOS and Windows.
3. The library stays as it is: no file moves, and no tag file is written.
4. Copying marked text and text in a field works as before.
5. The page never sends a path.

## What the user sees

1. Select items and press Cmd+C (Ctrl+C on Windows), or choose **Copy** in the row menu. For several items the entry says **Copy 3 items**.
2. The line below the list says "Copied 3 items. Paste them in Finder." (File Explorer on Windows). An offer to undo the latest change stays beside it, because copying changes nothing.
3. Paste in a folder window makes copies there. Other programs do what they always do with pasted files; an email usually gets attachments.

### What Cmd/Ctrl+C copies

The first rule that fits applies:

| Situation | Result |
|---|---|
| The focus is in a text field, or text is marked outside the list | The text, as before. Text marked only inside the list doesn't count, because Shift-click on rows marks it too |
| A dialog, the preview window or a menu is open | As before; no files |
| Items are selected | All selected items |
| Nothing is selected, but a row or card has the focus | That item |
| Otherwise | Nothing, and the clipboard stays as it is |

The row menu follows its usual rule: the whole selection if the clicked row is part of it, otherwise that row.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| On for Windows at once? | Yes | Dragging is off there because it depends on the pressed mouse button and the thread of the window. The clipboard needs neither. File Explorer moves pasted files only when they were cut, and the app never marks them as cut |
| Cut with Cmd/Ctrl+X? | No | The file would leave the library without its tags. **Move to…** is there for moving |
| Pasting files into the app with Cmd/Ctrl+V? | Not in the first version | It fits well, because the **Add to library** dialog already exists, but it reads the clipboard instead of writing it and has rules of its own. It would be the next step |
| One selected item is missing | Nothing is copied, and the item is named | Leaving it out silently would look as if everything had been copied. Dragging out does the same |
| Do subtitles go along with their video? | No | Copy takes exactly what is selected, as dragging out does |

## What happens to the tags

The same as with dragging out. A copied file has no tags, because they are in the tag file of its folder. A copied folder takes the tag files inside it along. Pasted into the same library, such a folder leads to entries with the same IDs twice, which the scan reports.

## Approaches

1. **The clipboard plugin that the app already has.** It writes text, HTML and pictures, but no files. Rejected.
2. **The page's own clipboard functions.** A web page can't put files from the disk there. Rejected.
3. **A clipboard crate with file support.** One more dependency for one call on each system. Rejected.
4. **Own calls to the system.** The app already depends on the crates that contain them and already builds the needed objects for dragging out. **Selected.** No new dependency.

## How it works

### Page

- `handleShortcut` in `App.tsx` gets Cmd/Ctrl+C with the rules above. It prevents the web view's own copy only when files are copied. Holding the keys down copies once.
- `useLibrary.copyFiles` runs `copy_files` as an operation, like Open. While another action runs, and on the saved list shown before the first scan has ended, nothing is copied and the row menu's entry is off.
- The message goes away with its close button, when another folder or library opens, or with the next change that can be undone. It says what was copied, not what is on the clipboard now, because another program may replace that at any time.
- An error is shown like one from Open.

### Native

- `copy_files(library_id, asset_ids)`, new, in `src-tauri/src/copy_files.rs`. It takes row IDs only.
- The rows are resolved by the checks of dragging out: approved library, row of the last scan, inside the library, not a link, same kind as scanned. They are shared with it as `outgoing_paths`, which now also names the item that failed. The checks run off the main thread, and the backend lock is released before the clipboard is used. The clipboard is touched only after every item passed, so a refused copy leaves the earlier content alone.
- **macOS:** `NSPasteboard`, cleared and filled with one file address per item.
- **Windows:** the shell data object that **Open with** uses, put on the clipboard with `OleSetClipboard` on the main thread, then `OleFlushClipboard`, so the files can still be pasted after the app has closed. Another program can hold the clipboard for a moment, so a refusal is tried again a few times within half a second. Paths are given without the `\\?\` prefix.
- It writes nothing to the library or the settings, so it needs no sidecar lock and no `note_mutation`.

No change to the content security policy, the frontend's permissions, the settings or the format of tag files, and no usage event.

### To try first

On macOS the app's menu bar has **Edit > Copy** with the same keys, and the menu could take them before the page sees them. A small trial shows whether the page gets the key press. If not, the page handles the web view's `copy` event instead, which also makes **Edit > Copy** itself work for files. Without marked text, the web view may switch that menu entry off; the trial covers that too. The rules above stay the same either way.

**Result (2026-12-31, one Mac):** the page gets the key press, so nothing more was needed. **Edit > Copy** itself was not tried and only covers text.

## Tests

- Rust: the checks with missing, linked, changed and unknown rows and a library that is no longer approved; the clipboard isn't touched when one of several fails. On macOS a test writes to a clipboard of its own, never the user's, and reads the files back. On Windows a test puts files on the real clipboard and reads them back; it runs only in the Windows checks on GitHub.
- Page: each row of the table above, in the list and the cards; the row menu's texts; a held key; other actions running; the message beside an undo offer; the error.
- In the real app on the Mac: one file, several from different folders and a folder, pasted into Finder; two files with the same name from different folders; a paste after the app has closed; text in the search box, in notes and in a PDF. The keyboard is enough, but the test replaces what is on the owner's clipboard, so it needs the owner's word first.
- On Windows: the same with File Explorer, once a PC is at hand.

## Risks

- The app's part on Windows has not been seen in use. The worst case is a message, or nothing to paste; no file can be lost.
- A file that is moved, renamed or deleted after copying can't be pasted any more. Finder and File Explorer behave the same way.
- Files that are only in the cloud are downloaded when they are pasted, as with Open.
- Clipboard managers may keep the file addresses, as they do for files copied in Finder.

## Left out

- Cut, and pasting into the app.
- Copying from the preview window, the details panel or other dialogs.
- Putting the picture itself on the clipboard for an image file.

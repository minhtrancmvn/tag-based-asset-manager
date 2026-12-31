# Paste files with Cmd/Ctrl+V

Status: approved by the owner on 2026-12-31. Built on `feature/paste-files`, after the trial below. It builds on [add-files.md](add-files.md) and [drag-in.md](drag-in.md), and is the counterpart of [copy-files.md](copy-files.md), which left this out.

## Problem

Files copied in Finder or File Explorer can't be pasted into the app. Pressing Cmd+V there does nothing. The user has to find the same files a second time through **Add…**, or drag them, which is off on Windows. Since the app can now copy files out with Cmd/Ctrl+C, people will expect the other direction to work too.

## Requirements

1. Files and folders copied in Finder, File Explorer or another program can be pasted into the open folder.
2. It works with the keyboard alone, and there is a visible way to do it, on macOS and Windows.
3. Everything after the key press is the same as after **Add…**: the dialog with new names and problems, progress, **Stop**, selection of the new items, and **Undo**.
4. Nothing is replaced, and the originals are only read, even if they were cut.
5. Pasting text into a field works as before.
6. The app looks at the clipboard only when the user asks to paste, and only for files.
7. The page never gets or sends a path.

## What the user sees

1. Copy files in Finder or File Explorer, go to the app, and press Cmd+V (Ctrl+V on Windows). Or choose **Paste** in the **Add…** menu, below **Files…** and **Folders…**.
2. The dialog **Add to library** opens and names the open folder. Nothing is copied before the user confirms; one Enter is enough.
3. If there are no files on the clipboard, the line below the list says "No files to paste. Copy some in Finder first." (File Explorer on Windows).

### What Cmd/Ctrl+V does

The first rule that fits applies:

| Situation | Result |
|---|---|
| The focus is in a text field | The text is pasted, as before |
| A dialog, the preview window or a menu is open | As before; no files |
| Another action runs, or the saved list is shown before the first scan has ended | Nothing |
| Otherwise | The files on the clipboard go to the open folder, through the dialog |

The target is always the open folder, also when a folder in the list is selected or a search shows items from subfolders. The dialog names it, so a wrong guess is seen before anything is copied.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| Ask before copying? | Yes, the same dialog | It shows new names and problems, and an accidental Cmd+V changes nothing |
| Paste into a selected folder instead of the open one? | No | Finder and File Explorer paste into the open folder too, and **Add…** does the same |
| Files that were cut in File Explorer | They are copied, and the originals stay | The app never moves files from outside. File Explorer removes cut files only when the program that pastes them reports a move, and the app reports nothing |
| Files copied inside the app and pasted in the same or another library of the app | Refused in the dialog, with the existing hint to use **Move to…** | A copy would lose its tags. Making a real duplicate, with its tags under new IDs, is a feature of its own |
| Pictures and text on the clipboard, such as a screenshot | Not in the first version | There is no file to copy. The app would have to make up a name and a format |
| On for Windows at once? | Yes | As with **Add…**, no other program takes part while the app copies, and the originals are only read. The app itself stays untried there, and the release notes should say so |

## Approaches

1. **The page's own paste event.** It offers the contents of pasted files but not where they are, so large files would go through the page's memory, and folders would be missing or incomplete. Rejected.
2. **The clipboard plugin that the app already has.** It reads text, HTML and pictures, but no files. Rejected.
3. **A command that reads the file addresses in Rust** and keeps them under a random ID, exactly like files chosen with **Add…**. **Selected.** `preview_drop` and `add_dropped` work without a change to how they check and copy.

## How it works

### Native

- `paste_files(library_id)`, new, in `src-tauri/src/paste_files.rs`. It checks that the library is approved, reads the clipboard on the main thread, stores the paths in `DropState`, and returns the ID, or nothing if there are no files. The inner function is the one of `choose_files`, which already takes the source of the paths as a parameter; tests pass their own.
- **macOS:** `NSPasteboard` is asked for file addresses only, never for text or pictures. Finder may give addresses by file number instead of by name; they are turned into ordinary paths.
  If some of the items have no address, for example attachments of a mail program, or macOS keeps the addresses back, the call fails with a message, because leaving them out silently would look as if everything had come along.
- **Windows:** the list of paths on the clipboard (`CF_HDROP`), which File Explorer and other programs write. Files inside an open ZIP and attachments in some mail programs have no path and don't count as files. A clipboard held by another program is tried again within half a second, as when copying. The first plan was to use the shell's item list, but one file deleted since copying would then have failed the whole paste; now the dialog lists it.
- An error while reading is different from "no files" and is shown like one from Open.
- It writes nothing, so it needs no sidecar lock and no `note_mutation`. The copying that follows has its own rules already.

### Page

- `handleShortcut` in `App.tsx` gets Cmd/Ctrl+V with the rules above. Cmd+Option+V, which means "move" in Finder, does nothing. Holding the keys down pastes once.
- `AddMenu.tsx` gets a third entry, **Paste**, with the keys beside it. It is always on, because knowing whether there are files would mean reading the clipboard before the user asked.
- `useLibrary.pasteFiles` runs as an operation, like `chooseFiles`. If the library changed meanwhile, the ID is given back and nothing opens.
- App then sets the same state as after **Add…**. After Cancel the focus returns to where it was: the row, card or the **Add…** button.
- The "No files to paste" message takes the place of the "Copied 3 items" message, has the same close button, and leaves an undo offer beside it alone.

No change to the content security policy, the frontend's permissions, the settings or the format of tag files, no new dependency, and no usage event.

## To try first

Two things on macOS can't be settled by reading and are tried before the rest is built:

1. **Does macOS ask before the app reads the clipboard?** Since macOS 15.4 the system can ask the user when a program reads the clipboard by itself. Reading that the user started with a paste is always allowed. The app reads a moment after the key press, from its own code, and the system may not see that as a paste. If a question appears, the app reads the clipboard during the web view's own paste command instead. If that doesn't help either, the question stays, appears at the first use, and is explained in the README. A refusal must then lead to a clear message and not to "No files to paste".
2. **Does macOS ask for access to Downloads, Desktop or Documents?** Dropped and chosen files come with permission to read them; pasted ones may not. A question once per folder is acceptable. After a refusal the dialog lists the item with the system's reason, as it does for any item that can't be read.

The trial also confirms that the page gets the key press, as it does for Cmd+C.

**Result (2026-12-31, one Mac with macOS 27.2.1):** no question appeared for the clipboard, neither with Cmd+V nor with the menu entry, also with Apple's setting `EnablePasteboardPrivacyDeveloperPreview` switched on for the test app. Whether that setting still does anything in this macOS version was not checked, and the keys were sent by a test program. A file from Downloads was read without a question too. The page gets the key press, so nothing had to change.

## Tests

- Rust: files and folders, no files, a failed read, a library that is no longer approved, an ID that is given back. On macOS a test uses a clipboard of its own, never the user's: file addresses, addresses by file number, text only, and a picture only. On Windows the test for copying also reads the files back with the code for pasting, so that two tests don't fight over the one clipboard; it runs only in the Windows checks on GitHub.
- Page: each row of the table above, in the list and the cards; the menu entry with mouse and keyboard; the open folder as target with another folder selected and during a search; a held key; the message, also beside an undo offer; the error; a library switch meanwhile; the focus after Cancel. The last one found that the dialog never gave the focus back by itself, because it took it before the shared code (`useDialogKeys`) had noted where it was. That is fixed there.
- In the real app on the Mac: one file, several files and a folder with tags from Finder; a taken name; a file copied in the app itself; text on the clipboard; text into the search box and notes; a file from Downloads; Undo. The keyboard is enough, but the test replaces what is on the owner's clipboard, so it needs the owner's word first.
- On Windows: the same with File Explorer, plus cut files, once a PC is at hand.

## Risks

- The app's part on Windows has not been seen in use. The worst case is a message or an empty result; the originals are never written to.
- A file that is moved or deleted between copying and pasting is listed in the dialog as unreadable.
- Files that are only in the cloud are refused in the dialog, as with **Add…**.

## Left out

- Moving instead of copying, pasting pictures or text as new files, and duplicating items inside a library.
- Pasting into a folder from its row menu.

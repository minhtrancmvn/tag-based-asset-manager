# Move items to another library

Status: approved by the owner on 2026-12-30 and built on `feature/move-library`. It extends [rename-move.md](rename-move.md), which left this out.

## Problem

Moving works only inside one library. To take a model from one library to another, the user moves the file in Finder or File Explorer. Its tags and notes stay behind on a Missing row, and automatic cleanup can't help, because it looks inside one library only.

## Requirements

1. The user can move one or more files and folders to a folder of another library in the app.
2. Tags, notes, UUID and unknown fields go along, also those of everything inside a moved folder.
3. It works when the libraries are on different drives.
4. Nothing is ever replaced: no file, no folder and no metadata.
5. A failure or crash at any point loses no file and no tags. The result says what was moved and what was not.
6. Nothing changes in the usual move inside one library.

## What the user sees

The dialog behind **Move to…** gets a **Library** field above the folder list, set to the open library. It is shown only if the app has more than one library.

1. Choosing another library reads its folders. This can take a while in a big library or on a network drive, so the dialog shows progress, and closing it stops the reading. If the library can't be reached, for example because its drive isn't connected, the dialog says so.
2. The user picks a folder as usual. The library folder itself is a choice, too.
3. On the same drive the button says **Move 3 items**, and the move takes a moment.
4. On another drive the dialog says beforehand: "This library is on another drive. The items are copied and checked there, and the originals then go to the Trash." On Windows it says Recycle Bin. During copying it shows how much is done and offers **Stop**.
5. Afterwards the line below the list says "Moved 3 items to Prints / Dragons" and offers **Undo**. The open library stays open.

Subtitles of a video can go along, with the same checkbox as today.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| Libraries on different drives? | Yes, in the first version | Many people keep an archive on an external drive, and that is a main reason to have two libraries |
| What happens to the originals on another drive? | They go to the Trash, after the copies were compared byte by byte | The app never deletes for good, and a mistake can be taken back. The price: the old drive gets its space back only when the Trash is emptied. The dialog says so |
| The old drive has no Trash (some network drives) | Refuse, and take the copies back | Deleting for good would be the only other way |
| The name is taken in the destination | Refuse and name the item, before anything changes | As in every other move |
| Files that are only in the cloud | Refuse and ask the user to download them first | Moving them could start a long download that the app can't show or stop |
| New folder in the other library | Not in this version | The folder can be made after opening that library. Added later, see [new-folder-other-library.md](new-folder-other-library.md) |
| Dragging to another library | Not in this version | Drops only open the dialog anyway |

## Approaches

1. **Let automatic cleanup follow items across libraries.** It would have to compare all libraries with each other, takes a minute or more, and only guesses. Rejected.
2. **Copy to the other library, and leave the originals to the user.** Simple, but it leaves two copies with the same tags and isn't a move. Rejected.
3. **One command for both cases.** It renames on the same drive. On another drive it copies first, and then does the same last steps. **Selected.**

## How it works

### Reading the other library

A scan of the other library runs when it is chosen. It only reads, and it doesn't make that library the open one or save anything. The native part keeps the result in memory until a library is read for the next move. The page gets the folders with their row IDs. The move accepts only those IDs, so the page still never sends a path.

A full scan, rather than only a list of folders, is needed for the UUID check below.

### Checks before anything changes

All checks of a usual move apply: the items are as in the scan, the names are free without regard to case and Unicode form, no Missing entry holds a name, every tag file that will change can be read, and no selection holds both a folder and something inside it. In addition:

- Neither library is inside the other one. Such a move is an ordinary move inside the outer library.
- No UUID that goes along is already used in the other library. That happens when a backup of one library was imported into the other, or a tagged folder was copied by hand. Two items with one UUID would block each other's tags, so the item is refused and named.
- No item is only in the cloud, also inside a moved folder.
- For another drive: there is enough free space, and a moved folder holds no links.

### On another drive: copying

1. The app makes one hidden working folder in the destination folder (the first one, when an undo brings items back to several folders), with a name that scans ignore, and notes its place in the app's own data.
2. It copies the items into it, with their dates and extended attributes, and compares each copy with its original byte by byte. Owner, access rights beyond the usual ones and Finder's lock are not copied, and neither is Finder's `.DS_Store`.
3. If the user stops or anything fails here, the working folder is deleted. Nothing in either library has changed.
4. If the app is closed or crashes here, the next start deletes the noted working folder. It holds only copies. If the drive isn't connected then, the note stays for a later start.

No lock is held while copying.

### The last steps, for both cases

The items are handled in groups, one per old folder. The lock for tag files is held from here on. Right before, every item is compared with the scan again.

1. **Tags first:** the tag file in the destination is written once, with the entries of the group.
2. **Then the items:** each one is renamed to its new place without ever replacing anything. On another drive the renamed one is the copy, and the original then goes to the Trash.
3. **Last, the old tag file** is written once, without the entries.

A move inside one library does step 2 before step 1. There the same UUID would otherwise be in two places of one library, which blocks both. Between two libraries that isn't a problem, and writing the tags first is safer: no other order keeps the tags with the item at every moment.

An entry for a folder in its parent's tag file goes to the new parent's tag file. Tag files inside a moved folder travel in it unchanged.

### When something goes wrong

| What happens | Result |
|---|---|
| Step 1 fails | Nothing was moved. On another drive the copies are deleted |
| An item can't be moved in step 2 | It stays where it was, and its entry is taken out of the new tag file again. Items moved before it keep their new place. The run ends |
| The original can't go to the Trash | The copy is taken back and the item counts as not moved. If the system doesn't say whether the original went to the Trash, both stay, and the result says so |
| Step 3 fails | The items are in their new place with their tags. The old entries show as Missing in the old library, and the result says so |
| The app stops between steps 1 and 2 | The items are still in the old library with their tags. The other library shows Missing rows with the same tags. Trying the move again uses those entries. They can also be removed by hand |
| The app stops during step 2, on another drive | An item can be in both libraries, each with its tags. The user deletes one |
| The app stops between steps 2 and 3 | As when step 3 fails. Automatic cleanup later removes the old entries of files. Those of folders are removed by hand |

If even a taken back entry can't be written, it stays as a Missing row in the other library, and the result says so.

### Undo

Undo makes the same move the other way round, with the same checks, and puts each item back in its old folder. The native part remembers what was moved where, so this also works for items from several folders. On another drive the items are copied back, and the copies in the other library go to the Trash. As with every other undo, it is offered until the next change or until another library is opened.

## What stays behind

- Pinned categories and saved searches belong to a library and don't move.
- A film that was stopped halfway starts from the beginning in the other library.
- Card pictures are drawn again.

## What was checked

On this Mac on 2026-12-30, with small throwaway disk images in APFS and exFAT:

| Question | Result |
|---|---|
| Does the rename the app uses notice another drive? | Yes. It answers "Cross-device link" and changes nothing |
| What does the copy call of the standard library keep? | Contents, modification time and extended attributes on both. The creation date is kept on APFS and not on exFAT |

The finished app passed the same cases on this Mac, see MOVE-LIBRARY-01 in the [manual test plan](../manual-test-plan.md).

The app on Windows is not checked yet; there, two drives are told apart by their volume serial numbers. Neither is moving into or out of OneDrive and iCloud Drive folders, which the system may treat as another drive. Both need a test before the documents may say that they work.

## Components

- `src-tauri/src/library_move.rs`, new: the commands `list_move_folders`, `move_to_library`, `undo_library_move`, and the copying with progress. The checks are shared with `asset_move.rs`. Renaming, the Trash and the writer of tag files are parameters, so tests can make each step fail.
- Local records: the old library forgets the moved entries, as after Remove missing entry, so it doesn't bring them back later. The other library gets fresh records.
- `src/components/MoveAssetsDialog.tsx`: the field, the progress and the text about the other drive. `src/useLibrary.ts`: the operations. `src/libraryMove.ts`: the texts and the new kind of undo.
- `docs/metadata-format.md`, the README, the manual test plan and the backlog.

No change to the format of tag files, the content security policy or the frontend's permissions. No usage events.

## Testing

- Rust tests with two temporary libraries: every check, every row of the table above, a stop after each step followed by a scan of both libraries, folders with entries of their own and in the parent, unknown fields, and Undo. The other drive is simulated by a parameter.
- Page tests for the field, progress, stopping, results and Undo.
- By hand on this Mac: two libraries on one drive, and one on an exFAT disk image. OneDrive and iCloud Drive only with the owner's permission.

## Open questions

None beyond the table of decisions.

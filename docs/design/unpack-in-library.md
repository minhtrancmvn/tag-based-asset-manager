# Unpack a ZIP file that is already in the library

Status: approved and built on 2027-01-01. It builds on [unpack-zip.md](unpack-zip.md), which unpacks ZIP files while they are added.

## Problem

ZIP files that came into the library before, or were added as they are, stay closed: no preview, no card picture, and nothing in them can be found or tagged. Today the user has to open the folder in Finder or File Explorer, unpack there, come back, and give the new folder the tags of the ZIP by hand.

## Requirements

1. One or several ZIP files in the library can be unpacked from the row menu.
2. The user sees beforehand what each becomes, under which name and how large it is.
3. The unpacked item can take over the tags and notes of its ZIP.
4. The ZIP is only read. Nothing is replaced, and a stop or a failure leaves nothing half-unpacked.
5. It can be undone.

## What the user sees

1. Right-click a ZIP, or several selected ones, and choose **Unpack…**. The entry is there only when every selected item is a `.zip` file.
2. A dialog **Unpack ZIP files** names the folder and lists each result: "Dragon · From Dragon.zip · Folder, 12 files, 48 MB". A taken name gets a number, as when adding.
3. A checkbox **Copy tags and notes from the ZIP file** is on. It is there only when one of the ZIPs has tags or notes.
4. A ZIP that can't be unpacked is listed under **Can't be unpacked**, with the reason. The others can still be unpacked.
5. **Unpack** shows the progress, with **Stop**. Afterwards the new items are selected.
6. The line in the list footer says "Unpacked Dragon.zip", with **Undo**, which puts the unpacked item in the Trash or Recycle Bin. The ZIP was never changed.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| Where does the unpacked item go? | Beside its ZIP | It is where Finder and File Explorer put it. **Move to…** is one step away |
| What happens to the ZIP? | It stays | Nothing is lost if something in the result is not as expected. It can be deleted afterwards, with its own Undo. The price is that both take up space until then |
| Does the result get the tags and notes of the ZIP? | Yes, unless the checkbox is off | They describe what is in it. Tags that the unpacked folder brings along stay, and its own notes come first |
| Which item gets them? | Only the one the ZIP becomes, not each file in it | Folder tags are not passed on to files anywhere else in the app |
| ZIPs from several folders at once? | Not in the first version | Rename has the same rule. The entry is then off and says why |
| Automatic unpacking of all ZIPs in the library? | No | It could fill the drive, and the user would not see it beforehand |

## When it is off or refused

- **Unpack…** is off for a Missing item, one with a metadata problem, ZIPs from several folders, and while the app is busy.
- A ZIP that is only in the cloud is refused with the hint to download it first, as when adding.
- A ZIP that changed since the last scan is refused, and the list is read again.
- The reasons of [unpack-zip.md](unpack-zip.md) apply: password, damage, links, unsafe or repeated names, more than 10,000 files and folders, and not enough free space.
- A ZIP with a tag file whose IDs are already used in the library is refused. This happens when the same ZIP is unpacked twice. A new ID for each entry would be possible, but would be a change to how tag files are treated everywhere.

## Approaches

1. **A command of its own beside `add_dropped`.** Clear, but it repeats the plan, the free space check, the working folder, the progress and the naming. Rejected.
2. **Let the ZIPs wait like chosen files, then use `preview_drop` and `add_dropped`.** **Selected.** The system's window for **Add…** works this way: native keeps the paths under an ID, and the page gets only the ID. What differs is small: these items may be inside a library, and they are unpacked or refused, never copied as ZIPs.
3. **Write the tags natively with the unpacked item.** Tags and item would appear together, but a folder and a file keep their tags in different places, and the writing code for both exists already behind `change_tags` and `change_notes`. Rejected.

## How it works

### Native

- New command `wait_for_unpacking(library_id, asset_ids)`: takes row IDs, never a path. It checks that they are present `.zip` files of one folder whose size and time are as scanned, keeps them in `DropState` with their row IDs, and returns the ID of that set.
- For such a set, `preview_drop` and `add_dropped` leave out the rule that refuses items already in a library, require the folder to be the ZIPs' own, and turn the reason why a ZIP stays a ZIP into the reason why it is refused. `add_dropped` refuses the set with `unpack` off.
- Each added item names the row ID of its ZIP in a new field `source`, which is empty for items from outside. The page needs it to know which tags belong where.
- Working folder, locks, `note_mutation`, checksums, the mark of downloaded files and the cleanup after a crash stay as they are.

### Page

- **Unpack…** in the row menu of the list and the cards, for one item and for several. It works from search results too: the result goes to the folder of the ZIP.
- `AddDroppedDialog.tsx` gets the title, the button text and the second checkbox for this use. The checkbox **Unpack ZIP files** is not shown.
- `useLibrary.addDropped` gets the ZIP rows when the checkbox is on and runs as one operation: add, read the list again, then `change_tags` and `change_notes` for the new rows. Notes are joined by the rule of [bulk-notes.md](bulk-notes.md).
- If the tags or notes can't be saved, the unpacked item stays and the dialog says what is missing. Nothing is taken back, because the files are right.
- Undo is the one for added items. Tags on the unpacked item don't get in its way, because it compares only the files. An item whose files changed since is not deleted.
- The open dialog blocks background refresh, cleanup and updates, as it does today.

No change to the content security policy, the frontend's permissions, the settings or the format of tag files, no new dependency and no usage event.

## Tests

- Rust: row IDs that are unknown, Missing, folders, other kinds of files, from two folders, or changed since the scan; a ZIP inside the library is accepted only for such a set; a reason becomes a refusal; `source` for each item; a taken name; a stop; the ZIP is unchanged afterwards. The shapes stay pinned by `fixtures/drop.json`.
- Page: when the entry shows and when it is off; the checkbox with and without tags; tags and notes joined with those the folder brings along; a failure while saving them; several ZIPs with one that can't be unpacked; selection and Undo.
- In the real app on the Mac: one ZIP with tags and notes, several with one that has a password, a ZIP with a tag file unpacked twice, cards, a subfolder, **Stop** and Undo.
- On Windows: once a PC is at hand.

## Risks

- Until the user deletes the ZIP, its contents take up space twice. **Find duplicates** doesn't show this, because a ZIP and its contents are different files.
- Between the unpacked item appearing and its tags being saved there is a short moment. A crash then leaves the item without the tags of its ZIP. The ZIP still has them.

## Left out

- Deleting the ZIP in the same step. Built afterwards, see the [design](trash-zip-after-unpacking.md).
- Another destination, ZIPs of several folders, single files from a ZIP, looking into a ZIP without unpacking it (built afterwards, see the [design](look-in-zip.md)), passwords, RAR and 7z.

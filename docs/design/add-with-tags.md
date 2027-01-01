# Tags while adding items

Status: approved and built on 2027-01-01. It builds on [drag-in.md](drag-in.md), [add-files.md](add-files.md), [paste-files.md](paste-files.md) and [unpack-in-library.md](unpack-in-library.md), which share one dialog.

## Problem

New items arrive without tags. The user adds them, and then opens **Edit tags…** for the new selection as a second step. When that is skipped, the items are hard to find later, because the library is organized by tags.

## Requirements

1. Tags can be entered in the dialog, before the items are added.
2. Every new item gets them, however it came: **Add…**, pasting, dragging or unpacking.
3. Tags that an item brings along, or gets from its ZIP, stay.
4. Adding without tags takes no extra step.
5. If the tags can't be saved, the items stay and the user learns which ones lack them.

## What the user sees

1. The dialogs **Add to library** and **Unpack ZIP files** get a box **Tags for the new items** below the list. It suggests the library's tags while typing, like the other tag boxes.
2. Enter, or a click on a suggestion, puts the tag below the box. A click on it there takes it away again.
3. **Add 3 items** keeps the focus when the dialog opens, so Enter alone still adds without tags.
4. Text left in the box when the button is pressed counts as a tag.
5. Afterwards the new items are selected and carry the tags.
6. **Undo** in the list footer works as before: it puts the new items in the Trash or Recycle Bin, and their tags go with them.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| Same tags for all items? | Yes | It covers the usual case, one model or one batch. Single items can be tagged afterwards |
| Who gets the tags when a folder is added? | The folder, not each file in it | Folder tags are not passed on to files anywhere else in the app |
| Also in the **Unpack ZIP files** dialog? | Yes | It is the same dialog, and the tags join those copied from the ZIP |
| Does text that was not confirmed with Enter count? | Yes | Otherwise a typed tag would be lost without a word, because the dialog closes |
| Are the tags remembered for the next time? | No | Old tags could land on new items unnoticed |
| Notes too? | Not in the first version | Tags are what makes items findable. Notes for several items are one step away |

## When it goes wrong

- The tags are saved after the items are in place. If that fails, nothing is taken back. The dialog stays open and says that the items were added and why the tags are missing. The new items are selected, so **Edit tags…** can be used at once.
- A folder that brings a damaged tag file can't get tags. It is named, and the others get theirs.
- If the list can't be read again after adding, no tags are saved, and the dialog says so.
- After **Stop**, or when adding is refused, there is nothing to tag. When it is refused, the entered tags stay in the dialog for the next try.

## Approaches

1. **Hand the tags to `add_dropped` and write them natively.** Items and tags would appear together. But a file's tags are in the tag file of the target folder and a folder's are in its own, so adding, which today writes no tag file, would need the checks, writes and error handling that `change_tags` already has. Rejected.
2. **Open the tag dialog after adding.** Little work, but a second dialog each time, also for those who want no tags. Rejected.
3. **Let the page save the tags through `change_tags` in the same operation.** **Selected.** Unpacking in the library already does exactly this with the tags of the ZIP.

## How it works

Only the page changes. There is no new native command, and the format of tag files stays.

- `AddDroppedDialog.tsx` gets the library's tags and shows `TagInput.tsx` with the chosen tags below it, as in the dialog for several items. It is there only while at least one item can be added. `onAdd` hands the tags on.
- A tag is trimmed and written in lowercase, like everywhere else. A duplicate is ignored.
- `useLibrary.addDropped` stays one operation: add, read the list again, then one `change_tags` call for the new rows. For an unpacked item, that call holds the tags of its ZIP and the entered ones together, so no tag file is written twice for tags. Notes of the ZIP follow as today.
- `planNewTags` in `unpackItems.ts` (before: `planTagCopy`) is the one place that works out the tags of each new item: entered ones plus those of its ZIP, without those it already has. Items that can't get any are returned by name.
- Undo needs no change. It compares only the files, and a Delete takes the tags of the deleted items along.
- The tags are part of adding, so they get no Undo of their own, and the latest tag edit is not remembered from here.
- The open dialog blocks background refresh, cleanup and updates, as it does today.

No change to the content security policy, the frontend's permissions or the settings, no new dependency and no usage event.

## Tests

- Plan: entered tags alone; together with those of a ZIP; tags the item already has; a folder with a damaged tag file; an item without a row.
- Dialog: box and suggestions; adding and removing a tag; text that was not confirmed; Enter without tags; no box when nothing can be added; tags kept after a refusal; the message when saving fails.
- Operation: one `change_tags` call after the new rows are there; none without tags; a failure keeps the items and their selection; a library switch in between.
- In the real app on the Mac: **Add…** with a file and a folder, a ZIP unpacked while adding, **Unpack…** with tags from both sides, a folder that brings its own tags, and Undo.
- On Windows: once a PC is at hand.

## Risks

- Between the items appearing and their tags being saved there is a short moment. A crash then leaves the items without the entered tags.

## Left out

- Different tags per item, notes, tags suggested from the file or folder name, and remembered tags.

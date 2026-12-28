# Adding notes to several items

Status: approved by the owner and built on 2026-12-29 on `feature/bulk-notes`. The app test on one Mac passed; the app was not run on Windows. See NOTES-01 in the [manual test plan](../manual-test-plan.md).

## Problem

Tags can be changed on many items at once, notes only on one. To write "Printed in PETG, needs supports" on twelve parts of one model, the text has to be pasted twelve times, and each time the item's existing notes must be kept by hand.

## What the user sees

- With several items selected, the right-click menu has a new entry below "Edit tags of 12 items…": **Add notes to 12 items…**, in the List and in Cards. The bar above the list that has **Edit tags in bulk** gets **Add notes…** as well.
- It opens a dialog with one text field and the line "The text is added to each item. Notes that are already there stay above it."
- Below the field the dialog says what will happen, for example: "9 items get their first notes. 3 items keep their notes and get this text below them."
- **Add notes** saves and closes the dialog. In the field, Enter makes a new line.
- The line below the list then says "Added notes to 12 items", with **Undo**. Cmd+Z / Ctrl+Z does the same.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Items that already have notes | Keep them and add the text on a new line below | Replacing would delete different texts in one click |
| Replacing or clearing the notes of several items | Not offered | It was not asked for, and it is the case where a mistake costs the most |
| Items that already contain exactly this text | Skipped, and counted in the dialog | Otherwise a second try after a stop halfway would add the text twice |
| Items that never had a tag or notes | They get notes, too | A new model folder is mostly untagged. Leaving those items out would defeat the purpose |
| Items that can't be changed (Missing, or a tag file that can't be read) | The dialog names them, and nothing can be saved until they are out of the selection | The same as for tags in bulk |
| Folders | Allowed. The notes belong to the folder, not to the files in it | As for tags |
| Undo | One step for all items | As for tags in bulk |
| Usage event | None | Notes are not counted today either |

## Approaches

1. **A new native command that takes the complete new notes of each item, used for adding and for Undo.** The page puts old and new text together. Native checks that every item is still as the page shows it, so an old text can't be overwritten. It shares the code of the bulk tag edit, which checks everything first and writes each tag file once. **Selected.**
2. **Call the existing command for one item again and again.** No native change, but the tag file of a folder with 200 selected items would be written 200 times, a problem with item 150 would only show after 149 are saved, and items without tags would be refused.
3. **Send only the new text and let native add it.** Less data, but Undo would still need the command above, so there would be two.

## Rules

- **The text:** spaces and empty lines at its beginning and end are dropped, line breaks inside stay. An empty text can't be saved.
- **Putting them together:** old notes, one line break, new text. If the old notes already end with a line break, none is added. The old notes are not changed in any other way.
- **"Already contains" means** that the text's lines stand in the notes one after the other as whole lines, with the same letters. "Printed" is not skipped because of "Printed twice". If this is true of every item, the button is off and the dialog says so.
- **Size:** notes hold at most 64 KiB for each item. If the text would make an item's notes longer, the dialog names the item before anything is saved. Native checks this again.
- **Before the first write** native checks every item: it is known from the last scan, its metadata is as the page shows it, its tag file can be read, and no ID is there twice. One problem stops everything, and nothing is written.
- **Writing:** each tag file is written once. If one can't be written, the app stops there. Notes already saved stay, the dialog remains open with "Added notes to 8 of 12 items", the reason and the typed text, and trying again adds the text only to the remaining four.
- **Metadata changed outside the app:** the list is read again once, the dialog stays open with the typed text and its counts are updated. The user then confirms again.
- **New entries:** an item without an entry gets one with a new ID, as with its first tag. Tags, unknown fields and other items' entries are not touched.
- **A second try in the same dialog** adds to the first one, so one Undo still takes back everything the dialog saved.
- **Undo** remembers each item's notes before and after, in the page's memory only. It brings back the exact old text. If one item is gone, Missing, blocked or replaced, or its notes have changed since, nothing is changed and the dialog names the item. If only the tags changed, Undo works and keeps them. Items whose old notes are already back are skipped. After a stop halfway the line covers the rest.
- **After Undo,** an item that got its first entry keeps an entry without tags and notes, as Undo for tags does.
- **Latest action only:** the offer takes the place of the previous one and is replaced by the next one, as for all other undos.
- **Notes being typed in the details panel** for one of the items: Undo is off with "Save or cancel the typed notes first". The new entry needs no such rule, because selecting several items closes the notes field, as today.
- **While the dialog is open,** background refresh, cleanup and updates wait. Escape and **Cancel** close it and drop the typed text.

## Changes

- `src-tauri/src/backend.rs`: `change_notes(library_id, changes)`, where each change has the row ID, the expected revision and the complete notes. The checking and writing part of `write_tag_edits` becomes shared, so both keep the lock order, `note_mutation`, one read and one write for each tag file, and the comparison before the first write. The result has the shape of the bulk tag edit.
- `src/bulkNotes.ts`: puts the texts together, finds items to skip and items that get too long, and builds the counts. Pure, with its own tests.
- `src/components/BulkNotesDialog.tsx`: the dialog.
- `src/notesUndo.ts`: remembers one or several items instead of one.
- `src/useLibrary.ts`, `src/native.ts`, `src/types.ts`: the new command, also for Undo of several items.
- `src/App.tsx`: the menu entry, the button in the bar, and the offer to undo.
- Docs: README, `metadata-format.md`, `undo-notes.md`, backlog, manual test plan, progress log, CLAUDE.md.
- No change to the format of the tag files, the CSP or the capabilities.

## Tests

- Rust: items with and without notes, tags or an entry, in several folders, and a folder itself; tags and unknown fields kept; one changed item, one blocked tag file, one text that is too long, and the same item twice each stop everything before the first write; a failed second write reports the first; each tag file is written once; nothing is written when nothing changes. The existing tests of the bulk tag edit must pass unchanged.
- Frontend: putting texts together with and without a line break at the end, Windows line breaks, skipped items, 64 KiB counted in bytes with non-Latin letters; the counts; a stop halfway and the second try; metadata changed outside; Undo, its refusals and Undo of a part; the entry off while notes are typed.
- In the real app on macOS: twelve items in two folders, three of them with notes, then Undo; a tag file changed by hand before confirming; a tag file that can't be written; List, Cards and Midnight. On Windows once the app can be tested there again.

## Risks

- The shared writer is also used for every tag edit in bulk and its Undo. A mistake there would affect tags, so it is only split, not changed, and its existing tests stay as they are.
- Stopping halfway is possible across folders, as with tags. Each single tag file is always either old or new.

## Left out

- Replacing, searching and replacing, or clearing notes of several items.
- Notes for a single item that never had a tag. The details panel still asks for a tag first, although this command could write them. Changing that would be a small step of its own.
- Undo for more than one step, redo, and Undo after a restart.

# Notes for an item without a tag

Status: proposed on 2026-12-29, waiting for the owner's approval. Nothing is built.

## Problem

An item that never had a tag can't get notes in the details panel. The panel says "Save metadata first to add notes." and offers no button. One has to add a tag, write the notes and remove the tag again, or select a second item, because **Add notes to N items…** ([design](bulk-notes.md)) already writes notes to items without tags. Nothing in the tag files requires a tag for notes.

## What the user sees

- The Notes section of every file and folder that can be edited has a button, also without any tag. It is called **Add notes** while there are none, and **Edit notes** otherwise.
- The button opens the same editor as today, with **Save** and **Cancel**. Without notes the section says "No notes yet."
- After saving, the item has notes and still no tags. It stays in **Untagged**, and the search finds its notes.
- **Undo** removes the notes again, as it does today for the first notes of a tagged item.
- Missing entries and items with a metadata problem keep their messages and have no button.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Where | Only the existing editor in the details panel | That is where notes are written and read today |
| Saving an empty text on an item without metadata | Closes the editor and writes nothing | Otherwise a look into the editor would create a tag file |
| What stays after Undo | The new entry with its ID, without notes and tags | The same as after Undo of the first tag and of notes for several items. The ID does no harm, and removing entries has stricter rules |
| Adding a tag while the notes are typed | The typed text stays | The item is the same. It only got its ID at that moment |
| Usage event | None | Notes are not tracked |

## Approaches

1. **Allow it in the existing command.** `edit_notes` refuses an item without an entry. It would create one instead, with the function that notes for several items already use. **Selected.**
2. **Send a single item through the command for several.** No native change, but the editor would then need a second way to handle errors and changes from outside.
3. **Give the item an empty entry when the editor opens.** This writes a file before anything was typed.

## Rules

- **Where the entry goes** follows the rules for a first tag: files into the tag file of their folder, a folder into its own, and an existing entry for the folder in its parent is honored. The entry gets a new ID.
- **Something changed outside meanwhile.** If the item got tags or notes from another program or computer after the last scan, the save is refused, the list is read again and the typed text stays, as today.
- **The draft belongs to the item.** It is dropped when the item is gone or another item with its own ID took its place. An item that gets its first ID while the text is typed keeps the draft.
- **Nothing else moves:** the 64 KiB limit, pausing the background refresh and updates while typing, and blocking rename and move for that item stay as they are.

## Changes

- `src-tauri/src/manifest.rs`: `edit_notes` no longer refuses an item without an entry. The revision check, the size limit and the write stay the same.
- `src/App.tsx`: when the button shows and its name, the draft of an item without an ID, and closing without a write when nothing was typed.
- `docs/metadata-format.md`, README, manual test plan, progress log, backlog, `CLAUDE.md`, and the "Left out" list of the design for several items.
- No new command, file or package, and no change to the format of tag files, the content security policy or the capabilities.

## Tests

- Rust: first notes create one entry with an ID, in a folder with and without a tag file, for a file, a folder and a folder with an entry in its parent; other entries and unknown fields stay; an empty text writes nothing; a tag added outside after the scan is refused; notes that are too long create nothing.
- Frontend: the button for untagged, tagged, missing and blocked items; saving, Undo and an empty save; a tag added while typing keeps the text; another item in the same place drops it.
- In the real app on macOS and Windows, on a throwaway library: notes for an untagged file and folder, search, Undo, and a rename afterwards.

## Risks

- More folders get a tag file, now also through notes. That happens only on **Save**, as with a first tag.
- Someone may expect an item with notes to leave **Untagged**. The name of the view says tags, and it already works this way for notes added to several items.

## Left out

- An entry for notes in the right-click menu of a single item.
- Notes in the list or on the cards beyond what the search shows today.
- Removing entries that hold neither tags nor notes.

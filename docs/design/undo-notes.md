# Undo for notes edits

Status: approved by the owner on 2026-12-26, built on `feature/undo-notes`. It extends [undo-tags.md](undo-tags.md), which left notes out. Notes added to several items at once followed in [bulk-notes.md](bulk-notes.md).

## Problem

Saving notes replaces the whole text. If someone clears or overwrites a long note by mistake and saves it, the old text is gone unless a backup exists. Every other everyday edit (rename, move, tags, tag rename, Delete) can already be undone.

## Requirements

1. The user can undo the latest saved notes edit in one step, and the old text comes back exactly, line breaks included.
2. Notes that were changed since then by a sync client or on another computer are never overwritten.
3. Undo never throws away notes that are being typed.

## What was checked

By reading the code on 2026-12-26:

- The page has the row before and after each save, so it already holds everything an undo needs. The existing command `edit_notes` can write the old text back. It checks that the item's metadata is as the page shows it, and it writes nothing if the text is already the same.
- `edit_notes` refuses text above 64 KiB.

**A bug that exists today,** confirmed with a temporary automated test, not in the running app: when notes are being typed and the tags of the same item change, the typed text is discarded without a message. The page ties the typed text to the item's metadata revision, and any tag change makes a new revision. Adding a tag, undoing a tag edit and undoing a tag rename all make one. [undo-tags.md](undo-tags.md) says the typed text stays, which is wrong today.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Where Undo is offered | The same line below the list and the same shortcut. Only the latest action counts | As for all other undos |
| Notes changed since the edit | Refuse and change nothing | Notes are one text. Unlike tags, two changes can't be put together safely |
| Only the tags changed since | Undo works and keeps the new tags | They have nothing to do with the notes |
| Notes of that item are being typed | Undo is off until they are saved or cancelled | Both would change the same text |
| Confirmation, redo, several steps | None | As for the other undos |
| The bug above | Fix it on the same branch | Undo makes it easier to run into |

## Approaches

1. **Write the old text back with the existing `edit_notes`.** No new native code. **Selected.**
2. **A new native command that also compares the current notes with the expected text.** Not needed: the page compares the text, and the revision check in native refuses if the file has changed since the page read it.
3. **Keep a history of notes in the metadata file.** It would survive a restart, but it changes the file format and makes synced files grow. Not asked for.

## What the user sees

- After saving, the line below the list says "Added notes to a.stl", "Changed the notes of a.stl" or "Removed the notes of a.stl", with **Undo** and a close button. A save that changed nothing leaves the line as it was.
- **Cmd+Z / Ctrl+Z** does the same, with the rules it has now. In the notes field the shortcut still undoes typing.
- Afterwards the line says "Undone: changed the notes of a.stl". Folder, filters and selection stay as they are.
- If Undo is refused, the dialog "Can't undo" gives the reason, and the line stays.
- While notes of that item are being typed, the Undo button is off and says "Save or cancel the typed notes first".

## Rules

- **What is remembered:** the item's row ID, name, kind and metadata ID, and its notes before and after the save, taken from the rows. Only in the page's memory.
- **Before it runs:** the item must still be there, not Missing or blocked, with the same kind and metadata ID. Its notes must be the ones the edit saved. Otherwise nothing changes.
- **Already back:** if the notes are already the old text, nothing is written and the line says it is undone.
- **The file changed but the page doesn't know yet:** native refuses, the page reads the list again once, and the dialog asks the user to try again. The next try follows the rules above with the fresh row.
- **Old notes above 64 KiB,** which only another program can have written, can't be written back. The line then appears without Undo.
- **Empty notes:** `"notes": ""` written by hand comes back as no notes. The app treats both the same.
- **Forgotten** when a rename, move, tag edit, tag rename, Delete or another notes edit takes its place, on success, when closed, and when the library is switched or removed.
- No usage event, as for notes edits today.

**Fix for typed notes:** when the item's metadata changes while its notes are being typed, the typed text stays. If the saved notes changed too, the app says so with the message it already has for this case ("Notes for this item also changed outside the app. Your text is kept; Save will replace them."). A manual Rescan, selecting another item and switching the library still close the notes field, as today.

## Changes

- `src/notesUndo.ts`: what is remembered, the texts, and the check against the current rows. Pure, with its own tests.
- `src/useLibrary.ts`: `editNotes` reports the row before and after; a way back that returns its error to the dialog instead of the error bar.
- `src/App.tsx` and `src/moveUndo.ts`: the notice can hold a notes edit; Undo is off while that item's notes are typed; the typed text follows a new metadata revision.
- Docs: README, `undo-tags.md`, `metadata-format.md`, backlog, manual test plan, progress log, CLAUDE.md.
- No change to native code, the metadata format, the CSP or the capabilities.

## Tests

- Notes added, changed and removed, each undone; text with line breaks and non-Latin letters; a save without a change.
- Notes changed outside, tags changed outside, notes already back, item gone, Missing, blocked or replaced, old text above 64 KiB.
- Every other action replaces the offer, and the other way round.
- Typed notes survive adding a tag and undoing a tag edit or tag rename on the same item.
- In the real app on macOS: clear a long note and press Cmd+Z, change the metadata file by hand before Undo, and add a tag while typing notes. No Windows test for now.

## Risks

- The old text is lost when the app closes or another action follows. A backup is still the only longer protection.

## Left out

- Undo for backup import (it followed in [undo-import.md](undo-import.md)), several steps, redo, and undo after a restart.

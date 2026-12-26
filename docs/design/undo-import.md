# Undo for backup import

Status: approved by the owner on 2026-12-26, built on `feature/undo-import`. It extends [backup-import.md](backup-import.md), which left Undo out.

## Problem

An import can change the tags and notes of the whole library in one step. Today the only way back is to export the current metadata first and import that file with **Replace**. Most people won't think of it until it is too late, and even then the entries that the import added stay. It is the largest edit in the app and the only one the user confirms with the words "There is no undo".

## Requirements

1. The user can undo the latest import in one step, also one that stopped halfway.
2. Every item gets back exactly the entry it had: tags, notes and unknown fields. An item that had no entry has none again.
3. An entry that a sync client or another computer changed since the import is left as it is and listed. It doesn't block the others.
4. Only sidecars are written, never files or folders.

## What was checked

By reading the code on 2026-12-26; nothing was run or measured for this design.

- The import already holds each item's old and new entry in native memory while it writes, and throws them away afterwards. Keeping them is enough for an undo.
- The page can't do it alone. It only gets tags and notes, not the unknown fields, and it has no command that removes an entry.
- An import writes each sidecar once. An undo can do the same, so it should take about as long as the import.
- Removing an entry isn't enough. The app also remembers entries it has seen, for automatic cleanup. **Remove missing entry** already clears that memory, and Undo has to do the same for the entries it removes.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Where Undo is offered | The same line below the list and the same shortcut. Only the latest action counts | As for all other undos |
| An entry changed since the import | Leave the whole entry alone and list the item | An import can touch thousands of items, so one of them must not block the rest. Mixing old and new tags in one entry would be hard to explain |
| Entries the import added | Removed again, if they are unchanged | Otherwise Undo would leave most of a restore behind |
| Where the old entries are kept | Native memory, with an opaque ID for the page | The unknown fields never go to the page. Delete works the same way |
| Confirmation | None | As for the other undos. The same file can be imported again |
| Redo, several steps, undo after a restart | None | As for the other undos |

## Approaches

1. **Native remembers the old and new entry of each written item, and a new command puts the old ones back.** **Selected.**
2. **Keep a copy of each old sidecar and write it back.** Simple, but it would overwrite everything that changed in those files since, also entries the import never touched.
3. **Export a backup automatically before each import.** It would survive a restart, but it needs a place, a name and a rule for deleting old files, and importing it doesn't remove added entries. The button **Export current metadata first** stays for those who want such a file.

## What the user sees

- After an import, once its dialog is closed, the line below the list says "Imported a backup into 12 items", with **Undo** and a close button. An import that wrote nothing leaves the line as it was.
- **Cmd+Z / Ctrl+Z** does the same, with the rules it has now.
- Afterwards the line says "Undone: imported a backup into 12 items". Folder, filters and selection stay as they are.
- If some entries were left alone, the dialog "Undone, with exceptions" lists them with the reason: "Changed since the import", "Its metadata is no longer there" or "Its metadata can't be read". The line then counts only the items that were changed back.
- If no entry could go back, the dialog says so, nothing is written, and the line stays.
- If a write fails, the dialog names the file and lists what was not changed back. The line stays, and Undo tries the rest again.
- While notes of an imported item are being typed, Undo is off and says "Save or cancel the typed notes first", because removing the item's entry would close the notes field.
- The confirmation step of the import no longer says that there is no undo. It says: "Undo below the list takes this back until your next action or until the app closes. To be able to go back later, export the current metadata first." For **Replace** it still says that entries added by the import stay if you go back with such an export.

## Rules

- **What is remembered:** for each written item its path, the folder and key of its entry, the entry before the import (or none) and the entry the import wrote. Items that failed or were not attempted are not included.
- **Before the first write** every affected sidecar is read once. An entry counts as unchanged only if it equals what the import wrote, unknown fields included.
- **Already back:** an entry that already equals the old one is skipped and counts as undone.
- **Everything else in those sidecars stays,** also entries added since. Each sidecar is written once, atomically, with a new `updatedAt`. If the file changes between reading and writing, that write fails and the run stops there.
- **Files are not checked.** Undo only changes entries, so it also works for an item whose file is missing by now.
- **A sidecar that the import created stays** without entries, together with the unknown fields the import gave the file itself. The app never deletes a sidecar on its own, and an empty one has no effect.
- **For removed entries** the app also drops what automatic cleanup remembers about them, so they can't come back by themselves.
- **When it ends:** with the next import, rename, move, tag edit, tag rename, notes edit or Delete, on success, when the line is closed, and when the library is switched or removed. Native keeps its memory until the next import that wrote something, and checks everything again anyway.
- **Locks** as for the import: the sidecar lock, then the backend lock, with `note_mutation`. The cleanup memory is changed before the first write and without the backend lock, so if it can't be changed, nothing is.
- No usage event, as for the import.

## Changes

- `src-tauri/src/backup_import.rs`: remembers what an import wrote; the result gets an `undoId`; new command `undo_backup_import(library_id, undo_id)`.
- `src-tauri/src/lib.rs`: registers the command.
- `src/importUndo.ts`: the texts of the line, and what is left after a stop. Pure, with its own tests.
- `src/useLibrary.ts`, `src/native.ts`, `src/types.ts`, `src/App.tsx`: the call, the line and the shortcut. The list is read again once afterwards, as after an import.
- `src/components/UndoMoveDialog.tsx`, `BackupImportDialog.tsx`: the exceptions and the new sentences.
- A fixture pins the shape of the result on both sides.
- Docs: README, `backup-import.md`, `metadata-format.md`, backlog, manual test plan, progress log, CLAUDE.md.
- No change to the backup format, the sidecar format, the CSP or the capabilities.

## Tests

- Rust: both modes; items with and without an old entry; unknown fields; a folder's own entry and one held by its parent; an entry changed, removed or already back; other entries added since; an unreadable sidecar; a failure at the second folder and a second try; an import that stopped halfway; a wrong or used ID; another library; a removed entry that cleanup doesn't bring back.
- Frontend: the line, the shortcut, the exceptions, a failed and a repeated undo, typed notes, every other action replacing the offer and the other way round, the new sentences.
- In the real app on macOS with throwaway libraries: import with **Replace** and undo; delete all sidecars, import and undo; change one entry by hand before Undo; a read-only folder; several thousand items. No Windows test for now.

## Trade-offs accepted

- After an import that stopped halfway and a second one that finished the job, Undo takes back only the second one.
- The old and new entries stay in memory until the next import or until the app closes.
- A restore can be thousands of entries, and one press of Cmd+Z right after it takes all of it back. The line says what was undone, and the same file can be imported again.

## Left out

- Restoring selected items only was added later: [restore-selected.md](restore-selected.md). Saved searches and pinned categories were added later: [backup-settings.md](backup-settings.md).

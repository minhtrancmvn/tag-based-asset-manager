# Restoring selected items from a backup

Status: approved by the owner on 2026-12-26, built on `feature/restore-selected`. It extends [backup-import.md](backup-import.md), which left this out.

## Problem

An import always covers the whole library. Someone who wants the old tags of one file or one folder back can only choose between two bad ways: **Replace** also throws away everything they changed elsewhere since the backup, and **Keep and add** doesn't remove the wrong tags. So the backup is of no use for a small mistake that is too old for Undo.

## Requirements

1. The user can restore the tags and notes of chosen files and folders from a backup, and nothing else changes.
2. A chosen folder includes everything in it.
3. The user sees what will change before confirming, as in an import today, and **Undo** takes it back.
4. Chosen items that the backup knows nothing about are named, so that nobody believes they were restored.
5. The import of a whole library stays as it is.

## What was checked

By reading the code on 2026-12-26; nothing was run for this design.

- The preview already works out one target for each entry in the backup and keeps that list in native memory. Applying, checking and undoing only work with that list. If it is cut down in the preview, the rest follows without a change.
- The page already sends the row IDs of chosen items to other commands, such as Delete and Move. It never sends paths, and doesn't have to here.
- The menu on a row acts on the whole selection when the row is part of it.
- The lists in the import dialog show 25 entries at a time. They are made for looking, not for choosing among thousands.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Where the user chooses | In the app's own list, before opening the backup | Search, tags, folders and multi-selection are already there |
| How it starts | **Restore from backup…** in the menu of a row, for one item or the selection | Next to the other actions on items. The sidebar button stays for the whole library |
| Folders | The folder's own tags and everything in it, at any depth | "Bring this folder back" means all of it |
| Mode at the start | **Replace** | Someone who picks single items wants them as they were. The other mode is one click away |
| Saved searches and pinned categories | Left out | They belong to the library, not to an item |
| A file that moved or was renamed since the backup | Found by its ID, as in an import. What counts is where it is now | The user chose what they see in the list |
| A chosen item the backup doesn't have | Stays as it is and is listed | As in an import. Deleting its tags because the backup is older would be a surprise |

## Approaches

1. **Choose in the list, then open the backup.** **Selected.** Small: one more menu entry and one filter in native code.
2. **Checkboxes in the import preview.** It would also allow leaving single items out of a large import. But it needs a searchable list with folders inside the dialog, which would be a second, worse version of the app's own list.
3. **A choice in the import dialog between the whole library and the selection.** The dialog hides the list, so the user can't see or change what is selected, and the wrong choice would be easy to miss.

## What the user sees

- **Menu:** right-click on an item, or on a selection, offers **Restore from backup…**. It is off while another operation runs.
- **File:** the same file picker as for an import.
- **Dialog:** the title is "Restore from backup", and the first line says what it is for: "Only a.stl", "Only the folder Animals and everything in it" or "Only the 5 selected items; folders include everything in them". Below it are the same two modes, numbers and lists as today, for these items only. **Replace** is chosen.
- **Not in the backup:** a list of chosen items for which the backup has nothing. For a folder, this means that it has nothing for the folder and nothing for anything in it.
- **Skipped:** only entries that concern the chosen items, with today's reasons.
- If nothing would change, the dialog says so, and **Restore** is off.
- **Confirmation, result and errors** are those of the import, with "Restore" in place of "Import".
- **The line below the list** says "Restored 3 items from a backup", with **Undo**, and afterwards "Undone: restored 3 items from a backup". **Cmd+Z / Ctrl+Z** works as for an import.

## Rules

- The page sends the library ID and the row IDs of the chosen items. The library folder itself isn't a row and can't be chosen.
- The preview matches the whole backup against the whole library first and cuts the result down afterwards. Otherwise an entry could go to a chosen item only because the item it really belongs to wasn't looked at.
- An item belongs to the choice if it is a chosen one or lies in a chosen folder, by its place in the library now. A skipped entry that has no item in the library belongs to it by its place in the backup.
- If a chosen row is no longer there in the preview's fresh scan, the preview stops and says that the library changed, as an import does today.
- Only metadata files that hold an entry of the choice are written. Other entries in the same file stay exactly as they are. The date of the last change in that file is new, as after every edit.
- A metadata file that the restore creates gets no unknown fields of the file itself from the backup, because these don't belong to a single item.
- Everything else is the import: the checks before the first write, the locks, one write per metadata file, the stop at the first failure, and one preview that can be used once.
- Restore and import share one Undo. Only the latest of all actions can be undone, as today.
- The open dialog blocks background refresh, cleanup and updates, as the import dialog does.
- No usage event.

## Changes

- `src-tauri/src/backup_import.rs`: the preview takes an optional list of row IDs, cuts targets and skipped entries down to it, leaves settings out, and returns the chosen items that the backup doesn't have.
- `src/components/BackupImportDialog.tsx`: the title, first line, starting mode, the new list and the words for a restore.
- `src/App.tsx`, `src/useLibrary.ts`, `src/native.ts`, `src/types.ts`, `src/importUndo.ts`: the menu entry, passing the row IDs, and the text of the line.
- The fixture `backup-import-preview.json` gets the new list.
- Docs: README, `metadata-format.md`, `backup-import.md`, backlog, manual test plan, progress log, CLAUDE.md.
- No new command, and no change to the backup format, the metadata files, the CSP or the capabilities.

## Tests

- Rust: one file; a folder with nested items; a folder whose tags are held by its parent; a file next to another one in the same metadata file, which must stay the same; an item that moved into or out of the chosen folder since the backup; two folders with similar names, such as `A` and `A2`; a chosen item the backup doesn't have; skipped entries inside and outside the choice; a chosen row that is gone; a backup with saved searches, which must not be touched; a lost metadata file; Undo.
- Frontend: the menu for one item and for a selection, the first line, the starting mode, the new list, nothing to restore, the texts, the line and Undo; the import of a whole library unchanged.
- In the real app on macOS with throwaway libraries: a file, a folder and a mixed selection, each with **Replace** and Undo, and a check that every other entry is unchanged; a renamed file; several thousand items in one folder. No Windows test for now.

## Trade-offs accepted

- To leave a few items out of a large import, the user has to select the others.
- The selection covers one folder level at a time, as everywhere in the app. Items in two different folders need two restores, or one of a folder above them, which restores more.
- The app reads the whole backup and scans the whole library even for one file, so it takes as long as the preview of an import.
- A row that is Missing can't be restored, because an entry goes only to an item that is there.

## Left out

- Restoring only tags or only notes.
- Restoring single saved searches.
- Removing the tags of items that had none at the time of the backup.

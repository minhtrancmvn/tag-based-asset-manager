# Saved searches and pinned categories in the backup

Status: approved by the owner on 2026-12-26, built on `feature/backup-settings`. It extends [backup-import.md](backup-import.md) and [undo-import.md](undo-import.md), which both left this out.

## Problem

Saved searches and pinned categories live in the app's settings on one computer, not in the library. A JSON backup doesn't contain them. They are lost when the user moves to a new computer, resets the app or removes the library from it, even with a good backup at hand. And going back to a backup made before a tag rename restores the tags, but leaves the saved searches with the new names, so they find nothing.

## Requirements

1. **Export JSON backup** includes the saved searches and pinned categories of that library.
2. Importing the backup brings them back, also on another computer.
3. The user sees what will be added or changed before confirming, and **Undo** takes it back.
4. An import never deletes a saved search or a pin.
5. Older backups can still be imported, and older versions of the app can still read new backups.

## What was checked

By reading the code on 2026-12-26; nothing was run for this design.

- The import ignores fields it doesn't know at the top of the backup file, and refuses a file only for a different version number. So two new fields can be added without raising the version, and older versions with an import will read such a file as they do now.
- The library ID differs from computer to computer, so the stored one is of no use in a backup.
- A saved search has a name that is unique in its library, ignoring upper and lower case. That is enough to match by.
- Export and import already hold the lock that protects the settings while they work. All searches and pins can be saved in one settings write that either happens completely or not at all.
- An import stops before writing if the settings changed after its preview. This already covers a search that was saved or a pin that was set in between.
- An import returns early when no sidecar has to change. That has to change, because an import may now consist only of searches and pins.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Which settings are included | Saved searches and pinned categories of the exported library | They belong to a library. The theme, the window layout and the usage data choice belong to a computer or a person |
| Backup version | Stays 1, with two new optional fields | Raising it would make older versions refuse the whole file |
| How a saved search is matched | By name, ignoring case | IDs are made per computer |
| Same name, different search, **Keep and add** | The current one stays and is listed | As for notes |
| Same name, different search, **Replace** | It gets the search from the backup; its name and ID stay | As for tags and notes |
| Searches and pins that the backup doesn't have | They stay, in both modes | As for items the backup doesn't mention |
| A separate checkbox for searches and pins | None | The preview lists them, Undo takes them back, and a single search is easy to delete. One more choice would slow down every import |
| A backup of another library | They are imported, too | Moving to a new computer looks exactly like this |
| Order | Tags and notes first, then one settings write | As in a tag rename: a search must not arrive before the tags it looks for |

## Approaches

1. **Two new fields in the same backup file.** **Selected.** One file, one import, one Undo.
2. **A second file with settings only.** It keeps the backup purely about metadata, but the user has to know about it, make it and keep it with the other one.
3. **Keep saved searches and pins in the library folder.** They would then follow the library to every computer. But it changes where they live for everyone, adds a new kind of file to the user's folders and needs rules for two computers changing it at once. That would be its own feature.

## What the user sees

- **Export** looks the same.
- **Preview:** under the counts for items there is a new part, "Saved searches and pinned categories", shown only if the backup has any. It lists the saved searches that are added, those that change (with the search before and after), those that keep their current version although the backup has another one, the categories that get pinned, and entries that can't be used, with the reason.
- **Import** is also available when only searches or pins change. "Nothing to import" appears only if nothing at all would change.
- **Confirmation:** one more sentence, for example "Adds 3 saved searches and pins 1 category." With **Replace** it also says how many saved searches get the version from the backup.
- **Result and the line below the list:** "Imported a backup: 12 items, 3 saved searches, 1 pinned category". Parts with zero are left out. If only items changed, the text stays as it is today.
- **The sidebar** shows the new searches and pins at once. The current filter doesn't change. A pinned category that no item in the current folder uses isn't shown, as today.
- **Undo** takes back both. A search that was changed since stays and is listed in "Undone, with exceptions" as "Changed since the import".

## Rules

**The file**

```json
"savedSearches": [
  { "name": "To print", "filters": { "query": "status:todo", "view": "all", "matchMode": "all", "kind": "file" } }
],
"pinnedCategories": ["category"]
```

- No IDs, and nothing about other libraries. The library's own ID, name and path are in the file already.
- A saved search in the settings that this version can't read isn't exported, just as it isn't shown.
- A missing field means that the backup has none. An older backup is imported exactly as today.

**Reading**

- Each entry is checked on its own by the same rules as when the user makes one: a search needs a name and valid filters, a category must not be empty, contain a colon or be longer than 256 bytes. An invalid one is listed and skipped; it doesn't stop the import.
- If the backup has the same name twice, the first one counts and the other is listed as skipped.
- A saved search that still looks for folder paths, from a very old version, is imported as it is. The existing offer in the sidebar to update such searches then covers it.

**Importing**

- All checks for the sidecars come first, as today. Then the sidecars are written, then the settings once.
- If a sidecar can't be written, searches and pins are not attempted, and the result says so.
- If the settings can't be saved, the imported tags and notes stay, no search or pin changes, and the result says so.
- In both cases importing the same file again does what is left.
- New searches get a new ID and are added after the existing ones, in the order of the backup.

**Undoing**

- Tags and notes first, then one settings write. If a sidecar can't be written, searches and pins wait, and Undo stays for the rest. Entries that were left alone don't hold them up.
- An added search is removed if its name and filters are still the imported ones. A replaced one gets its old filters back if it still has the imported ones.
- A search the user deleted since stays deleted. An added pin is removed if it is still there.
- Saving a search or pinning a category doesn't end the offer to undo, as today.

**In general**

- Locks as for the import today: the sidecar lock, then the backend lock. The settings are written through the existing path, with `note_mutation`.
- No usage event.

## Privacy

A backup will contain the names and the text of saved searches. It stays a file that is written only where the user chooses, and nothing is sent anywhere. The privacy policy gets a sentence that names what a backup contains, because someone who passes a backup on also passes these on.

## Changes

- `src-tauri/src/milestone5.rs`: the export writes the two fields.
- `src-tauri/src/backup_import.rs`: the settings write after the sidecars, in the import and in Undo.
- `src-tauri/src/backup_settings.rs`: everything about the two fields that needs no disk: export, checks, comparison, changes and their undo. A category goes through the check that pinning uses. Saving a search in the app was left untouched, because much depends on it; its two rules, a name and valid filters, are checked here again.
- `src/types.ts`, `src/useLibrary.ts`, `src/App.tsx`, `src/importUndo.ts`: the new parts of the preview and the results, and the new lists for the sidebar.
- `src/components/BackupImportDialog.tsx`, `UndoMoveDialog.tsx`: the new part of the preview, the sentences and the exceptions.
- The fixtures `backup-import-preview.json` and `undo-import-result.json` get the new fields, and a new one pins the two fields of the file.
- Docs: README (which now says that a backup leaves these out, also in the part about tag renames), privacy policy, `metadata-format.md`, `backup-import.md`, backlog, manual test plan, progress log, CLAUDE.md.
- No change to the settings format, the sidecar format, the CSP or the capabilities.

## Tests

- Rust: an export with searches and pins of two libraries contains only those of one; export and import give the same searches; both modes; names that differ only in case; invalid and repeated entries; a file without the fields; an import with only searches or pins; a failed sidecar write; a failed settings write; a second try; a stored search that can't be read stays; Undo for each case, with searches changed, renamed or deleted since.
- Frontend: the preview for both modes, "Nothing to import", the sentences, the line, the exceptions, the sidebar after import and Undo.
- In the real app on macOS with throwaway libraries: export with the app itself, remove the library and add it again, import, check the sidebar, undo; go back to a backup made before a tag rename with **Replace**; read a new backup with the released version. No Windows test for now.

## Trade-offs accepted

- A search the user deleted after the backup was made comes back with an import, in both modes. An item's entry behaves the same way.
- After an import with **Keep and add**, a search can have the same name as in the backup but look for something else. The preview lists these.
- Someone who imports only for the tags gets the searches and pins as well, and has to delete them or undo the import.

## Left out

- Restoring selected searches only. Selected items followed in [restore-selected.md](restore-selected.md).
- Theme, window layout and other settings.
- Saved searches that follow a library to other computers without a backup.

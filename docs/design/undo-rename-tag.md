# Undo for tag rename

Status: approved by the owner and built on `feature/undo-rename` (2026-12-26). It extends [undo-tags.md](undo-tags.md) and [undo-delete.md](undo-delete.md), which left tag rename out.

## Problem

A tag rename can change hundreds of items in one step, together with saved searches. Today it can't be undone. Renaming back is not the same when the new name was already in use: after renaming `todo` to `open`, where 30 items were `open` before, renaming `open` back to `todo` also changes those 30. The other way back, a backup exported before the rename, doesn't bring the saved searches back, and few people make one first.

## Requirements

1. The user can undo the latest tag rename in one step, for one tag or a whole prefix group.
2. Each item gets back exactly what the rename changed on it. An item that had the new name before keeps it.
3. Saved searches, the current filter and a pinned category go back, too, unless the user has changed them since.
4. Changes made since then by a sync client or on another computer are kept.
5. One file that was moved or deleted outside the app doesn't block the undo for all the others.

## What was checked

**The code, on 2026-12-26.** The page already has the rows from before the rename (the preview reads them fresh) and the rows native returned after it. That is all an undo needs. The command that undoes tag edits, `change_tags`, already takes separate tags to add and remove for each item, checks all items before the first write and writes each sidecar once.

**Its speed,** measured with an optimized build on one Mac (APFS):

| Items | Time for one `change_tags` |
|---|---|
| 500 in one folder | 0.4 s |
| 1,000 in one folder | 1.3 s |
| 2,000 in one folder | 5.2 s |
| 4,000 in one folder | 21.4 s |
| 4,000 in 40 folders | 1.1 s |

The time grows four times when the folder doubles, because the sidecar is read again for every item in it. Bulk edit shares this code, so it is as slow today. A rename can cover the whole library, so this has to be fixed first.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| One undo or several | The same single offer as for the others: the latest action counts | One line, one shortcut |
| Confirmation before Undo | None | As for the others. The line names the rename and the number of items, and the rename can be made again |
| An item is gone, or another one is in its place | It is left out and named afterwards; the others go back | A rename covers the whole library and leaves such rows out itself. For a tag edit, where the user chose the items, everything stops |
| A saved search was edited since | It stays as the user left it, and is named | The user's later choice counts |
| A rename that stopped halfway | Undo covers the items that were renamed | It is the way out when the rest can't be renamed |
| Tags are back, but a saved search can't be saved | The tags stay back, and Undo stays for the rest | Items that are already back are skipped, so pressing Undo again is safe |

## Approaches

1. **The page works out the difference for each item, sends it to `change_tags`, and then puts the searches, filter and pin back with the commands that exist.** No new native command, and the difference per item is worked out as for a tag edit. The writer has to be made faster, which also helps bulk edit. **Selected.**
2. **A new native command that remembers the rename and takes it back under one lock.** Tags and searches would be written without a gap between them. But that gap does no harm: the app allows no other action during it, and each search is compared before it is changed. It would be a second copy of the tag writer.
3. **Rename back with the existing rename.** Wrong whenever the new name was already in use, which is the main case above.

## What the user sees

- After a rename the line below the list says "Renamed todo to open on 312 items", for a prefix group "Renamed status: to state: on 312 items", with **Undo** and a close button. **Cmd+Z / Ctrl+Z** does the same with the rules it has now. The rename dialog still shows its own result first.
- Afterwards it says "Undone: renamed todo to open on 312 items", without an Undo button.
- If items or saved searches were left out, the dialog used by the other undos lists them with the reason.
- The warning in the rename dialog no longer says that a rename can't be undone. It says that Undo below the list takes it back until the next action or until the app closes, and still recommends an export for anything beyond that.

## Rules

- **What is remembered, only in the page's memory:** for each renamed item its row ID, name, kind, metadata ID and the tags added and removed; each changed saved search with its filters before and after; the current filter before and after; and what happened to the pin.
- **Merged tags:** an item that had both names lost only the old one, so Undo adds the old one and leaves the new one.
- **Order, as in the rename:** tags first. Only when all of them are back: saved searches, the current filter, the pin.
- **Tags:** an item that is no longer there, Missing, blocked, of another kind or with another metadata ID is left out. If that is so for every item, nothing is changed at all, and the app says so. A tag that is already back is skipped. Native then checks all other items before the first write. If one changed on disk since the last scan, nothing is written, the list is read again and Undo can be pressed again.
- **Saved searches:** the old filters return only if the search still has exactly the filters the rename gave it. A deleted search is ignored. Each one is saved on its own; a failure stops there, and Undo stays for the rest.
- **Current filter:** goes back only if it is still exactly what the rename made of it.
- **Pin:** if the rename moved it, it moves back, unless the new name isn't pinned any more. If both names were pinned before, the old one is pinned again and the new one stays.
- **A rename that stopped halfway** has its own notice today, which also blocks app updates. Once its undo is finished that notice goes away, also when items had to be left out. Otherwise an item deleted outside the app would block updates until a restart.
- **Finishing such a rename** with "Preview remaining rows" adds the new items, searches and pin to the same undo. If another action took its place in between, the finished rename gets no Undo, only the line. Half an undo is harder to understand than none.
- **When it ends:** with the next rename, move, tag edit, tag rename or Delete that changed something, on success, when the line is closed, and on a library switch or removal. A tag rename that changed no item and no search leaves the line as it was.
- **Spelling:** as for tag edits, a tag that someone wrote by hand in another case returns in the app's form.
- No usage event.

## Changes

- `src-tauri/src/backend.rs`: the shared tag writer reads each sidecar once per run instead of once per item. All checks stay, and so does the comparison of the file's exact content right before it is replaced. Before the first write every sidecar is also compared with what was read, so a change during the checks still stops everything.
- `src/renameUndo.ts`, new and pure: builds the remembered rename, its texts, the plan against the current rows and searches, and what is left after a partial result. It normalizes tags with `normalizeTagName`, because JavaScript's `trim` removes one character more than native does.
- `src/useLibrary.ts`: `applyTagRename` reports the rows before and after, the searches and the pin; a new `undoTagRename` does all steps as one action.
- `src/App.tsx`: the notice and its Undo hold a tag rename, too.
- `src/components/UndoMoveDialog.tsx`, `src/components/TagRenameDialog.tsx`: the lists of what was left out, and the changed warning.
- Docs: README, `undo-tags.md`, `metadata-format.md`, backlog, manual test plan, CLAUDE.md.
- No change to the sidecar format, the content security policy or the capabilities.

## Tests

- Rust: the tag writer reads each sidecar once, counted and not timed; the existing tests for bulk edit and `change_tags` stay unchanged and pass.
- Frontend: exact and prefix; items that had both names; a new name in use before; every reason to leave an item out; a search edited, deleted or not saved; the filter changed in between; the three pin cases; a rename that stopped halfway, undone and finished; the unfinished notice goes away; another action takes the offer's place.
- In the real app on macOS: the merge case from the problem above with a saved search and a pin, one item deleted in Finder before Undo, and 4,000 items in one folder, timed again.

## Risks

- After an undo with items left out, an item that was moved outside the app keeps the new name. The dialog lists it, so it can be changed by hand.
- The speed-up touches code that every bulk edit uses. That is why its checks and tests stay as they are.

## Left out

- Undo for backup import and notes.
- Several steps, redo, and undo after a restart.

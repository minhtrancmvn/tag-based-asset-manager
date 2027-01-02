# Undo for tag edits

Status: approved by the owner on 2026-12-25, built on `feature/undo-tags`. It extends [undo-move.md](undo-move.md), which left tag edits out.

## Problem

A wrong tag on one item is quick to fix. A wrong bulk edit is not: after adding `flexi` to 40 items, of which 12 had it before, removing `flexi` from all 40 also takes it off those 12. The user would have to remember which ones they were, or restore a backup made before the edit.

## Requirements

1. The user can undo the latest tag edit, whether it was one tag on one item or a bulk edit.
2. Each item gets back exactly what the edit changed on it. A tag that an item had before stays.
3. Changes made since then by a sync client or on another computer are kept.
4. It is always visible what Undo would do before it is used.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| One undo or two | One. The latest action counts, whether it was a rename, a move or a tag edit | There is one line below the list and one shortcut. The price: after moving a file and then tagging it, the move can no longer be undone with one press |
| How many steps | Only the latest edit (several since [undo-steps.md](undo-steps.md)) | The same rule as for moves. Three tags typed one after the other are three edits, and Undo takes back the last one |
| What Undo restores | The difference the edit made, item by item, not the whole old list of tags | Tags that arrived from another computer in between are not lost |
| Confirmation | None | The line names the action, and an undone edit can be made again |
| One item can't be changed | None is changed, and the app names the item | The same rule as for moves |
| Redo | None | As for moves |

## Approaches

1. **One new native command that takes the tags to add and remove for each item.** It uses the code of the bulk edit, which already checks all items first and writes each sidecar once; only the lists become separate for each item. **Selected.**
2. **The page sorts the items into groups with the same difference and calls the existing bulk edit for each group.** No native change. But the checks no longer cover all items before the first write, one sidecar can be written several times, and a failure between two groups leaves a half-done undo.
3. **Native keeps a copy of the sidecars from before the edit and puts it back.** This would also throw away everything else that changed in those files since, notes and synced changes included.

## What the user sees

- After a tag edit the line below the list says for example "Added flexi to a.stl", "Removed old from 12 items" or "Changed the tags of 12 items", with **Undo** and a close button. It says "Changed" when tags were both added and removed. Several tags are counted: "Added 3 tags to 12 items".
- The number is that of the items that really changed. An edit that changed nothing leaves the line as it was.
- **Cmd+Z / Ctrl+Z** does the same while the line is shown, with the rules it has now: not in a text field, not with a dialog or menu open, not while the key is held.
- Afterwards the line says "Undone: added flexi to a.stl", without an Undo button. The folder, the filters and the selection stay as they are. With a tag filter on, items can appear in the list or leave it, as after any tag edit.
- If it is refused or stops halfway, the same dialog as for a move says why. After a partial result it says how many items were changed back.
- Undo is off, with the reason, while a scan or another action runs. A typed tag or note that isn't saved doesn't block it, because the rows keep their paths and the typed text stays. (Typed notes were in fact discarded until this was fixed with [undo-notes.md](undo-notes.md).)

## Rules

- **What is remembered:** for each changed item its row ID, name, kind and metadata ID after the edit, and the tags that were added to it and removed from it. These come from comparing the row before the edit with the row native returned. Only in memory, in the page.
- **What counts as a tag edit:** adding or removing a tag in the list, and the bulk edit. Tag rename, notes and backup import don't count.
- **A bulk edit that stopped halfway** can be undone for the items it did change.
- **Before it runs:** every remembered row must still be there, not Missing or blocked, with the same kind and the same metadata ID. Otherwise nothing changes, and a dialog names the item.
- **Native then checks as for any bulk edit:** the metadata of every item is as the page shows it, all targets are checked before the first write, and each sidecar is written once.
- **Already back:** a tag that is already gone or already there again is skipped. If nothing is left to change, nothing is written, and the line says it is undone.
- **After a refusal** the line stays. If only some items were changed back, it covers the rest.
- **Forgotten** on the next rename, move or tag edit, when a tag rename that wrote anything takes its place, on success, when closed, and on a library switch or removal. A saved notes edit takes its place, see [undo-notes.md](undo-notes.md). A backup import doesn't remove it; the checks decide. A Delete that moved something takes its place, see [undo-delete.md](undo-delete.md).
- **Why a tag rename ends it:** if the edit added `flexi` and `flexi` was then renamed to `bendy`, Undo would find no `flexi` and say "Undone", although the tag is still there under its new name.
- **First tag:** an item that had no entry in `.asset-tags.json` got one with its first tag. Undo leaves that entry with an empty list of tags, exactly as removing the last tag by hand does.
- **Spelling:** a tag that someone wrote by hand in another case or with spaces around it is stored in the app's form after any edit. Undo doesn't bring the old spelling back.
- No new usage event. Undo is not counted as a tag edit.

## Changes

- `src-tauri/src/backend.rs`: `change_tags(library_id, changes)`, where each change has the row ID, the expected revision and its own lists of tags to add and remove. `bulk_edit_tags` and the new command share one function. It takes the sidecar lock and calls `note_mutation` as today. Same result shape as the bulk edit.
- `src/tagUndo.ts`: builds the remembered edit from the rows before and after, its texts, and the check against the current rows. Pure, with its own tests.
- `src/useLibrary.ts`: `editTags` and `bulkEditTags` report the rows before and after to the page; a new `changeTags` for the way back.
- `src/App.tsx`: the notice and its Undo hold either a move or a tag edit.
- `src/components/UndoMoveDialog.tsx`: also shows a tag result.
- Docs: README, `undo-move.md`, `metadata-format.md`, backlog, manual test plan, CLAUDE.md.
- No change to the sidecar format, the CSP or the capabilities.

## Tests

- Rust: different lists for each item in one write; items in several folders; a stale item stops everything; a failure at the second folder reports the first; no write when nothing changes; notes and unknown fields kept.
- Frontend: single and bulk edits, items that had the tag before, a partial edit, an outside change in between, every refusal, a rename or move replacing a tag edit and the other way round.
- In the real app on macOS: the bulk case from the problem above, one tag with Cmd+Z, and an outside change to the sidecar before Undo.

## Risks

- After a tag is added in the list, the focus was in its tag box, where Cmd+Z would go to the text field and not to Undo. Tried in the real app on macOS on 2026-12-25: the box is disabled while the tag is saved and loses the focus, so the shortcut works right after adding a tag. The same on Windows on 2026-12-26.
- The line now appears after every tag edit and so replaces the hint about selecting several items most of the time.

## Left out

- Undo for backup import. Notes followed in [undo-notes.md](undo-notes.md), Delete followed in [undo-delete.md](undo-delete.md) and tag rename in [undo-rename-tag.md](undo-rename-tag.md).
- Several steps, redo, and undo after a restart.

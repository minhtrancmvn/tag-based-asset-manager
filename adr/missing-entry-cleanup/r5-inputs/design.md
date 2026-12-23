# Design: Automatic missing-entry cleanup

Status: approved by the owner on 2026-12-23. Revised the same day after consultation rounds 1 to 4 (`adr/missing-entry-cleanup/concerns.md`) and the owner's four answers. Not implemented yet.

## Problem Statement

Tags live in `.asset-tags.json` under the file's name. When a file is deleted, its entry stays behind as a Missing row that must be removed by hand, one at a time. When a file is renamed or moved outside the app, its tags stay under the old name: the old row shows as Missing and the new file is untagged.

The scanner knows only paths, so it can't tell those two cases apart. Removing every missing entry would lose the tags of every renamed file.

## Decisions by the owner

| Date | Decision |
|---|---|
| 2026-11-18 | Delete in the app also removes the entry. Files deleted outside the app lose their entries automatically. Renames and moves keep tags where possible. "Hide missing rows" and "bulk remove all missing" were declined. |
| 2026-12-23 | Recognize files by system file ID, remembered on this computer. |
| 2026-12-23 | Keep removed entries for 30 days and restore them if the file comes back. |
| 2026-12-23 | If the ID doesn't match but exactly one new untagged file has the same size, modified time and extension, move the tags to it. |
| 2026-12-23 | On drives without lasting file IDs, remove the entry after 7 days. |
| 2026-12-23, after round 1 | Safer rules: a changed extension stays Missing; a move that must create a new sidecar waits 60 s; folder entries held by the parent are never removed automatically; a missing file with a new untagged file of the same extension in its folder stays Missing. |
| 2026-12-23, after round 1 | Fix swapped and renumbered names by file ID, all together or not at all. |
| 2026-12-23, after round 1 | The status message names the first file. The Delete dialog uses the accurate text under "Texts". |

## Requirements

- [ ] **R1: Delete in the app removes the entry.** After an item reaches the Trash, its entry is dropped in the same confirmed operation, on every kind of drive. If the entry can't be written, the delete still counts as done, the message says the tags entry is left, and R3 cleans it up later if its conditions hold.
- [ ] **R2: Renames and moves inside the library keep tags.** UUID, tags, notes and unknown fields move to the new name or folder. This includes changes made while the app was closed, renames that change only letter case, swapped or renumbered names in one folder, and files moved out of a folder that was then deleted.
- [ ] **R3: Outside deletions remove the entry**, only when every condition under "When an entry may be removed" holds.
- [ ] **R4: Unsure means Missing.** Anything ambiguous stays in Needs attention, with today's Reconnect metadata and Remove missing entry actions.
- [ ] **R5: Removed entries can come back.** An entry removed under R1 or R3 is kept on this computer for 30 days and restored when its file returns.
- [ ] **R6: Two computers don't fight.** When both apply the same change to the same sidecar bytes, they write identical bytes.
- [ ] **R7: No downloads and no content reads.** File IDs come from folder listings and file attributes. Online-only files stay online-only.
- [ ] **R8: Never in the user's way.** Automatic writes start only when background refresh may run: window visible, no dialog, menu, draft or operation open.
- [ ] **R9: Visible.** The status area beside Last scan says what happened and names the first file (see "Texts").
- [ ] **R10: Existing safety rules stay.** Asset files are never touched. Malformed, blocked or unreadable sidecars are never written. Every write is atomic and checks the exact earlier bytes.

## Selected Approach

The app keeps a small "sightings" file per library in its own data folder. For each tagged item it records where the item was, what it looked like and its tags entry. After a complete scan, entries are compared with those records.

```
scan or background refresh (still read-only)
   │  rows, plus a private file ID for each item
   ▼
sightings updated in app data
   ▼
planner: move, regroup, remove, restore, or leave as Missing
   ▼
reconcile_missing: for each sidecar, check the disk again, then write
   ▼
one background refresh shows the new rows, then the status message appears
```

### Approaches considered

| | File IDs in app data (selected) | Rename events from the watcher | File contents (hash) | File IDs in the sidecar |
|---|---|---|---|---|
| App closed during the change | Works | Misses it | Works | Works |
| Cloud files | No download | No download | Downloads every tagged file | No download |
| Two computers | Each keeps its own IDs | Each sees its own events | Works | IDs differ per computer, so the sidecar would change constantly |
| Decision | Chosen | Rejected | Rejected | Rejected; it also changes the file format |

## Rules

All automatic actions need a **complete scan**: every folder listed, every sidecar read or found absent. There is one exception, the restore at the same path (see "When an entry comes back"). A sidecar that was skipped or could not be read makes the scan incomplete. System folders at the library root that users can't open don't count: `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `.DocumentRevisions-V100`, `.TemporaryItems`, `System Volume Information` and `$RECYCLE.BIN`.

### What is remembered

- **A record per entry**, by UUID: folder and name, kind, size, modified time, file ID with its volume, the full entry with unknown fields, the sidecar's `updatedAt`, when the item was first found missing or displaced, whether the item was ever seen at that place, and when the record was marked as having no sidecar. There is no "last seen" time, so a scan that finds nothing new writes nothing.
- **Known untagged files:** a 64-bit hash of each path and when it was first seen. This tells a file that just arrived from one that was always there, without storing its name. On the first scan of a library every file counts as old. A file that stays in place while its entry goes away also counts as old. When a complete scan finds a path absent, its first-seen time is forgotten, so a file that appears there later is new.
- **Copies** of removed entries: the same fields as a record, plus the removal time and when an item was first seen back at the same path.

Entries never seen present on this computer have no record, so nothing automatic happens to them.

### Keeping records correct

An entry whose UUID exists more than once gets no automatic action and its record is left alone, except for "Finishing an interrupted move".

| Situation | Record |
|---|---|
| The item is present, and the entry is where the record says | Refresh it, unless the item is displaced (see "Swapped and renumbered names") |
| The entry is somewhere else, for example because another computer moved it | Follow it only if the item there has the recorded ID, or no path has it. A path with another extension or a part that starts with a dot doesn't count. If the item is not at the new place yet, the record is marked **not seen here**: no move, regrouping or removal until the item is seen there. In every other case the sidecar arrived before the files: change nothing and do nothing. |
| The item is absent, and the entry is where the record says | Note when it was first found missing |
| The sidecar is readable but no longer holds the entry | Drop the record |
| The sidecar is gone, its folder exists, and the item is present | Keep the record for 30 days, marked, with no action. Someone removed the tags on purpose, or sync is replacing the file. |
| The sidecar is gone, its folder exists, the item is absent, and the record is not marked | Turn the record into a copy, because the files were moved out first |
| The folder itself is gone | Turn the record into a copy, unless it is marked |
| A copy's UUID is in a sidecar, and its record still exists | Drop the copy. The removal was never written, so the record stays and the removal is tried again. |
| A copy's UUID is in a sidecar, and it has no record | The entry had really gone and came back, for example because sync restored a folder. Drop the copy and make a new record. If the item is not at that place yet, the record is **not seen here** and has no first-missing time. |

The three rows about a sidecar or folder that is gone apply only if no other sidecar holds the UUID; otherwise the entry is somewhere else and the second row applies. For those three rows and for copies, sidecars whose path has a part that starts with a dot are ignored, because a sync client's cache may still hold a deleted folder's sidecar.

Cleanup keeps its own records exact. After each unit its records take their new places at once. A record is dropped only after the removal of its entry was written, so a copy and a record exist side by side while a unit is being written. The app's own Reconnect drops the record, and the next scan makes a new one from the file it was connected to. Other edits reach the record with the next scan.

If the clock is earlier than a stored time, the stored time becomes now.

### File IDs

- **Trusted on APFS and NTFS only.** Every other file system counts as a drive without lasting IDs. That includes exFAT, network shares and CloudMounter. A cloud service that has not been tested on an operating system counts as one too.
- **macOS:** the inode number, already part of the attributes the scan reads.
- **Windows:** one folder listing with `GetFileInformationByHandleEx` (`FileIdBothDirectoryInfo`), so files are not opened one by one.
- **Bound to the volume.** If the volume's identity changes, stored IDs are discarded and relearned on the next scan.
- **Judged per folder.** A folder on another volume than the library root, or inside an untested cloud folder, has no lasting IDs even if the root has.
- Checked on this Mac on 2026-12-23 for local files, OneDrive and iCloud Drive: see `docs/progress-log.md`.

### Finding a match

Both moves and restores look for a target in this order:

1. **Same ID:** exactly one path has the recorded ID and kind. For a file, the extension must be the same too, ignoring case. If the ID is found but the extension differs, nothing happens and the entry stays Missing, because programs keep the old version under a backup name.
2. **Lookalike:** only if the ID is nowhere. Exactly one new untagged file has the same size, extension and modified time to the second, and is not empty. New means first seen no earlier than 10 minutes before the entry was found missing.

A target must have no metadata of its own, not even an entry without tags. If two entries want the same target, neither gets it. A path with a part that starts with a dot is never a target and counts as no match, because sync clients keep deleted files in such folders. Entries that are themselves inside such a path get no automatic action except the same-path restore.

### When an entry is moved

1. The record matches the entry's location, and the name is absent from its folder's exact listing.
2. A target was found.
3. At least 5 s have passed since both the loss and the target were first seen. If the target folder has no sidecar yet, 60 s, because the folder's own sidecar may still be syncing.
4. A fresh check just before writing still agrees.

### Swapped and renumbered names

An item is **displaced** when its name is present but now has an ID that is recorded for another entry. An unknown ID at a known name is an ordinary save by replacing, so the tags stay with the name.

All entries linked this way form a group, including one whose old name is now free. The whole group follows its files in one write when every entry has a trusted ID found at exactly one path, every file keeps its extension, all of them are in one folder, and the last target is another member's name or a file with no metadata of its own, not even an entry without tags. The same 5 s wait applies. Otherwise nothing in the group changes and the old records are kept.

### When an entry may be removed

1. The item was seen present on this computer at the place where the entry is now.
2. The path is really absent: the system answers "not found", not "access denied" or a timeout, and no `.<name>.icloud` stand-in exists (macOS 13 and older).
3. The ID is nowhere in the library and no new lookalike exists, not even an ambiguous one.
4. No untagged file with the same extension was first seen in the same folder within 10 minutes before or after the loss. It may be the same file, edited and renamed, and Reconnect metadata still works.
5. It is not a folder entry held by the parent folder. Those stay Missing, because a folder may only be unticked in a sync client.
6. The wait is over: found missing by two complete scans at least 60 s apart if the record has an ID from the current volume, otherwise at least 7 days apart.
7. The copy is already saved. If it can't be saved, nothing is removed.

### When an entry comes back

Within 30 days, a copy is restored with its original UUID to a match found as above, or to an item that appears again at the same path. The same-path rule keeps today's behavior: a new file with the old name gets the tags. The waits are the same as for a move, counted from both the removal and the first sighting of the target.

The same-path restore also works after an incomplete scan, so one broken sidecar elsewhere doesn't stop it. It needs only that the item's own folder was listed, that the folder's sidecar was read or is absent, and that no sidecar that was read holds the UUID. If an unread sidecar does hold it, both entries are reported as duplicates. The same-path restore also applies inside paths with a part that starts with a dot, because Delete works there too.

No copy is restored while any sidecar holds its UUID, including one inside a path with a part that starts with a dot.

A restored copy becomes a record. A copy that isn't restored is deleted from disk by the first scan of that library, complete or not, that finishes 30 days or more after the removal. A copy is not deleted while an item at its old path can take the entry: every scan keeps it until the restore is written or the item is gone, because the item may have returned in time while the app was closed. Marked records are deleted by the first scan 30 days or more after they were marked. They are never restored. Entries removed by hand with Remove missing entry are not kept.

### Finishing an interrupted move

A move between folders writes the destination first, then the source. If the app stops in between, the UUID exists twice. The source entry is removed only if all of this is true on disk at that moment: exactly these two places hold the UUID, the record points to the source and its item was seen there, the source name is absent, the destination item is present and matches the record by ID or as a lookalike, and both entries have equal content. A copy is saved first. Otherwise both stay, reported as duplicates as today. No journal is needed.

### Writing

- **Identical bytes on every computer.** Automatic writes leave `updatedAt` as it was. A new sidecar takes the latest `updatedAt` among the entries written to it. All changes to one sidecar go into one write.
- **An emptied sidecar stays**, as with manual removal today.
- **Folders** normally carry their own tags in their own sidecar and need nothing.

## Locks and runs

- **Sidecar write lock (new).** Every sidecar writer takes it before the backend lock: tags, notes, bulk edit, reconnect, manual removal, rename apply, Delete and `reconcile_missing`. The update-install guard tries it too. It is held for a whole user action, but `reconcile_missing` holds it for one unit only: one sidecar, or the two sidecars of one move. A user's edit therefore waits for at most one unit.
- **Before each unit** `reconcile_missing` briefly takes the backend lock and confirms the library and its root, so no write starts after a library was removed. Then it releases that lock, repeats the disk checks, writes, and calls `note_mutation` under the backend lock before it releases the sidecar lock. Delete does the same for its sidecar writes. `remove_library` does not wait for the sidecar lock, so one unit already under way may finish.
- **Fresh checks replace a generation check.** Every fact a unit depends on is read again from disk, so an edit or settings change between plan and write doesn't make the plan useless. A plan is used only if it came from the newest applied scan and is less than 60 s old. A plan from an incomplete scan holds only restores at the same path.
- **Cancel.** A run has an ID and registers like a refresh. Opening a dialog, a manual scan, a library switch and an update stop it between units.
- **Sightings lock.** Every update is load, change and save under one short lock. It is never held during a library-volume call or together with the backend lock. Each scan takes a number when it starts. A scan's update is ignored if a newer scan was already applied, if the scan started before the last automatic sidecar write finished, or if a unit is being written. Its reply then asks for another check after 5 s.
- **Saving copies.** A copy save never goes through that rule. It counts as saved only when it is on disk. Anything else, including a refusal because the library was removed, is a failure, and the sidecar is not written. The unit counts as being written from before the copy save until its records are updated.
- **A failed unit** isn't tried again until that sidecar's bytes change or 5 minutes pass, so a read-only folder causes no loop. Only a failed copy save or a failed sidecar write counts as a failure. A fresh check that no longer agrees is skipped without a message.

## Texts

| Place | Text |
|---|---|
| Status, one item | "At 14:32: Moved tags from a.stl to b.stl." / "Removed the entry for c.stl." / "Restored tags for d.stl." |
| Status, several | "At 14:32: Moved tags for 5 items, including a.stl to b.stl." |
| Status, sidecar write failed | "Couldn't update tags in Figures. Check that the folder can be written to." For the library root, the library's name is used. |
| Status, copy save failed | "Couldn't save a copy of the tags on this computer, so those tags were not changed." |
| Delete, subtitle | "Items move to Trash / Recycle Bin." |
| Delete, if a selected item has tags or notes | "Tags and notes of the selected items are removed from this library. If you put an item back in the same place within 30 days, the app on this computer restores them. Removing this library from the app ends that." |
| Delete, if a folder is selected | "Folders include all their contents and sidecars. Tags inside a folder go with it and come back with it." |
| After Delete, entry left | "Moved to Trash / Recycle Bin. The tags entry for a.stl couldn't be removed. If it still shows as Missing, use Remove missing entry." For several: "The tags entries for a.stl and 2 more couldn't be removed. If they still show as Missing, use Remove missing entry." |
| Details of a Missing row | "The app may move or remove this entry by itself once it knows what happened to the file. On some drives that takes 7 days." |
| Remove missing entry dialog, added | "If you renamed or moved this file, cancel and wait about a minute: the app may move its tags by itself. Removing the entry here deletes its tags and notes permanently." |
| Reconnect dialog, no targets, added | "If you already tagged the renamed file, it can't be chosen here. Copy this entry's tags and notes to it by hand, then remove this entry." |
| Remove library dialog, added | "Saved copies of recently removed tags are deleted too." |
| Entry changed before Reconnect or Remove was confirmed | "This entry has changed. The list is updated." Shown only if the refresh succeeded. Otherwise the original error is shown. |

A path is shown instead of a name when the folder changed. At most two outcomes are shown in full; others are counted. Finishing an interrupted move counts as a move.

**Status rules**
- The message appears only after the follow-up refresh has applied its rows.
- A later result with changes replaces it. A result without changes leaves it.
- Order: refresh problem, draft pause, cleanup message, "checking every minute".
- It clears on a library switch, a manual scan, or the next edit or Delete the user saves.
- A failure is shown once until it changes. Every run also reports failures still waiting for their next try, and the message clears when a run reports none or a refresh has nothing waiting.
- The status text gets its own line, whose height is always reserved, so it moves neither the Rescan button nor the list. A message about a success is cut off visually if it doesn't fit; screen readers still get all of it, and a tooltip shows it. A failure message wraps instead, so it can always be read.

## Components

### Native (Rust)

- **`file_id.rs` (new).** File IDs, volume identity and whether a drive has lasting IDs.
- **`sightings.rs` (new).** The file `sightings/<sha256 of library id>.json` in app data with its own lock. Written like the saved catalog, deleted with the library. If it is damaged or unreadable it counts as empty, so nothing happens until items have been seen again.
- **`reconcile.rs` (new).** `observe` and `plan` are pure functions. `reconcile_with` applies a plan and takes the clock, sidecar writer and sightings save as parameters for tests.
- **`backend.rs` scan.** A new inner function also returns file IDs, listing completeness and sidecar states. `scan_tree_cancellable` keeps its signature as a wrapper. Nothing is added to `Asset`, and the catalog token stays the same. Scans never write to the library.
- **`reconcile_missing(library_id, run_id)` command (new).** It takes no paths or targets from the frontend. It returns a status (`done`, `nothing`, `cancelled`) and, for moves, removals, restores and failures, a count and the first item's display paths.
- **`asset_operations.rs` Delete.** After the Trash step it saves copies and drops the entries of completed items, once per sidecar, also when a later item failed.

### Frontend (TypeScript)

- `ScanResult` and `RefreshOutcome` get an optional `reconcileInMs`. Absent means nothing is waiting.
- `backgroundRefresh.ts` schedules that moment under the existing blocked, hidden and paused rules. `useLibrary` then runs `reconcile_missing` and, if anything changed, one refresh.
- A failed or rejected cleanup never shows "Couldn't check for changes" and never counts as a failed refresh.
- Reconnect and Remove missing entry get the same single recovery refresh that tag edits have when the entry changed underneath them.
- When a focused row or card, or the button in its details panel, disappears, focus moves to the nearest row or card.
- No new usage events.

### Docs

`metadata-format.md` (three rules change: "Do not delete entry automatically", "No automatic matching" and "Scans still never remove entries"), `privacy-policy.md` (the new local file and its fields, the 30-day copies, automatic writes, and what removing data does), `CLAUDE.md`, `AGENTS.md`, `README.md`, `product-backlog.md` and `manual-test-plan.md`.

## Checks before building

| ID | Question | If the answer is no |
|---|---|---|
| S1 | On OneDrive, Dropbox, iCloud Drive and CloudMounter, on macOS and Windows: does a file keep its ID after a local rename, after a rename on another computer, and after its download is removed? | That service relies on lookalike matching. If IDs change without a rename, it is treated as a drive without lasting IDs. |
| S2 | On Windows, does the folder listing return IDs for online-only files without downloading them? | Windows cloud folders are treated as drives without lasting IDs. |
| S3 | Does a scan of about 50,000 items, including updating the sightings, stay within 10% of today's time? | Stop and reconsider before building. |

S1 creates test files in a disposable folder in each cloud account and needs the owner's OK first.

## Testing

- **Planner:** a table of cases for every rule above, including two computers with the sidecar or the files arriving first, a rename that is undone, swapped and renumbered names, case-only renames, backup files, copied folders, hard links, a failed folder listing, a clock set backwards and damaged sightings.
- **Apply:** a failure or stop at each write step, a file that reappears between plan and write, and two simulated computers producing the same bytes.
- **Locks:** an edit, a rename and Delete each racing `reconcile_missing`.
- **Native:** each service on macOS and Windows, with the app open and closed, plus restore from Trash.

## Domain Agents

- **Rust:** main session (no Rust agent exists).
- **Frontend:** `typescript-frontend-engineer`.
- **Reviews:** `reviewer-concurrency`, `reviewer-silent-failures` and `reviewer-skeptical-senior`.
- **Docs:** `technical-documentation-engineer`.

## Open Questions

None block the plan. S1 to S3 decide which drives count as having lasting IDs.

## Trade-offs Accepted

- **Missing rows from before this version stay manual.** The app never saw those files present, so it can't know what happened to them.
- **Rows show as Missing for a short time.** On a watched drive a rename takes about 12 s plus three scans, or about a minute more when a new sidecar is needed. A deletion usually takes 1 to 5 minutes on drives with lasting IDs, and 7 days on others. Drives that are only checked every minute take up to a minute longer.
- **An entry that this computer removed and sync brings back** stays Missing until its file is seen here again.
- **If the app stops right after writing a removal,** before it notes that, and sync brings the entry back before the next scan, the entry can be removed again before its file arrives. A copy is kept for 30 days.
- **Tags edited just before a folder is emptied and deleted,** with no scan in between, come back as they were before that edit.
- **Moving a file out of the library counts as deleting it.** Moving it back within 30 days restores its tags.
- **A lookalike match can be wrong** if an unrelated new file has the same size, modified time and extension.
- **Recovery copies are local.** Only the computer that removed an entry can restore it.
- **A file that was edited and renamed, and also moved to another folder,** can lose its tags if its ID changed as well. A copy exists for 30 days but only the old path brings it back.
- **A deleted folder that a sync client keeps in its own cache** delays restoring its moved files until the client empties that cache, or for good if that takes more than 30 days.
- **One unreadable folder pauses cleanup for the whole library.** The folder is already listed under Needs attention. Delete still drops entries, and putting an item back in the same place still restores them.
- **Tagging a renamed file by hand before its tags arrive** leaves the old entry Missing, because the file then has metadata of its own.
- **Swaps across folders, and on drives without lasting IDs,** still leave tags with the names, as today.
- **If the sightings file is lost in the moment between the two writes of a move,** both entries stay as duplicates and must be fixed by editing a sidecar.
- **A clock set more than 30 days ahead** drops copies early.
- **Different sidecar versions can still conflict.** If two computers start from different bytes, sync may create a conflict copy. It is reported as today and never merged.
- **No on/off setting and no list of removed entries.** Neither was requested.

# Contrarian Review: Automatic missing-entry cleanup

## Verdict: BLOCK

The approach is sound and the owner's decisions can stand. As written, though, the rules allow two computers to undo each other's moves (X1), an interrupted move to delete the only entry with no recovery copy (X2), and total tag loss in an ordinary "move files out, delete the empty folder" clean-up (X3). All three can be fixed by editing the design and plan. None needs a redesign.

## Reviewed inputs

- Reviewer type: `reviewer-skeptical-senior`, contrarian lens. Read-only. No builds or tests run.
- All three hashes match the brief:
  - `adr/missing-entry-cleanup.md` 09477b32…e1edc
  - `docs/design/missing-entry-cleanup.md` 38a25e85…45604
  - `docs/design/missing-entry-cleanup-plan.md` 285e20c9…d5185
- Read in full: the three documents, `CLAUDE.md`, `docs/metadata-format.md`, `src/backgroundRefresh.ts`, and the last section of `docs/progress-log.md`.
- Read in the relevant parts, not line by line:
  - `backend.rs`: scan, merge, commit, refresh, library removal, update lock
  - `manifest.rs`: everything except part of its tests
  - `asset_operations.rs`: Delete
  - `milestone5.rs`: reconnect and manual removal
  - `catalog_cache.rs`: save path
  - `watch.rs`: coalescer, junk filter, volume info
  - `useLibrary.ts`: refresh, delete, watch
  - `tag_rename.rs`: function list and writer call sites only
- Short references below: "Design" and "Plan" with line numbers mean the two documents above. Source files are under `src-tauri/src/` or `src/`.
- Behaviour of sync clients and other programs is reasoned, not observed. Those points are marked.

## Analysis

**Premises that hold**
- Case-only renames: today's Missing test is `symlink_metadata` returning NotFound (`backend.rs:3161-3162`), which misses them on a case-insensitive disk. The plan's listing-based check is the right one.
- Swapping two names never triggers a move. But see X6: it isn't harmless.
- A save that replaces the file and finishes within 5 s is safe, because the old name is back before the fresh check.
- Trash restore on the same volume works by ID and by path.
- The T1 list covers every production `write_atomic` caller I found: `backend.rs:1718`, `manifest.rs:306` and `340`, `milestone5.rs:461` and `602`, `tag_rename.rs:1845`.

**Do the constants give the promised times?** D is the time for one full scan.

| Promise | What the scheduler gives | Verdict |
|---|---|---|
| Rename in about 15 s | 2 s quiet (`watch.rs:30`), scan, 5 s wait, scan, write, 5 s minimum gap from the last start (`backgroundRefresh.ts:5,145`), scan. About 12 s + 3D. | True only when watching works and D is about 1 s or less. Polled drives add up to 60 s. A 30 s scan gives about 100 s. |
| Deletion in 1 to 5 min | About 65 s + 3D when watched, visible and unblocked | Holds, except under X8 |
| 7 days | Measured from the first scan that found it missing, and only advances when scans run | Holds. The regular interval covers it. |

**Where simpler does the same job**
- **Drop "last seen".** No rule in the design uses it. Storing it changes the sightings file on every scan. Without it, an unchanged scan writes nothing.
- **Drop the planned-move journal.** Finish a move from facts: the source is missing, the same UUID is at a present item, and that item has the recorded file ID. Then remove the source entry. This also fixes X2, and a copied folder doesn't match because copies get new IDs.
- **Store the full entry in each record.** The saved catalog already keeps tags and notes in app data (`catalog_cache.rs:24-33`), so this adds no new kind of private data. It makes X3 fixable.

## Concerns

### X1: A record matched by UUID alone moves entries backwards, and two computers can fight
**Severity: blocking**

Records are "by UUID" (Plan 119). An entry whose item is gone gets "first missing" (Plan 136). Nothing requires the entry's current location to equal the recorded path.

1. Computer B renames `foo` to `bar`. Its app moves the entry.
2. On A the sidecar arrives before the file rename. A has entry `bar` (UUID U), file `foo`, and a record for U with path `foo` and ID X.
3. Entry `bar` is absent from the listing. X is at exactly one path, `foo`, which is now untagged. All five move conditions hold after 5 s.
4. A moves the entry back to `foo` and syncs it. B sees `foo` missing with its ID at `bar`, and moves it again.

This repeats until the file rename reaches A. If that file never syncs, it doesn't stop. The same happens after a manual Reconnect on B. With a folder move, A can write a new sidecar into the folder being moved away.

- **Needed action:** act on an entry only if its current folder and key equal the recorded path. Any other location counts as never seen until the item is present there. Also state that an entry with a duplicated UUID gets no automatic action except finishing a move. Manual repair already refuses duplicates (`milestone5.rs:217-219`, `backend.rs:3180-3183`), and a UUID-keyed record can't represent two entries.
- **Verify:** a two-computer planner test with the sidecar arriving first, for a same-folder rename, a folder move and a manual Reconnect. Expect no action. Add a copied folder with duplicate UUIDs.

### X2: Finishing an interrupted move can delete the only entry
**Severity: blocking**

The move is recorded, then the destination is written, then the source (Design 110). The next pass "recognizes the recorded move and removes the missing source entry". Plan 155 requires only that it "matches a planned move".

If the app stops, or the destination write fails, after recording but before the destination is written, the next pass removes the source. The UUID, tags and notes are then nowhere, and no recovery copy was required. The listed test covers only a stop between the two writes (Plan 178).

- **Needed action:** before removing the source, read the destination sidecar again and require the same UUID and entry there. Otherwise discard the planned move and plan again. The journal-free rule above does this by construction.
- **Verify:** stop after the sightings save and before the destination write; fail the destination write; let sync revert the destination sidecar before the next pass. The source must survive each time.

### X3: Moving files out and then deleting the old folder loses every tag
**Severity: blocking**

1. The user moves all visible files from `F` to `G` in Finder. `.asset-tags.json` is hidden, so it stays in `F`.
2. The user deletes the "empty" `F`. The app is closed, hidden, blocked, or simply hasn't finished its 12 s or more.
3. The next scan finds no sidecar for `F`. "An entry that is no longer in a readable sidecar: drop its record" (Plan 137).
4. The files in `G` are untagged. There is no Missing row, no copy and no message.

The IDs still match, but the record is dropped and never held the tags. This breaks R2, which explicitly includes changes made while the app was closed (Design 24). It isn't in the accepted trade-offs.

- **Needed action:** keep the full entry in the record. When the owning folder itself is gone after a complete scan, keep those records as recovery copies, so the ID rule restores them in `G`. If the folder still exists and only the sidecar is gone, do nothing, because sync may be replacing it.
- **Verify:** `reconcile_works_after_restart` variant: move three tagged files, delete the old folder, restart, scan. Tags appear in `G`.

### X4: A cloud rename that arrives slowly loses its tags for good
**Severity: important**

A sync client delivers a rename as delete, then create, with more than 60 s between them (large file or busy queue). At 60 s A removes the entry and saves a copy. The new file then arrives with a new ID and a new name. Restore accepts only the same ID or the same path (Design 104), so the copy never matches, although size, time and extension all do.

If A's sidecar version wins over B's, B loses the tags as well and holds no copy. The stated trade-off (Design 173) covers only files whose size or time *also* changed, so this loss is not disclosed. The planned `removed` record can't support the match either, because it stores no size or modified time (Plan 120).

- **Needed action:** store size and modified time in the copy, and allow restore to exactly one new untagged lookalike within 30 days. That is the owner's own lookalike rule applied to copies.
- **Verify:** delete at 0 s, removal at 61 s, lookalike at 120 s with a new ID. Expect a restore. Two lookalikes: no action.

### X5: An ID match can attach tags to a backup file
**Severity: important**

Programs that save by replacing keep the original, with its ID, under a backup name. Blender's `foo.blend1` works this way (from general knowledge, not tested here). The project's own check confirms that a replacing save leaves a new ID at the old path.

- **App closed:** the user saves `foo.blend`, then renames it to `dragon.blend`. The recorded ID is at exactly one path, `foo.blend1`. The tags go to the backup.
- **Slow save:** the original is renamed to a backup and writing the new file takes more than 5 s. The tags move to the backup. When the new file appears under the old name, nothing brings them back, because a moved entry isn't a removed entry.

- **Needed action:** for files, require the same extension for an ID match too. A changed extension stays Missing. This gives up automatic handling of renames such as `.jpeg` to `.jpg`, so tell the owner.
- **Verify:** planner cases for both sequences, plus a normal rename with the same extension.

### X6: Renumbering files leaves tags on the wrong file, and the scan erases the evidence
**Severity: important**

Files 1, 2 and 3 are renamed to 2, 3 and 4 while the app is closed.
- Names 2 and 3 are present, so their entries now describe different files.
- Entry 1's ID is at name 2, which has metadata, so it stays Missing.
- `observe` then "refreshes" records 2 and 3 with the new IDs (Plan 135), so the mix-up can't be detected later.

Swapped names behave the same way. The tests list this as "no action" (Plan 152), but "Anything ambiguous stays Missing" is not true here: the tags sit silently on the wrong files. The app does the same today, but R2 now promises otherwise.

- **Needed action:** choose one.
  - Handle it: if a present name now holds an ID recorded for *another* entry, treat the group as renames. An unknown new ID still means a replacing save.
  - Disclose it as an accepted limit and get the owner's agreement.
- **Verify:** planner cases for a swap, a three-file shift and a replacing save.

### X7: A folder that arrives file by file can get a competing sidecar
**Severity: important** (sync behaviour not tested)

Folder `F` is renamed to `G` on B. On A the files arrive in `G` before its `.asset-tags.json`. The entries in `F` are missing, their files are found in `G` by ID or lookalike, and `G` has no metadata yet. After 5 s A creates `G/.asset-tags.json`. When the real one arrives, the sync client has two versions of one file. The app ignores conflict copies (`backend.rs:2617-2624`, `3236`), so the complete sidecar may be the one set aside.

- **Needed action:** when a move would create a new sidecar, wait 60 s instead of 5 s and check again. Tell the owner that such moves then miss the 15 s target.
- **Verify:** simulate files at 0 s and the sidecar at 30 s; expect no write by A. Add this row to T16.

### X8: One permanently unreadable folder turns off removal for the whole library
**Severity: important**

Removal needs the whole library listed without errors (Design 96). The scanner skips only a few names (`backend.rs:3241-3248`), not `.Spotlight-V100`, `.Trashes` or `System Volume Information`. The watcher already treats the first two as junk (`watch.rs:94`). On this Mac the system's `.Spotlight-V100` is `drwx--x--- root`, so a normal user can't list it. If a library is the root of a drive with such a folder, every scan is incomplete. No entry is ever removed there, and nothing tells the user.

- **Needed action:** leave known system folders out of the completeness check, using the watcher's list plus `System Volume Information`. Don't change the rows or the token. For any other unreadable folder, say that cleanup is paused.
- **Verify:** a library root containing an unreadable `.Spotlight-V100` still removes; an unreadable ordinary folder still blocks.

### X9: Entries can follow deleted files into a client's own cache
**Severity: important** (depends on the client; not tested)

The scanner lists dot-folders. Some clients rename deleted files into a hidden folder inside the synced root, such as Dropbox's `.dropbox.cache` or Syncthing's `.stversions`. The ID survives, so a deletion looks like a move. The app writes a sidecar into that cache. After Delete in the app, restore "anywhere in the library" (Design 104) could undo the removal at once.

- **Needed action:** never move or restore an entry to a path that has a component starting with a dot. Count such a match as no match, so removal still works.
- **Verify:** planner cases for `.dropbox.cache/…/foo` for a move, a removal and a restore.

### X10: Removing folder entries held by the parent can spread to other computers
**Severity: important**

With selective sync, a user unticks folder `P/Q` on A. If `Q`'s tags are in `P`'s sidecar (legacy format), A sees `Q` as deleted. After 60 s A removes the entry and the change syncs. On B, `Q` still exists but its tags are gone, and B drops its record. Only A has a copy.

- **Needed action:** never remove legacy folder entries automatically. Still move them by ID. They are rare and can stay Missing. Note that manual removal handles only `kind == "file"`, and missing rows are always reported as files (`backend.rs:3169`), so the manual action remains available.
- **Verify:** a missing legacy folder entry stays after 60 s and after 7 days; a renamed one moves.

### X11: Edited and renamed while the app was closed: tags vanish after 60 s and can't be reached
**Severity: important**

A replacing save changes ID, size and time. A rename then changes the path. Nothing matches, so the entry is removed after 60 s. The design accepts that tags can be lost here (Design 173). But today the row stays Missing and Reconnect fixes it. Afterwards the copy exists in app data with no way to use it, because there is no list of removed entries.

- **Needed action:** apply "unsure means Missing". If a new untagged file with the same extension first appeared in the same folder in the same scan that first found the entry missing, don't remove. Reconnect then still works.
- **Verify:** one new `.stl` beside a missing `.stl` stays Missing; a plain deletion is still removed after 60 s.

### X12: A sidecar that can't be replaced may cause a retry loop on Windows
**Severity: important** (needs a Windows test)

T11 avoids a loop only by not calling `nudge()`. A write creates and deletes a temporary file in the folder even when the replace step fails (`manifest.rs:436-479`), for example on a read-only sidecar. The temporary name is filtered, but the parent folder's own change is not. The Windows watcher subscribes to last-write changes, so this can raise a signal, a refresh, `reconcileInMs` = 0, and the same failed write again.

- **Needed action:** after a failure, don't report that action as due until the sidecar's bytes change or a regular interval passes.
- **Verify:** on Windows, a read-only sidecar with one pending removal. Count write attempts over 5 minutes.

### X13: Smaller gaps in the rules
**Severity: minor**

- **Copies are never used up.** Nothing says a copy is deleted after a restore, a failed removal write, or when its UUID is live again. A later manual removal could then be undone by an old copy. Drop the copy when its UUID is in a sidecar.
- **The 60 s wait should depend on the record, not only the drive.** After a volume change the IDs are dropped but the records remain (Plan 121). Use 60 s only if this record has an ID from the current volume, otherwise 7 days.
- **`updatedAt` for new sidecars.** `Manifest::empty()` uses the current time (`manifest.rs:125`), so a restore into a new sidecar differs between computers. Moves from two source folders into one new sidecar depend on order. Store the value in the copy and fix the order.
- **Generation.** `commit_scan` itself calls `note_mutation` (`backend.rs:431`). The plan must take its generation under the lock after the commit, or every plan from a committed scan is rejected.
- **Order of saves.** Two scans can finish `observe` out of order after the lock is released. Use the sequence check that `catalog_cache.rs:78-83` already has.
- **Delete.** Today `note_mutation` runs before the new sidecar write would happen (`asset_operations.rs:302`). Call it again after the write.
- **Clock jumps.** One load with a clock far in the future drops all copies. Don't erase them on load alone; expire them only after a complete scan at a plausible time.
- **Verify:** one test for each item.

## Recommendation

1. **Before Wave 1,** revise the design and plan for X1, X2 and X3, then re-hash and consult again. Prefer the simpler form: records hold location, UUID and the full entry; no "last seen"; no planned-move journal.
2. **In the same revision,** add the rules and test cases for X4, X5, X7 to X12. They are mostly single conditions in the planner.
3. **Ask the owner about** the changes that touch what they were promised:
   - X5: a changed extension stays Missing.
   - X6: handle renumbering, or accept the limit.
   - X7: 60 s when a new sidecar must be created.
   - X10: legacy folder entries stay Missing.
   - X11: a likely edited-and-renamed file stays Missing.
4. **Restate success criterion 1** as "about 12 s plus three scans on a watched drive".
5. **T1 and T2 can stay as planned.** None of these concerns changes the lock or the file ID reader. T4 to T9 are affected, and T3 only if system folders are excluded there (X8).

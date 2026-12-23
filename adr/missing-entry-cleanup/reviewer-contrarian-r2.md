# Contrarian Review: Automatic missing-entry cleanup (round 2)

## Verdict: BLOCK

The revision fixes most of round 1, and the approach still needs no redesign. Three rules can still lose tags in ordinary sequences (X14, X15, X16). Each is fixed by a small change to the design text plus named tests.

## Reviewed inputs

- Reviewer type: `reviewer-skeptical-senior`, contrarian lens. Read-only. No files changed, no builds or tests run.
- W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`
- All three hashes match the brief:
  - `W/adr/missing-entry-cleanup.md` 8558b456…0817a57
  - `W/docs/design/missing-entry-cleanup.md` 1c5ce1af…287051
  - `W/docs/design/missing-entry-cleanup-plan.md` 744a3a89…c5521
- Also read: `W/docs/metadata-format.md`, `CLAUDE.md` (the copy loaded in my context), `reviewer-contrarian-r1.md`, `concerns.md`.
- Code checked in parts under `W/src-tauri/src`:
  - Scan merge and missing rows in `backend.rs`: confirmed that missing rows come from `symlink_metadata` NotFound and are reported as files.
  - Delete in `asset_operations.rs`.
  - Edit, rename, Delete, reconnect and manual removal commands are async.
  - No code sets a hidden attribute on the sidecar.
- Not checked: the plan's claims about the silent skip in the merge and the two Reconnect message endings. Sync client behaviour is reasoned, not observed.
- "Design N" means line N of the design document.

## Analysis

### X1 to X13

| ID | Result | Where, and what remains |
|---|---|---|
| X1 | Partly | Design 82 and 122 stop the move ping-pong. The "or the recorded ID is nowhere" branch still lets one computer remove the entry the other just moved. See X14. |
| X2 | Resolved | Design 138: no journal, destination checked on disk with equal content, copy first. |
| X3 | Partly | Design 71 and 86 cover the normal case. The "no sidecar" mark switches the fix off in one order of events. See X16. |
| X4 | Resolved for its sequence | Design 101 to 103 and 132. The "had a record counts as old" rule defeats lookalikes in another sequence. See X15. |
| X5 | Resolved | Design 102, same extension required. |
| X6 | Resolved | Design 116 to 118. One wording gap, see X20. |
| X7 | Partly | Design 111 covers moves. A restore from a vanished-folder copy can skip the 60 s. See X17. |
| X8 | Resolved | Design 65. |
| X9 | Resolved for targets | Design 105. Sidecars inside dot folders are still read, see X22. |
| X10 | Resolved | Design 126, plan T6b "legacy folder entry never". |
| X11 | Partly | Design 125 covers a new name. It fails when the new name was seen or recorded before. See X15. |
| X12 | Resolved | Design 153, plan T7. The Windows row is in T13. |
| X13 | Resolved | Design 134, 142, 152. A narrow copy race remains, see X19. |

### What holds

- Swaps and renumbering across two computers do not ping-pong. With the sidecar first, the records no longer match the locations, so nothing moves. With the files first, both computers write the same bytes.
- Interrupted moves are safe in every order I tried.
- The lock order and per-unit cancel are buildable.

## Concerns

### X14: A record that follows a sidecar to an absent item then counts as "seen present", and the entry is removed
**Severity: blocking**

Design 82 follows the entry when "the recorded ID is nowhere in the library". Design 83 then notes it missing, and Design 122 only asks that the item was seen present and that the record matches. Nothing asks that it was seen at that location.

1. On computer B the user edits `dragon.3mf` and saves it as `dragon_v2.3mf`, then Reconnects the tags. B's app can also move them itself after a plain rename.
2. On A the small sidecar arrives in seconds. The old file's delete arrives too. The large new file takes several minutes.
3. On A, ID X is nowhere, so the record follows to `dragon_v2.3mf`. That item is absent. No new untagged file exists yet.
4. After 60 s A removes the entry. The removal syncs to B, where the file is present. B drops its record and holds no copy.

The only copy is on A. It comes back if A's app scans that library after the file arrives and within 30 days. If A is closed longer, or the user retags on B first (the target then has metadata), the tags are lost. This also contradicts ADR decision 2 ("If the sidecar changed before the files arrived, nothing happens"). On drives without lasting IDs there is no recorded ID, so this branch is always taken.

- **Needed action:** when a record follows an entry to a new location, mark it "not yet seen here" unless the item is present there. Such a record gets no removal, move or regroup until the item is seen at that location.
- **Verify:** planner case: sidecar renamed, old file gone, new file not arrived, run at 61 s and at 8 days. Expect no action. Then the file arrives and the record refreshes.

### X15: A path that once had a record, or was once seen, is never "new" again, so undoing a rename loses the tags
**Severity: blocking**

Design 70: "A path that already had a record counts as old." Lookalikes need a new file (Design 103).

1. On a drive without lasting IDs (exFAT, network share, CloudMounter, or any untested cloud root, which includes Dropbox and all Windows clouds) the user renames `foo.stl` to `bar.stl`. The app moves the entry.
2. The user presses Cmd+Z, or renames it back later.
3. `foo.stl` is "old" because it had a record. It is not a lookalike, and it does not trigger removal condition 4 (Design 125).
4. The entry under `bar.stl` is removed after 7 days (60 s on a lasting-ID drive where a sync client delivers the rename as delete plus create). The copy never matches `foo.stl`, because it is neither a lookalike nor "the same path". After 30 days the tags are gone.

The same rule breaks condition 4 for edit-and-rename onto a previously used name, such as re-exporting to `part_v2.stl` after an earlier one was deleted. The design also does not say whether a path's first-seen time is dropped when the path disappears. If it is kept, the same failure happens with names that were never tagged.

- **Needed action:** state that the first-seen time is forgotten when a complete scan finds the path absent, so a path that reappears is new. "Had a record counts as old" should apply only to a path that has stayed present.
- **Verify:** planner cases on a no-ID drive: rename and rename back (tags follow); edit-and-rename onto a previously seen name (entry stays Missing).

### X16: If the sidecar disappears before its folder, moved files never get their tags
**Severity: blocking**

Design 85 marks the record "with no action" when the sidecar is gone but the folder exists. Design 86 then refuses to make a copy for a marked record.

1. The user moves the files from `F` to `G` while the app is closed. On Windows `.asset-tags.json` is a visible file, because nothing hides it.
2. The user deletes the leftover `.asset-tags.json`, sees an empty folder, and the app scans (the watcher reacts within seconds).
3. The records are marked. The user deletes `F`.
4. No copy is made and no action is ever taken, although the app holds the full entry and the file IDs. There is no Missing row and no message.

A sync client that deletes a folder's sidecar before the folder gives the same result if a scan lands in between. This breaks R2's promise for "files moved out of a folder that was then deleted". The owner was not told.

- **Needed action:** apply the mark only when the item was still present at its recorded place at the time the sidecar vanished, which is the case of deliberate untagging or sync replacing the file. If the item was already gone, treat the record like a vanished folder, or at least let the same-ID rule move it.
- **Verify:** `reconcile_observe_` case: files moved out, sidecar deleted, scan, folder deleted, scan. Tags appear in `G`. Keep the existing case where the sidecar is deleted while files are present.

### X17: A restore from a vanished-folder copy can write a new sidecar immediately
**Severity: important**

Design 132 counts restore waits "from when the target was first seen". Moves count from both the loss and the target (Design 111). A folder renamed on another computer may deliver the files into `G` slowly, then delete `F`, then deliver `G`'s sidecar. The targets were first seen more than 60 s ago, so A writes `G/.asset-tags.json` at once and competes with the real one. This is X7 again.

- **Needed action:** count restore waits from both the copy's creation and the target's first sighting.
- **Verify:** files at 0 s, folder `F` gone at 90 s, no write before 150 s.

### X18: A record is stuck for good when the old file ID survives somewhere
**Severity: important**

Design 82 does not follow an entry if the item has a different ID and the recorded ID still exists anywhere. After a save-by-replace and rename, the old ID lives on in `foo.blend1`. The user Reconnects, as the app advises. The record never follows, so that entry gets no automatic action again: the next outside rename leaves a Missing row with no explanation. A Reconnect done in this app, not another computer, causes it. No tags are lost.

- **Needed action:** update the record directly when this app's own Reconnect or rename writes. Also treat a recorded ID that now sits at a different extension or inside a dot path as "nowhere" for this follow test, as Design 105 does for targets.
- **Verify:** Reconnect with `.blend1` present, then rename. The tags follow.

### X19: A scan can drop a removal copy before the removal is written
**Severity: minor**

The copy is saved, then the sidecar is written, then `mark_written()`. A manual scan (it does not take the sidecar lock) that observes in between still sees the UUID live, and Design 134 drops the copy. The window is small, but it breaks "if the copy can't be saved, nothing is removed".

- **Needed action:** call `mark_written()` before saving the copy and again after the write, or ignore observations while a unit is in flight.
- **Verify:** hold the writer, run `observe` from a scan started earlier, then finish. The copy survives.

### X20: "Untagged file" in the group rule must mean "no entry"
**Severity: minor**

Design 118 lets the last target be "an untagged file". A file with an empty-tag entry holding notes, or a name that had a stale Missing entry and now has a file, must not be overwritten. Design 105 already says "no metadata of its own". Use the same words.

- **Verify:** renumbering into a name that already has a notes-only entry. Nothing changes.

### X21: Lasting IDs are judged at the library root only
**Severity: minor**

A library that contains a mounted exFAT or network volume, or a Dropbox folder, would trust IDs there that the design says are not lasting.

- **Needed action:** judge per folder volume, or treat anything on another volume than the root as having no lasting IDs.
- **Verify:** one `file_id_not_trusted_on` case.

### X22: Sidecars inside dot folders count as holding the UUID
**Severity: minor**

A deleted folder kept in a readable client cache keeps its sidecar. The UUID is then not "nowhere", so moved-out files are never followed and no copy is made.

- **Needed action:** for "where is this UUID", ignore sidecars under a dot path.
- **Verify:** moved files follow when the old folder sits in a dot folder.

## Recommendation

1. Fix X14, X15 and X16 in the design and add their planner cases to T5, T6a and T6b. Each is one or two sentences.
2. In the same edit, fix X17 and X18, and pick up X19 to X22 as test cases.
3. Re-hash and have the changes checked. No new owner decision is needed: all three blocking fixes restore behaviour the owner was already promised.
4. T1 and T2 are not affected by any of these concerns.

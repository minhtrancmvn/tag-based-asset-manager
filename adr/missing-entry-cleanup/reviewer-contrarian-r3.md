# Contrarian Review: Automatic missing-entry cleanup (round 3)

## Verdict: BLOCK

One rule added after round 2 can still make the app remove entries for files that are only late to arrive (X23). One sentence also contradicts the U11 fix (X24). Both are small text changes with one test each. The approach needs no redesign and no new owner decision.

## Reviewed inputs

- Reviewer type: `reviewer-skeptical-senior`, contrarian lens. Read-only. No files changed, no builds or tests run, no agents spawned.
- W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`
- All three hashes match the brief:
  - `W/adr/missing-entry-cleanup.md` 7e178c5a…8e46c2
  - `W/docs/design/missing-entry-cleanup.md` 487e5ae6…2db2
  - `W/docs/design/missing-entry-cleanup-plan.md` 37b707fc…faec9
- Also read: `W/docs/metadata-format.md`, `CLAUDE.md` (the copy in my context), `reviewer-contrarian-r2.md`, the first part of `reviewer-contrarian-r1.md`, `concerns.md`, and the diff of the design against `r2-inputs/design.md`. I did not diff the plan or the ADR.
- No source code was re-checked this round. Sync client behaviour is reasoned, not observed.
- "Design N" means line N of the design.

## Analysis

### X14 to X22

| ID | Result | Where, and what remains |
|---|---|---|
| X14 | Partly | Design 82 and 129 fix the original sequence through the new "not seen here" mark. The same harm comes back through Design 88, where a copy turns back into a record that already counts as seen. See X23. |
| X15 | Resolved | Design 70 forgets absent paths, so an undone rename sees the old name as new. |
| X16 | Resolved | Design 85 to 87. The mark applies only while the item was present. |
| X17 | Resolved | Design 139. Waits count from both the removal and the first sighting. |
| X18 | Resolved | Design 82 (other extension and dot paths don't count) and 92 (Reconnect drops the record). |
| X19 | Resolved | Design 163 and 164, plan T4. Scans are ignored during a unit and copy saves skip the sequence rule. |
| X20 | Resolved | Design 125 says "no metadata of its own, not even an entry without tags". |
| X21 | Resolved | Design 102 and plan T2 judge each folder. |
| X22 | Resolved | Design 90 and 143. The delayed restore is listed as a trade-off (Design 255). |

### The other round 2 changes

- **Forgetting absent paths** only happens after a complete scan. The effects I found are on the safe side: more files count as new, which keeps entries Missing under removal condition 4, or lets a true copy of the same file (same size, time and extension) match.
- **Copies when the sidecar vanished after the files:** the case X16 asked for works. A selective-sync folder left empty also produces copies, but nothing is written and the sidecar still holds the entries elsewhere.
- **Restore at the same path after an incomplete scan:** the conditions in Design 141 are sound, but Design 161 blocks the rule from running. See X24.
- **Per-folder lasting IDs:** nothing new that loses tags.

## Concerns

### X23: A copy that turns back into a record counts as "seen here", so the app removes it again before the files arrive
**Severity: blocking**

Design 88 turns a copy back into a record when its UUID is in a sidecar again. A copy carries the same fields as a record (Design 71), including "seen at that place" and "first found missing". The new record therefore passes removal condition 1 (Design 129) although the file is not there now.

1. A tagged folder in a cloud library is deleted by mistake, on computer B or on the web. On A the folder disappears and A's app turns the records into copies (Design 87).
2. The user restores the folder from the cloud recycle bin.
3. On A the small sidecar arrives first. The large model files take several minutes.
4. A sees the UUIDs again and turns the copies back into records. The items are absent, and the records count as seen at that place.
5. After the 60 s wait, or at once if the old "first found missing" time is kept, A removes the entries. The removal syncs to B, where the files are present. B drops its records and holds no copy.

The only copy is now on A. It comes back only if A's app scans this library after the files arrive and within 30 days. If A is closed, or the user retags on B first, the tags and notes are lost. This is the harm X14 described, and it contradicts ADR decision 2. The same happens with any sync that puts back an entry A had removed. The planned test "copy becomes a record again when its UUID is live" would pass with this defect.

- **Needed action:** split the two cases in Design 88. If a record for the UUID still exists (the removal write failed, or the app stopped before it), drop the copy and keep the record, so the retry still works. If no record exists, the entry really left the sidecar: make the new record **not seen here** unless the item is present at that place, and clear "first found missing".
- **Verify:** `reconcile_plan_` case: folder gone, copies made, sidecar returns without files, run at 61 s and at 8 days, expect no action. Then the files arrive and the records refresh. Keep a second case where a failed removal write is retried.

### X24: "A plan is used only if it came from the newest complete scan" blocks the restore after an incomplete scan
**Severity: important**

Design 161 (repeated in plan T7) requires a plan from the newest complete scan that is less than 60 s old. Design 141 says the same-path restore works after an incomplete scan. While one sidecar stays broken, there is no recent complete scan, so no restore can run. The pure planner tests in T6a would pass while the app never applies the plan. If the broken sidecar stays for 30 days, the copy expires and the tags are gone. This undoes the U11 fix.

- **Needed action:** say "the newest scan", and that a plan from an incomplete scan holds only same-path restores.
- **Verify:** `reconcile_apply_` case: broken sidecar elsewhere, removed file returns, run the command, the entry is written.

### X25: The app's tag, notes, bulk, rename and Delete writes don't update records
**Severity: minor**

Design 92 says "The app's own writes keep records exact", but only names cleanup units and Reconnect. Plan T9 (Delete) calls no `finish_unit` either. A vanished-folder copy is built from the record, so if the user edits tags, quits before the next refresh, then moves the files out and deletes the folder, the restore brings back the old tags. The window is small because a refresh normally follows the sidecar write.

- **Needed action:** either update the record's entry after those writes, or narrow the sentence and list the gap as a trade-off.
- **Verify:** one case that edits, then removes the folder without a scan in between, or the trade-off line.

### X26: The "folder gone" and "sidecar gone" rows no longer say the UUID must be nowhere
**Severity: minor**

The old "folder itself is gone" row required "and the UUID is nowhere in the library". Design 86 and 87 dropped it, so an ordinary folder rename matches both Design 82 (follow) and Design 87 (make a copy).

- **Needed action:** state that Design 85 to 87 apply only when no sidecar outside dot paths holds the UUID.
- **Verify:** the existing "folder moved with its own sidecar" case should also assert that no copy is made.

## Recommendation

1. Fix X23 in Design 88 and add its two cases to T5 and T6a.
2. Fix X24 in Design 161 and plan T7, and add the apply test.
3. Pick up X25 and X26 as one-line clarifications in the same edit.
4. Re-hash and check only these changes. T1 to T4 are not affected by any of these concerns.

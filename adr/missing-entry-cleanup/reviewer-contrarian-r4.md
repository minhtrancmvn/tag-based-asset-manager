# Contrarian Review: Automatic missing-entry cleanup (round 4)

## Verdict: NEEDS_CHANGES

X23 to X26 are fixed or accepted. One rule added in round 3 (restore instead of expiring on day 30 or later) is not carried into the plan. Built as the plan says, the scan deletes the copy before the planner can restore it (X27). The fix is a few lines and one test.

## Reviewed inputs

- Reviewer type: `reviewer-skeptical-senior`, contrarian lens. Read-only. No files changed, no builds or tests run, no agents spawned.
- W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`
- All three hashes match the brief:
  - `W/adr/missing-entry-cleanup.md` d7288581…f6286739 (full value matches the brief)
  - `W/docs/design/missing-entry-cleanup.md` 1c1e41bc…d1d09
  - `W/docs/design/missing-entry-cleanup-plan.md` 74c2b2e7…44b3
- Also read: `reviewer-contrarian-r3.md`, `concerns.md`, `W/docs/metadata-format.md`, `CLAUDE.md` (copy in my context), and the diffs of all three documents against `r3-inputs/`. I did not reread the r1 and r2 reports.
- No source code was checked. Sequences are reasoned from the documents.

## Analysis

### X23 to X26

| ID | Result | Where and why |
|---|---|---|
| X23 | Resolved | Design 88 and 89 split the two cases. A copy with no record now gives a "not seen here" record with no first-missing time. So a folder whose sidecar returns before its files is left alone. Plan T5 and T6a (at 61 s and 8 days) name the tests. A narrow crash case remains (X29, minor). |
| X24 | Resolved | Design 162 and plan T7 (line 192) say "newest applied scan", with only same-path restores from an incomplete scan. T7 has the apply test. |
| X25 | Resolved as accepted | Design 93 is narrowed and design 253 lists the trade-off. |
| X26 | Resolved | Design 91 limits the three "gone" rows to UUIDs held by no other sidecar. T5 adds "folder moved with its own sidecar makes no copy". |

### The other round 3 changes

- **Records kept until the removal is written.** Crash after save copy and before the sidecar write: copy and record both exist and the UUID is live, so design 88 drops the copy and the removal is retried. Safe. Crash after the sidecar write and before `finish_unit`: the next complete scan sees that the sidecar no longer holds the entry, drops the record and keeps the copy. Safe unless the entry comes back before that scan (X29).
- **Restore write, then crash before `finish_unit`.** Design 89 makes a normal record if the item is present, else "not seen here". Safe.
- **Move between folders, stopped between the two writes.** The duplicate-UUID rule and "Finishing an interrupted move" still apply. A crash after its copy save falls under design 88. Safe.
- **Dot paths.** Ignoring them for copies (design 91) while still blocking a restore on them (design 146 area) is consistent: the worst result is a delayed restore, which is already listed.
- **Plans from incomplete scans.** Only same-path restores, and they need the item's folder and sidecar to have been read. I found no new way to lose tags.
- **Day-30 restore.** See X27 and X28.

## Concerns

### X27: The plan expires the copy before the day-30 restore can run

**Severity: important**

Design 146 says that if the first scan after 30 days finds an item at the old path, the copy is restored instead of deleted. Plan T8 runs `observe` and then `plan`. Plan T5 (line 153) tells the implementer that `observe` expires old copies, including on incomplete scans, with no exception. The exception is tested only in the pure planner (T6a line 169, "Item found at the old path on day 31 yes"). That test passes because it hands `plan` a copy that `observe` would already have removed. T5's own expiry test has no item at the old path.

Sequence:

1. The app removes the entry for `a.stl`.
2. The user puts the file back on day 3 while the app is closed.
3. The app is next opened on day 31.
4. The first scan's `observe` deletes the copy. The planner has nothing to restore.

The tags and notes are permanently lost, in exactly the case design 146 was added to save. The restore also waits 5 s or 60 s after the first sighting, so later scans must keep the copy too, not only "the first scan".

- **Needed action:** say in T5 (and in the design sentence) that expiry skips a copy while an item at its old path can take the entry, on every scan until the restore is written or the item goes away.
- **Verify:** a `reconcile_observe_` case with a day-31 copy and an item at the old path, where the copy survives two scans 60 s apart and `plan` then restores it. One apply or T8 case that goes through the real scan and run would be better still.

### X28: "Marked records are deleted by the same rule" can be read as restoring them

**Severity: minor**

"The same rule" (design 146) now includes "restore instead if an item is at the old path". A marked record is one whose sidecar vanished while the file was present, which the design treats as someone removing the tags on purpose. Restoring it would undo that. Also, the record fields (design, "What is remembered") hold no time for when the mark was set, so "after 30 days" has no start.

- **Needed action:** say marked records are deleted and never restored, and that the record stores when it was marked.
- **Verify:** the planned T5 31-day case also asserts that no restore is planned with the file present.

### X29: A crash before `finish_unit`, then a synced-back entry, removes it again at once

**Severity: minor**

The app writes a removal and stops before `finish_unit`. Before any complete scan, sync puts the entry back (for example, another computer restored the file and its entry, and the sidecar arrives before the file). Design 88 sees copy plus record, treats it as "never written", and keeps the record with its old first-missing time. The entry is removed again without waiting for the file. This is the X23 harm, but it needs a crash (or a failed sightings save) in a very short window. A new copy is saved first.

- **Needed action:** list it as a trade-off, or clear the first-missing time in design 88 so the normal wait starts again (this narrows the window but does not close it).
- **Verify:** the trade-off line, or one T5 case.

### X30: A failed Delete write with no record is not cleaned up later

**Severity: minor**

R1 says that if the entry can't be written, R3 cleans it up later. If Delete saved a copy, the write failed and no record existed (for example, the item was tagged and deleted before a scan recorded it), design 89 makes a "not seen here" record. The file is in the Trash, so it is never removed automatically. Nothing is lost, and the Delete message already points to Remove missing entry.

- **Needed action:** none required. Optionally soften the R1 sentence.
- **Verify:** none.

## Recommendation

1. Fix X27 in plan T5 and design 146, and add its observe case.
2. Pick up X28 and X29 as one-line clarifications in the same edit.
3. Re-hash and check only these changes. T1 to T4 are not affected. No redesign and no new owner decision is needed.

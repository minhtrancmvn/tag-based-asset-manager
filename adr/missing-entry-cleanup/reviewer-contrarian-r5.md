# Contrarian Review: Automatic missing-entry cleanup (round 5)

## Verdict: PROCEED

X27, X28 and X30 are resolved. X29 is accepted as a listed trade-off, and I agree. No blocking or important concern remains. One minor point is below.

## Reviewed inputs

- Reviewer type: `reviewer-skeptical-senior`, contrarian lens. Read-only. No files changed, no builds or tests run, no agents spawned.
- W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`
- All three hashes match:
  - `W/adr/missing-entry-cleanup.md` 952e7fa8…9208
  - `W/docs/design/missing-entry-cleanup.md` ae0e62e8…92ae
  - `W/docs/design/missing-entry-cleanup-plan.md` c6e9acc7…b4f9
- Read again: every changed passage in the diff of all three documents against `adr/missing-entry-cleanup/r4-inputs/`, and the X27 to X30, U22, U23, M19 and M20 rows of `concerns.md`.
- Carried over from round 4, not reread: all unchanged text, `metadata-format.md`, `CLAUDE.md`, and the X23 to X26 check.
- No source code was checked.

## Analysis

### X27 to X30

| ID | Result | Where and why |
|---|---|---|
| X27 | Resolved | Design 146 keeps a copy on every scan while an item at its old path can take the entry. Plan T5 (line 153) says the same for `observe`. Line 154 tests survival across two scans and then the restore. T8 (line 227) adds `reconcile_late_return_on_day_31_is_restored` with real scans and a run. |
| X28 | Resolved | Design 146 says marked records are deleted 30 days after they were marked and are never restored. Design 69 stores that time. The T5 case checks that no restore is planned with the file present. |
| X29 | Accepted, agreed | Design 253 lists it. The reason holds: restarting the wait would delay every failed removal by another 7 days on drives without lasting IDs. It needs a stop in a very short window plus a sync before the next scan, and a copy is kept. |
| X30 | Resolved | Design 26 (R1) now says "if its conditions hold". |

### Other changes (U22, U23, M19, M20)

I found no new way to lose or misplace tags.

- **Copy kept past 30 days.** It lasts only while a restore is possible, and ends when the restore is written or the item goes away. Restoring to a file of the same name is the same-path rule the design already had.
- **Dot paths (design 113).** The text now names the same-path restore as the exception, which matches design 142.
- **Failure text wraps, privacy sentence, T8 waiting-failure test.** None of these changes what is written or removed.

## Concerns

### X31: A copy can still expire if its folder or tag file can't be read on the first scan after day 30

**Severity: minor**

Design 146 keeps the copy only while an item at the old path "can take the entry". The file may be back in time, but on the first scan after day 30 the folder is unreadable or its sidecar is blocked or not downloaded. The app then can't show that the item can take the entry, so an implementer may delete the copy. This needs the app to be closed from before the file returned until after day 30, plus a read problem at that moment.

- **Needed action:** optional. Say that a copy is also kept while its old folder or sidecar could not be read, or list this as a trade-off.
- **Verify:** one `reconcile_observe_` case with a day-31 copy and a blocked sidecar at the old folder.

## Recommendation

Proceed to Wave 1. X31 can be settled as a one-line note during T5, and does not need another review round.

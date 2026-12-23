# User Advocate Review: Automatic missing-entry cleanup (round 3)

## Verdict: PROCEED

## Reviewed inputs

W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`

Reviewer type: `ui-design-engineer`, acting as independent User Advocate. Read-only. I modified no file, ran no build or test, and spawned no agents. There is no feature code yet, so screen-reader, layout and native behavior are inferred from the documents and current source.

Hashes verified and matching:
- `W/adr/missing-entry-cleanup.md` 7e178c5aa94320060c5361233dcfedca76719a580ac53cb348f3cca44a8e46c2
- `W/docs/design/missing-entry-cleanup.md` 487e5ae66070ad77be766f78a78f4e3bae9bfff4f04be72539a8ec59ac762db2
- `W/docs/design/missing-entry-cleanup-plan.md` 37b707fca24eb066a81b2c9f73bbef7ec01586ebbf62ade6769bd031b09faec9

Evidence inspected: ADR, design, plan, `concerns.md`, my round 2 report and `docs/privacy-policy.md` in full; the design diff against `r2-inputs/design.md`; `DeleteAssetsDialog.tsx`, `RemoveMissingEntryDialog.tsx`, `RemoveLibraryDialog.tsx`, `RecoveryDialog.tsx`; relevant parts of `App.tsx`, `useLibrary.ts`, `milestone5.rs`, `asset_operations.rs`, `backend.rs`.

## Analysis

The round 2 changes hold up. The claims about existing code that I checked are correct. Missing rows are always kind `file` (`backend.rs:3169`), so "use Remove missing entry" also works for a folder entry held by the parent. The two stale endings match `MissingRepair::before()`. The new texts are hedged where the behavior is uncertain.

| Round 2 | Result | Line and notes |
|---|---|---|
| U11 Delete promise breaks after an incomplete scan | Partly | The rule is fixed at design line 141, with line 65 naming the exception, and tests in T6a and T9. Line 161 still says a plan is used only if it came from the newest complete scan, which contradicts it. See U17. |
| U12 privacy sentence not true | Resolved for copies | Design line 145; plan line 327 also names folders and tag files that disappear. A related gap for marked records is U18. |
| U13 failure text blames the wrong thing | Resolved | Design lines 165, 173, 174 and 192; T7 and T11b. |
| U14 Reconnect hint | Resolved | Design line 181, with notes, and only for a file already tagged. |
| U15 "until the app can remove it" | Resolved | Design line 178, with a count for several items. |
| U16 small gaps | Resolved | Stale text at line 183 (only after a successful refresh); interrupted move at line 185; reserved height at line 193; folder sentence shown once at plan line 314. |

## Concerns

No blocking or important concern. Five minor ones.

### U17 (minor): Line 161 would stop the restore that the Delete dialog promises
- **Scenario:** one broken tag file sits in another folder, so no scan is complete. The person deletes `a.stl` and uses Put Back. Line 141 and T6a plan the restore. Line 161 ("A plan is used only if it came from the newest complete scan") tells T7 to reject that plan, so the file stays untagged.
- **Action:** change line 161 to say that a plan from an incomplete scan is used for same-path restores only, or "the newest applied scan".
- **Verify:** the T9 case "restore after the file returns, also with a broken sidecar in another folder" must run through `reconcile_with`, not only the pure planner. Add the same case to `reconcile_apply_`.

### U18 (minor): Tags kept after a tag file disappears may outlive 30 days
- **Scenario:** a library has one permission-denied folder. The person deletes an `.asset-tags.json` to remove its tags while the files stay. The app keeps a marked record with names, tags and notes "for 30 days" (design line 85). A marked record is not a "copy", and an incomplete scan expires only copies (design line 145, plan line 153). The planned policy sentence (plan line 327) covers this case and says older ones are deleted the next time the app scans.
- **Action:** say that any scan also drops marked records older than 30 days.
- **Verify:** a `reconcile_observe_` case: marked record, 31 days, incomplete scan, gone from disk.

### U19 (minor): The restore promise has two small exceptions
- **Scenario 1:** the person deletes a file, uses Put Back the same day, then does not open that library for over 30 days (app closed, or another library active, since only the active one is watched). The first scan expires the copy (line 145) and the file is untagged, although it was put back in time. Today the tags would still be there. The same can happen on day 29, because the 5 s wait (line 139) pushes the restore past day 30.
- **Scenario 2:** line 112 says entries inside a path with a part that starts with a dot get no automatic action. Delete still drops their entries, and the scanner lists such files, so the dialog's promise (line 176) may not hold for them.
- **Action:** before expiring a copy, restore it if an eligible item is at its old path in that scan. State whether same-path restore applies to dot paths (it should, for items the person deleted in the app). Neither changes the owner's text.
- **Verify:** `reconcile_plan_` cases for "item present at the old path on day 31" and for delete and put back inside a dot folder.

### U20 (minor): "Nothing was changed" and stale failure messages
- **Scenario 1:** one run moves tags for `a.stl` and then fails to save a copy for a removal. The status shows the move and also "so nothing was changed" (line 174).
- **Scenario 2:** a write fails, then the person fixes the cause by putting the file back. Nothing is due, so no run happens, and "the message clears when a run reports none" (line 192) never fires. It stays until a manual scan, a library switch, or a saved edit or Delete.
- **Action:** use "so those tags were not changed". Also clear a failure when a later complete scan has nothing waiting.
- **Verify:** T11b hook tests for a mixed result and for a failure followed by a refresh with no `reconcileInMs`.

### U21 (minor): Reserving one line may not hold for long messages
- **Scenario:** two outcomes with paths, or the Delete-style long names, at the narrowest width or 200% zoom wrap to two or three lines and push the list down, against line 193.
- **Action:** in T12a, either reserve the height the longest form needs, or let the text truncate visually while the full text stays available to screen readers and on hover or focus.
- **Verify:** the narrow-width and 200% check already named in T12a should record whether the list or Rescan moved.

## Recommendation

PROCEED. All five can be settled inside Wave 2 and T12a with small tests, and none reopens an owner decision. Fix line 161 (U17) and add the one-line expiry rule (U18) before T5 to T7 are written. If those documents are edited now, the hashes change, so the caller should decide whether to fold these in before or after the gate.

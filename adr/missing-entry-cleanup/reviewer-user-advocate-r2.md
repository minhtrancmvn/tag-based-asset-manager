# User Advocate Review: Automatic missing-entry cleanup (round 2)

## Verdict: NEEDS_CHANGES

## Reviewed inputs

W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`

Reviewer type: `ui-design-engineer`, acting as independent User Advocate. This was a read-only source review. I ran no app, test or build, so native, screen-reader and Windows behavior is inferred from code.

The three hashes match the ones given:
- `W/adr/missing-entry-cleanup.md` 8558b456f5cc21e85ccbf0d80e9b60bf9beff72a453de1a90264e1a660817a57
- `W/docs/design/missing-entry-cleanup.md` 1c5ce1af0157ea5ed812b0384e8f205659cc817cdfa0b4bb3fc0ceacfb287051
- `W/docs/design/missing-entry-cleanup-plan.md` 744a3a8940551d40b550979feb3ea83a04bcc6219d8a352f815b1e5476ec5521

Evidence inspected:
- Read in full: ADR, design, plan, `W/docs/privacy-policy.md`, my round 1 report, `concerns.md`, `DeleteAssetsDialog.tsx`, `RemoveMissingEntryDialog.tsx`, `RemoveLibraryDialog.tsx`, `RecoveryDialog.tsx`, `backgroundRefresh.ts`, `staleMessages.ts`.
- Read in the relevant parts: `App.tsx`, `useLibrary.ts`, `App.css`, `milestone5.rs`, `metadata-format.md`.
- `W/CLAUDE.md` is byte-identical to the project copy supplied in my context.

## Analysis

The revision is much better. The status message names a file, its lifetime and order are defined, the dialog texts exist, and a rejected cleanup no longer looks like a failed refresh. Claims about existing code hold. Registering the run as the active refresh does let the existing cancel code stop it when a dialog opens. The stale endings "reconnecting" and "removing it" match `MissingRepair::before()` (`milestone5.rs:200-205`).

The main gap left is one rule that the texts don't mention. Every automatic action, including restore and copy expiry, needs a complete scan. Delete does not.

| Round 1 | Result | Where, and what is left |
|---|---|---|
| U1 names in notice | Resolved | Design lines 159-160; T7 result paths; T12a. |
| U2 lifetime, order, repeats | Resolved | Design lines 174-180; T11b, T12a. |
| U3 Delete text not always true | Partly | Design lines 162-164 and 169, and T12b, fix the points raised. The restore promise is still false in one case (U11). |
| U4 Remove missing entry | Resolved | Design lines 166-167; T12b. |
| U5 dialog opened during cleanup | Resolved | Plan line 263; T11b; design line 170. Small wording gap in U16. |
| U6 failure messages | Partly | Plan line 261, T11b and design lines 165 and 179 fix most of it. The failure text can still name the wrong cause (U13). |
| U7 privacy text | Partly | Plan line 310 lists the fields and corrects both sections. The deletion promise is still not true (U12). |
| U8 tagging the renamed file early | Resolved | Design line 168 and the trade-off list. Wording issue in U14. |
| U9 focus | Resolved | T12a. Selection not following the new name is acceptable. |
| U10 status moves Rescan | Resolved | Design line 180; T12a. |

## Concerns

### U11 (important): The Delete dialog promises a restore that pauses when any folder or tag file is unreadable
- **Rules:** restore needs a complete scan (design line 65; T5 and T6a "incomplete scan"). One unreadable folder or one malformed or blocked `.asset-tags.json` anywhere in the library makes every scan incomplete. Delete has no such condition (T9), so it still drops the entry. A copy is dropped 30 days after removal at the next complete scan (design line 134).
- **Scenario:** a cloud sync leaves one broken `.asset-tags.json` in some other folder. The person deletes `a.stl` and reads "If you put an item back in the same place within 30 days, the app on this computer restores them." They use Put Back the next day. The file returns untagged, with no message. If the broken file is not fixed for 30 days, the tags are lost. Today Put Back restores them, because Delete leaves the entry in the sidecar.
- **Note:** the trade-off "One unreadable folder pauses cleanup" (design line 242) reads as "nothing changes". For Delete, something does change.
- **Action:** keep the owner's text and make it true. For example, let a same-path restore run when the item's own folder was listed and its sidecar is readable or absent, even if the scan is incomplete elsewhere. Handle the duplicate-UUID risk explicitly, such as by restoring only when no readable sidecar holds the UUID. The other option is to have Delete leave the entry in place while scans are incomplete, which changes R1 and needs the owner.
- **Verify:** a `reconcile_` test with a malformed sidecar in an unrelated folder: Delete, put the file back, and the tags return.

### U12 (important): The planned privacy sentence is not true
- **Text (plan line 310):** "Older copies are deleted the next time the app scans that library."
- **Rule:** copies expire only after a complete scan (design line 134, plan line 150). "An incomplete scan changes nothing."
- **Scenario:** a library with one permission-denied folder is scanned daily. The names, tags and notes of deleted files stay in app data with no time limit, while the published policy says they were deleted.
- **Also:** "For files the app has removed tags for, it keeps a copy" leaves out copies made when a whole folder disappears (design lines 92 and ADR decision 6). The app removed nothing there, but it still keeps names, tags and notes.
- **Action:** expire copies on every scan or load, since age does not depend on completeness, and then the sentence holds. Otherwise say "the next time the app can read every folder and tag file in that library". Also mention files whose folder disappeared.
- **Verify:** a `sightings_` or `reconcile_observe_` test that an expired copy is gone from disk after an incomplete scan, or a policy sentence that matches the rule.

### U13 (minor): The failure text can blame the wrong thing
- **Scenario:** plan line 192 counts a failed copy save as a failed unit. With a full app-data disk, the person is told "Couldn't update tags in Figures. Check that the folder can be written to." The folder is fine.
- **Also unsettled:** whether a fresh check that no longer agrees counts as failed (it should be skipped silently); the folder name for the library root; and "clears when a later run succeeds", because a unit on its 5-minute wait is left out, so another unit's success would clear a failure that still exists.
- **Action:** use a second text for a copy that can't be saved, such as "Couldn't save a backup of the tags, so nothing was removed." Count only write and save errors as failures.
- **Verify:** `reconcile_apply_` and hook tests for each case.

### U14 (minor): The Reconnect hint can lose notes and can point at a file that doesn't exist
- **Scenario:** design line 168 says "Copy this entry's tags to the file by hand, then remove the entry." A person who follows it loses the notes. The hint also shows when the file was simply deleted or moved away, where there is no "the file".
- **Action:** "If you already tagged the renamed file, it can't be chosen here. Copy this entry's tags and notes to it by hand, then remove this entry."
- **Verify:** update the T12b dialog test.

### U15 (minor): "until the app can remove it" is not always true
- **Scenario:** design line 165. A folder entry held by the parent is never removed automatically (design line 126). The same applies to an item the app never recorded.
- **Also:** the message goes to the persistent error panel and stays after cleanup has fixed the entry. With several failures it names one and does not say how many.
- **Action:** say "If it still shows as Missing, use Remove missing entry", and add a count when more than one.
- **Verify:** hook test for one and for several `metadataLeft` items.

### U16 (minor): Small gaps for the implementer
- **Stale text:** "This entry changed while the dialog was open. The list is updated." also covers the target list, where no dialog ever opened. It must not be shown if the recovery refresh fails or changes nothing.
- **Interrupted move:** plan line 188 onwards does not say which count it uses. It should not say "Removed the entry for a.stl", because the tags are kept at the destination.
- **Layout shift:** the new status line appears unprompted and pushes the list down one line. Reserve the space, or check that a double-click in progress can't land on another row.
- **Delete dialog:** "Folders include all their contents and sidecars" already exists in the confirm paragraph. T12b should not show it twice.

## Recommendation

Revise, then proceed. Only U11 and U12 need a change before Wave 1, and both come from the same rule: completeness gates restore and expiry, but not Delete. U11 is a small planner rule in the design and T6a. U12 is a line in T5 and T13. Neither reopens an owner decision if the restore and expiry rules are adjusted as suggested. U13 to U16 can be settled inside T7, T11b, T12a and T12b with the named tests.

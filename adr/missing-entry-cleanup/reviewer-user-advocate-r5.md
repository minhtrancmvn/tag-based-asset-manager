# User Advocate Review: Automatic missing-entry cleanup (round 5)

## Verdict: PROCEED

## Reviewed inputs

W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`

Reviewer type: `ui-design-engineer`, acting as independent User Advocate. Read-only. I modified no file, ran no build or test, and spawned no agents. There is no feature code yet, so behavior is judged from the documents.

Hashes verified and matching:
- `W/adr/missing-entry-cleanup.md` 952e7fa8db1476c77083c7f97f83d52de4bb502c6f2845233423d5438a649208
- `W/docs/design/missing-entry-cleanup.md` ae0e62e87945f633f36495abc3814aa5162d8665e678f3a879e14e839a0792ae
- `W/docs/design/missing-entry-cleanup-plan.md` c6e9acc792785316c3b5ee52b514af8a5d80f7893015997bf2cbb1cc23dbb4f9

**Read again:** the full diffs of all three documents against `r4-inputs/`, and the `concerns.md` rows for U22, U23, X27 to X30, M19 and M20. The ADR changed only its status line.

**Carried over:** all unchanged text as judged in rounds 3 and 4, the U11 to U21 results (U21 is now closed by U22), and the round 3 checks of claims about existing code, which I did not reread.

## Analysis

| Round 4 | Result | Line and notes |
|---|---|---|
| U22 cut-off text needs a mouse | Resolved | Design line 194: failure messages wrap. Plan line 304, with a check at line 307 that both failure texts can be read in full. Success text may stay cut off, which I had accepted. |
| U23.1 expiry could drop a copy before restore | Resolved | Design line 146 and plan lines 153-154, with a two-scan `observe` case, plus the real-scan test `reconcile_late_return_on_day_31_is_restored` at line 227. |
| U23.2 marked records could be read as restorable | Resolved | Design line 146 says they are never restored. Line 69 stores the marking time. The T5 case checks that no restore is planned. |
| U23.3 privacy sentence | Resolved | Plan line 328 adds "unless the file is back in the same place". |

The other changes cause no problem for the person using the app. Keeping a copy while its item is at the old path makes the Delete dialog's 30-day promise true even if the app was closed. The new trade-off at design line 253 and the R1 wording are accurate.

## Concerns

No blocking or important concern. Two minor ones.

### U24 (minor): A wrapped failure message can move the list
- **Scenario:** design line 194 reserves one line and says the status moves neither Rescan nor the list, and also says a failure message wraps. At the narrowest width or 200% zoom, "Couldn't save a copy of the tags on this computer, so those tags were not changed." takes two or more lines. It appears unprompted and pushes the list down. A message that holds both a success and a failure also has no stated rule.
- **Action:** state that a failure message is the one allowed layout shift, or reserve enough height for it at narrow widths. Say that a mixed message wraps.
- **Verify:** the T12a narrow-width and 200% check records whether the list moved, and one T12a case covers a mixed message.

### U25 (minor): The privacy sentence does not quite fit marked records
- **Scenario:** a person deletes an `.asset-tags.json` while the files stay. The planned sentence (plan line 328) says the app keeps a copy "so they can come back", and keeps an old one if the file is back in the same place. Design line 146 says these marked records are never restored and are deleted after 30 days even though the file is there.
- **Action:** in T13, treat that case separately, for example: "If a tag file disappears while its files stay, the app keeps the names, tags and notes for up to 30 days, or until it next scans that library, and does not put them back by itself."
- **Verify:** the T14 check of the privacy text against the stored fields and expiry rules.

## Recommendation

PROCEED. U24 belongs in T12a and U25 in T13. Neither reopens an owner decision or needs a design change before Wave 1.

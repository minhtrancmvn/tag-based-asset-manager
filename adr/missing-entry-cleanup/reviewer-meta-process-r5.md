# Meta-Process Review: Automatic missing-entry cleanup (round 5)

## Verdict: PROCEED

M19 and M20 are resolved. The changes cause no blocking or important concern in my lens. I found one minor wording conflict (M21).

## Reviewed inputs

All paths are under `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`.

| File | SHA-256 (verified, matches the brief) |
|---|---|
| `adr/missing-entry-cleanup.md` | 952e7fa8db1476c77083c7f97f83d52de4bb502c6f2845233423d5438a649208 |
| `docs/design/missing-entry-cleanup.md` | ae0e62e87945f633f36495abc3814aa5162d8665e678f3a879e14e839a0792ae |
| `docs/design/missing-entry-cleanup-plan.md` | c6e9acc792785316c3b5ee52b514af8a5d80f7893015997bf2cbb1cc23dbb4f9 |

Reviewer type: `reviewer-adr-compliance`, acting as the independent meta-process lens. Read-only: no file changed, no build or test run, no agent spawned.

**Read again:** the full diff of all three documents against `adr/missing-entry-cleanup/r4-inputs/`, and the M18 to M20, X27 to X30, U22 and U23 rows of `concerns.md`.

**Carried over:** the M14 to M18 results, the checks of claims about existing code from round 3 (not reread), the unchanged parts of the documents, and the fact that I did not check GitNexus risk ratings.

## Analysis

### M19 and M20

| ID | Result | Where |
|---|---|---|
| M19 dot-path exception | Resolved | Design 113 now ends "except the same-path restore". |
| M20 native test while a unit waits | Resolved | Plan 227 adds `reconcile_refresh_reports_a_waiting_failure` to T8: above 0 after a failed write, 0 when another unit is ready. |

### New changes checked

- **Late return (X27, U23):** design 146, plan 153 and the new tests at plan 154 and 227 agree. The T5 test keeps the copy through two scans 60 s apart, so the restore wait can be met. The minimum of 29 tests matches the one added test.
- **Marked records (X28):** design 69 stores the mark time that design 146 needs. They are only deleted, never restored, and the T5 test says so.
- **Persistence and locks:** no lock, save order or task dependency changed.
- **Privacy sentence:** plan 328 names the same exception as design 146.
- **X29 and X30:** X29 is a listed trade-off and follows from the existing "record still exists" row. The new R1 wording agrees with the removal conditions.
- **ADR:** only the status line changed.
- **Ledger:** the claimed changes are present in the text. X29 is accepted, not fixed, and the ledger says so.

## Concerns

### M21 (minor): a wrapping failure message conflicts with "the list does not move"

Design 194 says the status line's height is reserved, "so it moves neither the Rescan button nor the list", and then says a failure message wraps. Plan 304 says both too.

**Scenario:** at the narrowest width, "Couldn't update tags in Figures. Check that the folder can be written to." wraps to two or more lines. The reserved height is one line, so the list moves down. The implementer cannot meet both sentences without permanently reserving several lines.

**Action:** say which wins. The simplest wording is that one line is reserved, and only a failure message may grow the region and move the list. **Verify:** the T12a review at the narrowest width and 200% zoom.

## Recommendation

Proceed to Wave 1 as far as this lens is concerned. M21 can be settled during T12a without another round. No owner decision needs reopening.

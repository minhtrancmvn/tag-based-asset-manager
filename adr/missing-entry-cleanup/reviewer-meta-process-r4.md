# Meta-Process Review: Automatic missing-entry cleanup (round 4)

## Verdict: PROCEED

M18 is resolved. The changes cause no blocking or important concern in my lens. Two minor points are listed below and can be fixed during the work.

## Reviewed inputs

All paths are under `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`.

| File | SHA-256 (verified, matches the brief) |
|---|---|
| `adr/missing-entry-cleanup.md` | d7288581c40948906aaf92ed7eaf4075592b9a7d8eb81fb71833a9e6286af739 |
| `docs/design/missing-entry-cleanup.md` | 1c1e41bcb13a45b1ccf0a13df3ff07f3cb72baf369523589f768bd8d37be1d09 |
| `docs/design/missing-entry-cleanup-plan.md` | 74c2b2e7ea048610134d85c993639793278ae8734cacdfae52e7ba2c902244b3 |

Reviewer type: `reviewer-adr-compliance`, acting as the independent meta-process lens. Read-only: no file changed, no build or test run, no agent spawned.

**Read again:** the full diff of all three documents against `adr/missing-entry-cleanup/r3-inputs/`, the X23 to X26, U17 to U21 and M18 rows of `concerns.md`, and design lines 69, 113 and 142 to 146 for context.

**Carried over from round 3:** the M14 to M17 results, all checks of claims about existing code (no code changed that I know of; I did not reread it), the unchanged parts of the documents, and the fact that I did not check GitNexus risk ratings.

## Analysis

### M18

Resolved. Design 162 now says a plan must come from the newest applied scan, and that a plan from an incomplete scan holds only same-path restores. Plan 192 stores whether the scan was complete and gives the refusal rules. Plan 205 adds the test for a stored incomplete plan, and plan 243 runs the Delete restore test through `reconcile_with`.

### New changes checked

- **`save_copies` leaves records until `finish_unit`:** scans are ignored while the guard is held, so no scan sees the half-done pair during a run. After a stop or crash, the next scan sorts it out. If the write did not happen, the UUID is still in the sidecar, so the copy is dropped and the record stays. If the write did happen, the entry is gone, so the record is dropped and the copy stays. A finished interrupted move that leaves a copy behind is cleaned by the "record still exists" row.
- **Delete:** adding `finish_unit` after the write matches design 93. A failed write must not reach it, so the record stays.
- **Plan completeness flag:** consistent between design 162, plan 192 and the T6a cases. No new lock is needed, because the plan already lives under the sightings lock.
- **Task order and gates:** T9 can call `reconcile_with`, since T7 and T8 come first. The T5 minimum of 28 tests is reachable with the named cases.
- **`reconcile_in_ms` while a failed unit waits:** consistent with the frontend rule that a refresh with nothing waiting clears a failure. See M20 for the missing native test.
- **ADR:** only the status line changed, and it agrees with the design and plan.
- **Ledger:** the claimed changes for X23 to X26 and U17 to U21 are present in the text. X25 is accepted as a listed trade-off, not fixed, and the ledger says so. I did not judge the other reviewers' concerns beyond persistence, locks, gates and consistency.

## Concerns

### M19 (minor): the dot-path exception is stated in one place only

Design 113 still says "Entries that are themselves inside such a path get no automatic action". Design 142 now says the same-path restore also applies inside such paths, and T6a has a test for it.

**Scenario:** an implementer adds one early skip for all dot-path entries from line 113, and restoring a deleted file inside such a folder does not work.

**Action:** add "except the same-path restore" to line 113. **Verify:** the T6a case "Same path inside a dot folder yes".

### M20 (minor): no native test for `reconcile_in_ms` while a unit waits

Plan 198 (T7) says the value is the unit's remaining time and never 0. The field is added in T8, the planner is pure and the list of failed units lives in the run step. Neither the T7 nor the T8 tests name this case. T11b only tests the frontend reaction.

**Scenario:** the scan builds the value from a plan with the waiting unit left out, so it is absent. The next refresh then clears the failure message while the write is still failing.

**Action:** add one `reconcile_` test in T8: after a failed write, a refresh reports a value above 0, and it still reports 0 when another unit is ready. **Verify:** the test passes in the T8 filter.

## Recommendation

Proceed to Wave 1 as far as this lens is concerned. M19 and M20 can be settled during T6a and T8 without another round. If the documents are edited now, record that only these two points changed. No owner decision needs reopening.

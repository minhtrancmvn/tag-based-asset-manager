# Meta-Process Review: Automatic missing-entry cleanup (round 3)

## Verdict: PROCEED

M14 to M17 are resolved. I found no blocking or important concern caused by the round 2 changes, only one minor document contradiction (M18).

## Reviewed inputs

All paths are under `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`.

| File | SHA-256 (verified, matches the brief) |
|---|---|
| `adr/missing-entry-cleanup.md` | 7e178c5aa94320060c5361233dcfedca76719a580ac53cb348f3cca44a8e46c2 |
| `docs/design/missing-entry-cleanup.md` | 487e5ae66070ad77be766f78a78f4e3bae9bfff4f04be72539a8ec59ac762db2 |
| `docs/design/missing-entry-cleanup-plan.md` | 37b707fca24eb066a81b2c9f73bbef7ec01586ebbf62ade6769bd031b09faec9 |

Reviewer type: `reviewer-adr-compliance`, acting as the independent meta-process lens. Read-only: no file changed, no build or test run, no agent spawned.

Also read: the round 2 meta-process report and `concerns.md`. I diffed the design and plan against `adr/missing-entry-cleanup/r2-inputs/`. `CLAUDE.md` was in my context. I did not reread `docs/metadata-format.md` in full; I only searched it for the old rules. Code inspected in parts: `backend.rs` (commit, update-install lock, choose and remove library, refresh, module declarations), `milestone5.rs` (`MissingRepair`, repair messages, Reconnect), `staleMessages.ts`, `fixtures/stale-messages.json`, the pin test name in `refresh_tests.rs`, `useLibrary.ts` (search only), `windows-checks.yml`, `lib.rs`. I did not check GitNexus risk ratings.

## Analysis

### M14 to M17

| ID | Result | Where |
|---|---|---|
| M14 copy saves and the sequence rule | Resolved | Design 163-164: a scan update is ignored while a unit is written or if the scan started before the last write; a copy save skips the rule and counts only when on disk. Design 88: a copy whose UUID is still in a sidecar becomes a record again, so a failed removal is retried. Plan 127-131 (`begin_write`, `save_copies`, `finish_unit`), 194 (order in T7), 238-239 (Delete). The three tests asked for are at plan 204 (real store) and in the T4 list at 133. |
| M15 Rust edit under a frontend task | Resolved | Plan 279 has no Rust file in T11b. T11c (plan 288-295) gives the Rust pin to the main session. |
| M16 gate details | Resolved | Plan 111 (T3 tests read every field), 192-193 (`sightings.rs` in T7, `pub(crate)` accessors), 84 (guard held through install), 93 (`win32_root` visibility), 242 (refresh held on another thread). |
| M17 document mismatches | Resolved | ADR line 5 says three new native modules. The T13 verification names the two manual Reconnect rows that stay. |

### Round 2 changes checked for new defects

- **`begin_write`, `save_copies`, `finish_unit`:** the lock order stays sidecar lock, then backend lock. None of the three is called with the backend lock held (T7 and T9 release it first). The guard marks a write without holding the sightings lock across library calls.
- **`forget` and Reconnect:** `reconnect_with_writer` holds the backend lock for its whole body today, and plan 197 calls `forget` only after releasing it, so the "never together" rule can be kept. `milestone5.rs` is in T7's files.
- **Library removal:** `choose_library` gives a new UUID on each add (`backend.rs` around line 901), so "refuses later saves for that ID" cannot block a re-added library.
- **Ignored scans and the 5 s recheck:** the delayed check goes through the existing blocked, hidden and minimum-gap rules (T10). A scan is ignored only when it overlaps a write or a newer scan, so I see no self-sustaining loop.
- **Copies turning back into records:** a failed removal becomes a record again and is retried. An interrupted-move finish that leaves a copy behind corrects itself through the "entry is somewhere else" row, because the item is present at the destination.
- **T11b and T11c split:** the order can be carried out. `MissingRepair::before` is private to `milestone5` today, and that file is listed in T11c. The filter `stale_messages` also matches the existing `refresh_library_stale_messages_pinned`. The two endings in the plan match the real messages (`milestone5.rs` 327 and 330). The separate fixture leaves the three readers of `stale-messages.json` unchanged.
- **Existing code claims:** the refresh path drops the backend lock only on the committed path, so T8's "explicit drop on both paths" is needed and correct. `windows-checks.yml` has `workflow_dispatch`.
- **Per-folder `ids_are_lasting`:** consistent between design 102, T2 and T3.

## Concerns

### M18 (minor): "complete scan" plan rule contradicts the restore after an incomplete scan

Design 141 (added in round 2) and ADR decision 3 say a same-path restore works after an incomplete scan. Design 161 still says "A plan is used only if it came from the newest complete scan".

**Scenario:** one sidecar in the library is broken. The user deletes a tagged file in the app and puts it back from the Trash. The planner builds the restore from an incomplete scan, but an apply step written from line 161 rejects that plan, so the tags never return.

**Why minor:** the planner tests in T6a and the T9 test "restore after the file returns, also with a broken sidecar in another folder" should expose it.

**Action:** reword line 161 to "from the newest applied scan; a plan from an incomplete scan holds only same-path restores", and say the same in T7. **Verify:** a `reconcile_apply_` or `trash_entry_` test runs the stored plan from an incomplete scan through `reconcile_with` and the entry is restored.

## Recommendation

Proceed to Wave 1 as far as this lens is concerned. M18 can be fixed during T7 without another round. If the document is edited now, the hashes change, so record that the only change is this sentence. No owner decision needs reopening.

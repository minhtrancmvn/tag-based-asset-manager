# Meta-Process Review: Automatic missing-entry cleanup (round 2)

## Verdict: NEEDS_CHANGES

M1 to M6 and M8 to M13 are resolved. M7 is partly resolved. One new important gap remains: the sightings sequence rule can silently drop the recovery copy that must exist before an entry is removed. The fix is a few lines of plan text and three tests.

## Reviewed inputs

All paths are under `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`.

| File | SHA-256 (verified, matches the brief) |
|---|---|
| `adr/missing-entry-cleanup.md` | 8558b456f5cc21e85ccbf0d80e9b60bf9beff72a453de1a90264e1a660817a57 |
| `docs/design/missing-entry-cleanup.md` | 1c5ce1af0157ea5ed812b0384e8f205659cc817cdfa0b4bb3fc0ceacfb287051 |
| `docs/design/missing-entry-cleanup-plan.md` | 744a3a8940551d40b550979feb3ea83a04bcc6219d8a352f815b1e5476ec5521 |

Reviewer type: `reviewer-adr-compliance`, acting as the independent meta-process lens. Read-only: no files changed, no builds or tests run, no agents spawned.

Also read: `CLAUDE.md`, `docs/metadata-format.md`, the round 1 meta-process report, `concerns.md`. Inspected in parts: `backend.rs` (writers, commands, commit, scan, refresh, cancel, manifest merge, update lock), `asset_operations.rs` (Delete and its tests), `milestone5.rs` (repairs), `catalog_cache.rs`, `update_install_tests.rs`, `refresh_tests.rs` (stale-message pin), `lib.rs`, `watch.rs` (`volume_info`), `Cargo.toml`, `windows-checks.yml`, `backgroundRefresh.ts`, `useLibrary.ts`, `staleMessages.ts` and its test and fixture. I did not check GitNexus risk ratings.

## Analysis

### M1 to M13

| ID | Result | Where |
|---|---|---|
| M1 finishing a move | Resolved | Design 136-138 lists every condition and saves a copy first. Design 77 excludes duplicated UUIDs. Design 245 records lost sightings as a limit. T6a and T7 tests cover reverted, edited and lost cases. |
| M2 wave gates | Resolved | Plan 39 (dead-code attributes), 215 (optional field, four test files), 217 (removal), T10 (optional TypeScript fields). Small residue in M16. |
| M3 writes after removal | Resolved | Design 149, plan 189, ADR Consequences "Changed invariant". |
| M4 lock held for whole pass | Resolved | Design 148 and 151, plan 188-189 and 260. |
| M5 generation and refused plans | Resolved | Design 150, plan 214-217 and 260. Fresh disk checks replace the generation. Blocked and cancelled runs are armed again. |
| M6 Delete and `note_mutation` | Resolved | Design 149, plan 231, T9 test. |
| M7 sightings ordering | Partly | Design 152 and plan 127 and 187 give one lock, scan numbers and the plan's home. They do not say how the copy saves made by reconcile and Delete fit the sequence rule. See M14. |
| M8 case-only rename | Resolved | Plan 190 and the apply test. |
| M9 skipped sidecar | Resolved | Plan 112 and `file_id_scan_skipped_sidecar_is_not_read`. |
| M10 Windows trigger | Resolved | Plan 134-139 (T4b) and 321. `workflow_dispatch` exists in `windows-checks.yml`. |
| M11 test seams | Resolved | Plan 188, 214, 229. |
| M12 S3 measure | Resolved | T3 baseline, plan 220. |
| M13 old rules | Resolved | Plan 233 and 309-313. Small note in M17. |

### Checks on the revision

- **Lock order:** sidecar lock, then backend lock, then release. All seven writers named in T1 exist and none nest. The writer commands checked are async and use `spawn_blocking`, so waiting on the new lock does not freeze the window. `remove_library` is synchronous and does not take it.
- **Update install and refresh:** registering the run in `scan_cancellations` makes `with_update_install_lock` refuse while it runs. The frontend cancels it first and awaits `refreshDone`, which covers the run because it happens inside `refreshQuietly`. Manual scan and library switch already call `cancelActiveRefresh`. No refresh starts during a run because the scheduler is still in flight.
- **Optional DTO fields:** skipping `None` keeps the exact-JSON refresh assertion and `fixtures/tag-rename-dto.json` unchanged. The struct literals grep finds match the four files in T8.
- **Existing tests:** of the Delete tests I read, only the one named in T9 asserts unchanged sidecar bytes. `trash_accepts_fresh_metadata_revision_...` should still pass, because sibling edits ignore unrelated entries. A second stale-message list is safe because the three readers of that fixture are all in T11b's files.

## Concerns

### M14 (important): the sightings sequence rule can lose the recovery copy

Plan 127 says every change goes through `update(library, sequence, ...)`, and an update older than the newest applied one, or older than `mark_written()`, is ignored. Plan 189-192 saves copies, writes the sidecar, then calls `mark_written()`. Nothing says which sequence a copy save uses, or that an ignored update counts as a failed save.

- **Scenario A:** one run removes entries in two folders. Unit 1 saves its copy, writes and calls `mark_written()`. Unit 2 saves its copy with the plan's sequence. It is now older than the write, so it is ignored. If the save returns success, the entry is removed with no copy. A manual scan applied after the plan has the same effect on unit 1.
- **Scenario B:** a manual Rescan cancels the run, but the unit already under way goes on. The scan reads the sidecar before a slow write and applies after the copy save. It sees the UUID still present and drops the copy (design 134). The write then removes the entry.
- **Why the tests miss it:** T7 tests "failed copy save writes nothing" with an injected `save`. No named test uses the real save over two units or with a scan in between.

This breaks design removal condition 7 ("The copy is already saved").

**Action:**
- Say that copy saves are not subject to the sequence rule, and that any save that does not reach disk, including a refusal after `delete`, is a failure.
- Say that `observe` never drops a copy because of a scan that started before the last sidecar write finished, or while one is under way.
- Say that saving a copy keeps the record until a later scan sees the entry gone. Otherwise a failed write leaves no record, so neither the 5-minute retry nor R1's "R3 cleans it up later" can happen.

**Verify:** tests with the real save: (1) two units in two folders, both copies on disk; (2) a scan applied between copy save and write, copy still present afterwards; (3) a failed write, then a later run removes the entry.

### M15 (minor): T11b gives Rust edits to the frontend agent

T11b lists `refresh_tests.rs` and `milestone5.rs` with agent `typescript-frontend-engineer`. Plan "Rules for every task" and design "Domain Agents" keep Rust in the main session.

**Action:** split the Rust pin out to the main session. **Verify:** no Rust file is listed under a frontend task.

### M16 (minor): details the implementer should expect at the gates

- `cfg_attr(not(test), allow(dead_code))` does not cover the test build. A `ScanObservations` field that no test reads still fails `clippy --all-targets -D warnings` until T5 to T7. Assert each field in the T3 tests.
- T7 keeps the plan "inside the sightings store" but does not list `sightings.rs`. `reconcile.rs` is declared in `lib.rs`, so it cannot reach the private `Inner`, `RefreshRegistration` or `scan_cancellations` in `backend.rs`. Add accessors, or declare it as a child of `backend` like `milestone5`.
- T1 should say the sidecar `try_lock` guard is held through the whole install.
- T2 may need `win32_root`, which is private in `watch.rs`, while T2 says that file does not change.
- The T9 refresh test only reports `stale` if the refresh finishes after Delete's last `note_mutation`. Hold it in `after_scan` on another thread.

**Verify:** the wave gates.

### M17 (minor): small document mismatches

- The ADR header says "Two new native modules". The design and plan add three: `file_id`, `sightings`, `reconcile`.
- The T13 grep also matches `docs/manual-test-plan.md` lines 96 and 335 ("no automatic matching"), which are about manual Reconnect. T13 names only TRASH-02 in that file. Reword those rows or narrow the pattern.

**Verify:** the T13 grep comes back empty as described.

## Recommendation

Fix M14 in the design's "Locks and runs" and in T4, T7 and T9, then hash the documents again and confirm that change. No owner decision needs reopening. M15 to M17 can be fixed in the same edit or settled during the work. Nothing else I checked blocks Wave 1, and T1 and T2 do not depend on M14.

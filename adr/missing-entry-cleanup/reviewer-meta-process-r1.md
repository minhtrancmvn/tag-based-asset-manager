# Meta-Process Review: Automatic missing-entry cleanup

## Verdict: NEEDS_CHANGES

The architecture is sound: read-only scans, a separate apply command, and one outer sidecar lock. I found no deadlock in the lock order. The plan is not executable as written, and one rule can delete tags without a recovery copy. All fixes are plan or design text. No owner decision needs reversing.

## Reviewed inputs

Reviewer type: `reviewer-adr-compliance`, acting as the independent meta-process lens. Read-only: no builds or tests were run and no files changed.

SHA-256, checked at the start and again at the end. All three match the brief:

| File | SHA-256 |
|---|---|
| `adr/missing-entry-cleanup.md` | 09477b3245757bf1ecc7884e6c05d5b0cbbcd5942c8e485b03b979f8e79e1edc |
| `docs/design/missing-entry-cleanup.md` | 38a25e85f835ccacf0787485b86efd66ae59a04661c39e7f6debfeeb79c45604 |
| `docs/design/missing-entry-cleanup-plan.md` | 285e20c908d6d54bbe8127715e368b421a0b16ee72a880fdfd9c809c672d5185 |

All paths are under `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`.

- **Read in full:** the three inputs, `CLAUDE.md`, `docs/metadata-format.md`, `adr/background-refresh.md`, `catalog_cache.rs`, `lib.rs`, `update_install_tests.rs`, `src/backgroundRefresh.ts`, `src/types.ts`, `windows-checks.yml`, `Cargo.toml`.
- **Read in the parts that bear on this review:**
  - `docs/design/background-refresh.md` from line 60.
  - `backend.rs`: state, writers, scan, refresh, commit, benchmark.
  - `manifest.rs`: parse and write paths.
  - `milestone5.rs`: repair writers.
  - `asset_operations.rs`: Delete, its tests, previews.
  - `tag_rename.rs`: `RenameState`, preview start, commit, apply.
  - `watch.rs`: volume code.
  - `app_updates.rs`: install path.
  - `useLibrary.ts`: scan, refresh, delete, block and install.
- **Also inspected:** tests and fixtures that pin affected shapes, `AppUpdates.tsx`, `DeleteAssetsDialog.tsx`, `tsconfig.json`.
- **Not read line by line:** the rest of `useLibrary.ts`, `watch.rs`, `app_updates.rs` and `tag_rename.rs`.

## Analysis

**Lock order: complete, no deadlock found.**
- There are seven existing sidecar writers, and each takes the backend lock once:
  - `edit_notes_domain` (`backend.rs:1339`)
  - `edit_tags_domain` (`backend.rs:1405`)
  - `bulk_edit_tags_with_writer` (`backend.rs:1729`)
  - `reconnect_with_writer` and `remove_missing_with_writer` (`milestone5.rs`, locks at 475 and 617)
  - `apply_tag_rename_domain` (`tag_rename.rs`, lock at 1815)
  - `delete_assets_with_dispatcher` (`asset_operations.rs:155`)
- T1 names all seven. The thin `*_domain` wrappers only delegate, so a guard in the inner function never nests. `commit_prepared_rename` takes `&mut Inner` and does not lock.
- `reconnect_targets_domain` and rename preview write no sidecar, so they need no guard.
- `RefreshRegistration::drop` takes the backend lock (`backend.rs:2083`). A sightings guard must therefore end before `refresh_blocking` returns.

**UI freeze and cancel.**
- Cancel and the synchronous library commands take only the backend lock, so reconcile does not block them if it releases that lock during writes. T1's cancel test is the right one.
- User edits do wait behind reconcile (M4).

**Update install.**
- `try_lock` on the new lock, then on the backend lock, is safe.
- `cancelBackgroundRefresh` awaits `refreshDone` (`useLibrary.ts:1263`), which will include reconcile. `AppUpdates.tsx` bounds that wait, and native then refuses.
- `try_lock` must treat a poisoned sidecar lock as available, matching T1's poison recovery.

**Generation and stale logic.** Workable, but the capture point is unspecified, and a wrong choice makes plans unusable (M5).

**Type changes.** The wave order is right, but pinned literals and a golden fixture are missed (M2).

**CLAUDE.md invariants.**
- The Delete rule is explicitly changed.
- "No library-volume call under `Inner` on background paths" is kept.
- "Library removal cannot race a sidecar write" is silently dropped (M3).
- The `note_mutation` rule is incomplete for Delete (M6).

**File ownership.** Rust tasks are correctly serialized. The `windows-sys` 0.60 features already present include `FILE_ID_BOTH_DIR_INFO`, `GetFileInformationByHandleEx` and `GetVolumeInformationW`.

## Concerns

### M1 (blocking): finishing an interrupted move can delete the only copy of the tags
- **Scenario:**
  1. The destination sidecar is written, then the app stops.
  2. Sync replaces the destination sidecar with an older version, or the user removes that entry.
  3. On the next pass the source entry still "matches a planned move", so it is removed.
- T6 requires only that match. T7 does not say a finish saves a recovery copy.
- **Related gaps:**
  - `records` is keyed by UUID (T4). During an interrupted move the UUID is present at the destination and missing at the source, so T5's "present" and "gone" rules both apply to one record. The same happens when a folder is copied together with its sidecar. No planned test covers a duplicate UUID.
  - If the sightings file is damaged after the first write, it loads as empty and the planned move is lost. Both rows become `blocked` (`backend.rs`, duplicate handling in the merge). Reconnect and Remove missing entry both refuse a row whose state is not `valid` (`milestone5.rs:219`), so the user cannot repair it in the app.
- **Action:**
  - Finish only when all of these hold, checked fresh on disk: the destination holds the same UUID and equal entry content, the destination item exists, the source name is absent, and exactly those two locations hold the UUID. Otherwise drop the planned move and leave both entries.
  - Save a recovery copy before removing the source.
  - Exclude every other duplicated UUID from `observe`, moves, removals and restores.
  - Define what happens when planned moves are lost, or record it as an accepted limit.
- **Verify:** apply tests for a destination reverted before the finish, a destination edited before the finish, and sightings lost between the two writes. Planner tests for a copied folder with its sidecar.

### M2 (blocking): Wave 1, 2 and 3 end gates cannot pass as written
- **Wave 1:** `sightings.rs`, most of `file_id.rs` and the `ScanObservations` fields have no production caller until Wave 2. Modules in `lib.rs` are private, so the library target reports dead code, and clippy with `-D warnings` fails. Existing code needed `allow(dead_code)` for this (`watch.rs:204`, `688`).
- **Wave 2:** adding `reconcile_in_ms` to `ScanResult` breaks struct literals that T8 does not list:
  - `src-tauri/src/catalog_cache_tests.rs:23`
  - `src-tauri/src/tag_rename_tests.rs:834`

  It also changes the serialized `scan` compared with the golden `fixtures/tag-rename-dto.json` (`tag_rename_dto_results_match_golden_fixture`, `tag_rename_tests.rs:1030`). `src/native.test.ts:374` reads that fixture too.
- **Wave 3:** `tsc` includes all of `src`. A required `reconcileInMs` breaks the typed preview in `src/components/TagRenameDialog.test.tsx:43`, which no task owns.
- **Action:** name these four files in T8, T10 or T12. For Wave 1, either use narrow `cfg_attr(not(test), allow(dead_code))` attributes with a T8 step that removes them, or move the clippy gate to the end of Wave 2. An alternative is to skip serializing the Rust field when it is none and make it optional in TypeScript, which leaves the fixture alone. The plan must then define "absent" as null.
- **Verify:** run the full wave gate at the end of each wave. At the end of T8, `grep -rn "allow(dead_code)" src-tauri/src` shows only the entries that exist today.

### M3 (important): background writes can continue into a library the user has just removed
- **Scenario:** T7 checks the library once under the backend lock, then releases it. Up to 200 sidecar writes follow. `remove_library` takes only the backend lock, so removal succeeds while writes continue.
- Today's writers prevent this on purpose: `backend.rs:1849` ("removal cannot race approval") and `tag_rename.rs:1695`. T9 opens the same gap once it releases the backend lock.
- **Action:** before every sidecar write, briefly take the backend lock and confirm the library ID and root, then release it. Stop if either changed. Do not make `remove_library` wait on the sidecar lock: it is a synchronous command. State the changed invariant in the ADR and `CLAUDE.md`.
- **Verify:** remove the library from inside the first write's seam and assert there is no second write. Repeat for Delete.

### M4 (important): one pass can hold the sidecar lock for up to 200 writes, with no way to stop it
- **Scenario:** a folder of files is moved in Explorer on a cloud or network drive. The user edits a tag while reconcile runs. The edit waits for the whole pass. Each write reads the sidecar twice and syncs to disk (`manifest.rs`, `write_atomic` and `write_atomic_with_replace`), on top of the per-action checks.
- R8 says cleanup is never in the user's way. `setRefreshBlocked(true)` cancels only a registered scan (`useLibrary.ts:316`), and `reconcile_missing` is not registered, so opening a dialog does not stop it.
- **Action:** hold the guard per unit of work: one sidecar, or the two sidecars of one move. Release it between units. Give the command a run ID, register it in `scan_cancellations` like a refresh, and check the flag between units, so blocking the UI, a manual scan and update install all stop it. Update T10's "only the library ID" text to match.
- **Verify:** with a slow writer seam, an edit completes after the current unit, and a cancel stops before the next one.

### M5 (important): the plan's generation, and what happens when a plan is refused, are undefined
- **Scenario A:** `commit_scan` itself calls `note_mutation` (`backend.rs:431`). If T8 stores the `generation` that `refresh_blocking` captured at its start, every plan from a refresh that committed is already stale.
- **Scenario B:** any settings write, such as a theme change or a pin, advances the generation (`update_locked`, `backend.rs:740`). The plan is refused and returns zeros. T11 does not retry on zeros, so the change waits for the next regular refresh, up to 5 minutes.
- **Scenario C:** an `unchanged` reply with `reconcileInMs` 0 arrives while the UI is blocked. T11 defines no follow-up, so the due work is forgotten. `recoverStale` (`useLibrary.ts:417`) also ignores the new field.
- **Action:**
  - Capture the generation under the same backend lock, after `commit_scan`, or the unchanged value when nothing was committed.
  - Drop the backend guard explicitly on both paths. Today it lives to the end of the function when `committed` is false (`backend.rs:2180`), and `observe` must not run under it.
  - Return a status that separates "plan out of date" from "nothing done" and "failed". Re-arm the scheduler for the first case and for scenario C.
- **Verify:** a refresh that commits, followed directly by reconcile, moves the entry. A theme change between them leads to one retry. A blocked zero reply runs after unblocking.

### M6 (important): Delete writes sidecars after its last `note_mutation`
- **Scenario:** `invalidate_completed_snapshot_targets` advances the generation while the backend lock is held (`asset_operations.rs:302`). T9 then releases that lock, saves copies and writes sidecars. A scan or refresh that starts in between reads the old sidecar and still sees a current generation, so it commits a Missing row.
- `CLAUDE.md` requires every metadata write path to call the hook. T9 does not mention it.
- **Action:** in T9, call `note_mutation` again under the backend lock after the last sidecar write, including on partial failure.
- **Verify:** start a refresh through the seam between the copy save and the sidecar write. It must report `stale`.

### M7 (important): updates to the sightings file have no ordering or read-modify-write rule
- **Scenario:** scans, `reconcile_missing` and Delete all load, change and save the same file. T7 saves at step 3 and again at step 6. A manual scan can finish in between, because it takes no sidecar guard, and the second save overwrites its observations. A slower, older scan can also overwrite a newer one, for example by marking a present file as missing again and shortening its wait.
- `catalog_cache.rs` solves this with a commit sequence. The sightings design copies the file format but not the sequence.
- `remove_library` runs on the main thread and will wait for this lock. If reconcile holds the sightings lock across library writes, the window freezes.
- **Action:**
  - Do every update as load, change and save under one short sightings lock.
  - Ignore observations older than the newest applied sequence.
  - Never hold this lock during a library-volume call.
  - Name the lock that protects the in-memory plan.
  - Say whether an incomplete scan may start the "first missing" clock. The design requires two complete scans.
- **Verify:** apply two observations out of order and assert that the newer one wins. Interleave a scan's save between T7's steps 3 and 6.

### M8 (important): case-only renames would be refused by the apply step
- **Scenario:** `Dragon.stl` becomes `dragon.stl` on APFS or NTFS. The old path still opens. T3 detects this from the folder listing, but T7 step 2 only says "the old name is still gone". The repo's existing check for that is `symlink_metadata` returning not found (`milestone5.rs`, `prepare_missing_source`), which would fail every time. R2 promises this case, and T7 has no apply test for it.
- **Action:** in T7, recheck by listing the folder and comparing exact names for moves. Keep the "not found" check for removals.
- **Verify:** add `reconcile_apply_case_only_rename` on a case-insensitive volume.

### M9 (important): a sidecar that was skipped during the scan looks like one with no entries
- **Scenario:** a folder is listed, but its check right before the sidecar read fails. The scan silently continues with no issue (`backend.rs:2943`). Under T5, an entry "no longer in a readable sidecar" loses its record, so it stays Missing forever. The folder's files also look untagged, so they can be chosen as move targets.
- **Action:** add a third state, "sidecar not read", to `ScanObservations`. Treat it like a blocked sidecar and as an incomplete scan.
- **Verify:** an `observe` test and a planner test with that state.

### M10 (important): Windows code gets no compile check until Wave 4, and a push to this branch starts no check
- `windows-checks.yml` runs on pushes to `main` and `ci/windows-*`, on pull requests to `main`, and by manual dispatch. Pushing `feature/missing-entry-cleanup` runs nothing, so T14's "Windows checks pass on the pushed commit" cannot happen as described.
- T2 adds unsafe Windows code that three waves then build on.
- **Action:** name the trigger in T14: a `ci/windows-*` branch, or `gh workflow run windows-checks.yml --ref <branch>` after a push. Ask the owner for one such run right after Wave 1.
- **Verify:** a run URL and SHA recorded after Wave 1 and again at T14.

### M11 (important): several planned tests have no seam to build on
- `refresh_blocking` has seams for before-validate and after-scan, but no clock. `reconcile_refresh_unchanged_still_advances_the_wait` needs one.
- T7's tests need a sidecar writer seam, a sightings-save seam and a clock. T7 names none.
- `delete_assets_with_dispatcher` has only the Trash seam. T9 needs a sidecar writer and a failing copy save.
- **Action:** specify `reconcile_with(state, now, writer, save)` and a matching inner Delete function, following `bulk_edit_tags_with_writer`. Keep the current test entry points as wrappers.
- **Verify:** the tests named in T7, T8 and T9 compile without real sleeps longer than those in existing tests.

### M12 (minor): the S3 stop check measures only part of the new cost
- The benchmark times `scan_tree` on untagged files (`backend.rs:4936`). It leaves out `observe`, `plan` and the synced sightings save, which T8 runs before every scan and refresh returns. It also omits the extra folder handle on Windows.
- **Action:** record the baseline before T3. Repeat at the end of T8 with many tagged entries. Run it once on Windows.
- **Verify:** both results in `docs/progress-log.md`.

### M13 (minor): T13's search misses other statements of the old rules
- Not matched by its grep:
  - `README.md:15` ("no automatic deletion/repair")
  - `docs/manual-test-plan.md:119` ("remaining sidecars unchanged")
  - "No asset hashing, automatic matching" in the `edit_tags` section of `docs/metadata-format.md`
  - the comment "Trash does not edit metadata" at `asset_operations.rs:44`
- **Action:** list them in T9 and T13, and widen the grep.
- **Verify:** the widened grep finds nothing outside `docs/design/` and dated log entries.

## Recommendation

Revise the design and plan, then hash and review them again before Wave 1.

1. Fix M1 and M2 first. M1 is a tag-loss path, and M2 stops every wave gate.
2. Resolve M3, M4, M5 and M7 together as one short concurrency section in the design: who holds which lock, for how long, what is rechecked before each write, how a run is cancelled, and which generation and sequence bind a plan.
3. Put M6, M8, M9 and M11 into T9, T7, T3/T5 and T7–T9 as named operations and tests.
4. Fix the Windows trigger (M10) and ask the owner for an early Windows run.

T1 does not depend on M1 or M2. If the owner wants progress during the revision, it could start as soon as M3 and M4 settle how long the guard is held.

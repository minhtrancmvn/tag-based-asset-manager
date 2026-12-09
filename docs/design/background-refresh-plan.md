# Implementation Plan: Background library refresh

Status: approved by the user on 2026-11-12. Consultation PROCEED after 4 rounds; the round-4 execution conditions C68–C75 are applied below as the pre-dispatch patch. It was revised the same day after consultation rounds 1 to 3 (`adr/background-refresh/concerns.md`, C1–C67) and decision D1 (one delivery, watcher included). Progress on 2026-11-29: Gate S1 done for OneDrive only (no Track A; the other three services wait for T18), T1–T15 done, T16 review and fixes done (see `docs/progress-log.md`). T17 and T18 are still to run; T18 only on the user's word.

- Design: `docs/design/background-refresh.md`. ADR: `adr/background-refresh.md`. The worktree files are authoritative; the `.feature/state/` checkpoints are the first-approved versions.
- `$W` means `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/background-refresh`. Every path below is under it unless stated otherwise.
- Line numbers cite `feature/usage-analytics` (689925d), the code this work rebases onto. Find symbols by name.

## Rules for every task

- **Branches and order.** Code starts only after PR #21 merges.
  - Track A uses branch `fix/windows-cloud-placeholders` from the new `main`, and runs only if Gate S1 confirms the problem.
  - Track B uses `feature/background-refresh`, rebased onto `main` after #21 merges and again after Track A merges.
  - Failing test first wherever a task names tests.
- **GitNexus.**
  - Run `impact` before editing an existing symbol, and report it. Stop and tell the user on HIGH or CRITICAL. This applies to `cancel_scan`, `scan_library`, `scan_tree_cancellable`, `record_edit_snapshot`, `activate_library`, `choose_library` and `remove_library`.
  - Run `detect_changes` before each commit.
  - Pass `repo` and `worktree` as the worktree path.
  - Run `analyze` in the worktree before the first code task, with `CLAUDE.md`/`AGENTS.md` backed up and restored around it.
- **Agents.** Agent calls send only `description`, `prompt`, `subagent_type` and `model`. Rust stays in the main session. Verify all agent output.
- **Native checks.**
  - Never touch the user's real libraries or app data (`com.tagbasedassetmanager.desktop`), or `fixtures/sample-library/`.
  - Use disposable libraries only. The macOS test identifier is `com.tagbasedassetmanager.refreshcheck`.
  - Create disposable `TAM-refresh-check` folders in cloud services only with the user's OK, and delete them afterwards.
  - The main session writes the scripts for anything on the user's Windows PC; the user runs them.
- **UI automation.** Check that the test app is frontmost before every keystroke or click. The guarded helpers stop otherwise.
- **Commits.** Local commits per wave. No push, PR, merge or release without the user saying so. Commit the ADR, design and plan. Don't commit `.adr-session.json` or `adr/background-refresh/`.
- **Gates.**
  - Each named gate lists the test names it ran.
  - Unique prefixes: Rust `refresh_library_`, `catalog_token_`, `watch_`, `placeholder_`, `cancel_scan_async_`; Vitest `background refresh`.
  - A filter that matches nothing, or matches unrelated tests, doesn't count.
  - Every wave ends with `cargo test`, `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm build` all green.
- **Proof must be current.**
  - Each native proof (A6, T17, T18) records the commit SHA it ran at.
  - Before the merge go-ahead, run `git diff --exit-code <proof-sha> HEAD -- src-tauri/ src/ fixtures/ package.json pnpm-lock.yaml vite.config.ts index.html tsconfig*.json .github/workflows/`. A non-empty diff means repeating that proof; a rebase counts.
  - Reviews and deterministic gates run before native proofs.

## Decisions made while planning

1. **Two PRs, both after #21.** Track A first, then Track B. Merging either before #21 would void #21's proofs.
2. **New command `refresh_library`.** `scan_library` keeps its signature and behavior. Both share `commit_scan`.
3. **Staleness reuses `RenameState::current_generation()`** (tag_rename.rs:261). No new counter.
4. **The catalog token is computed in `scan_tree_cancellable`** and sealed again after any later row mutation.
5. **The watcher has its own junk list,** matched by path component, never `backend::ignored` (C1, C51).
6. **No library-volume file system call under `Inner` on background paths** (C27, C59). That means root validation, traversal and sidecar reads. The app-data settings write in `commit_scan` stays under the lock, as in `scan_library`. `cancel_scan` becomes async with the same name and arguments, so the `native.test.ts` pins hold.
7. **S2/S4 run before T5.** Their results fill `NO_ALERT_ROOT_PREFIXES`/`NO_ALERT_FS_NAMES` (C37, C43).
8. **Visibility uses `document.visibilityState` and, in desktop builds, the native window's minimized state.** T17/T18 record what each webview reports for minimized and for covered windows. T18 found that WebView2 on Windows keeps `visibilityState` "visible" for a minimized window, so the watch stayed armed and parent-folder renames were refused (REFRESH-10). The app now also asks `isMinimized()` on every resize and focus change, using permissions `core:default` already grants.
9. **An open validation report is left as is.**
10. **Self-induced refresh after edits is accepted for v1** (C35).

## Gate S1: Windows in-app evidence (tonight, the user)

Steps:
1. Install the #21 test app.
2. Add a OneDrive folder as a library, and if easy Dropbox, iCloud Drive and Google Drive for desktop folders too.
3. Record whether files and subfolders appear. Note any issues such as "Directory changed to symlink or non-directory" or "Manifest is not a safe regular file".

Supporting evidence: `Get-Item <path> | Select-Object FullName, Attributes`, `fsutil reparsepoint query <path>`, the Google Drive mode, and whether a GitHub (NSIS) copy is installed.

Outcomes:
- **The app shows the problem:** Track A, process mode first (A1).
- **The app doesn't show it, but PowerShell does:** Track A is dropped, and R10 closes as "not needed (in-app S1 evidence)". T18 then runs the CLOUD-W rows in both packagings. If only the NSIS build shows the problem, Track A comes back before Track B merges, and Gate C runs again.
- **Unclear:** stop and decide with the user.

## Gate S2/S4: alert probes (zero code, before T5)

- **S2, macOS, this Mac, with the user's OK.**
  - Create `TAM-refresh-check` in Dropbox, OneDrive-Personal, CloudMounter-GDrive and iCloud Drive.
  - Watch each with a scratch FSEvents probe outside the repo: `/usr/bin/python3` with `ctypes` on CoreServices `FSEventStreamCreate`. It prints event flags and counts only, never paths.
  - The user changes files from the web or phone. Record events yes/no, latency, and whether `ls -lO` shows `dataless` before and after a metadata-only `stat`.
  - Delete the folders afterwards.
- **S4, Windows, the user.** A PowerShell `System.IO.FileSystemWatcher` with `IncludeSubdirectories` on `TAM-refresh-check` in each service, including the Google Drive for desktop mode. It prints event types and counts only. Record events yes/no and latency.
- **Result:** no-alert services go into `NO_ALERT_ROOT_PREFIXES` (macOS root-path prefixes such as `~/Library/CloudStorage/<Vendor>-`) or `NO_ALERT_FS_NAMES` (Windows file system names) in T5.

## Gate C: design consultation

Run `/adr-consultation` on the revised ADR, design and this plan. Product code in either track starts only after `adr/background-refresh/synthesis.md` says PROCEED. If S1, S2 or S4 change the design, the consultation runs again on the changed inputs.

## Track A: Windows cloud placeholders (only if S1 confirms)

### A1: Process placeholder mode
- **Agent**: main session
- **Dependencies**: S1, Gate C
- **Duration**: 5 min
- **Files**: `$W/src-tauri/Cargo.toml`, `$W/src-tauri/Cargo.lock`, `$W/src-tauri/src/placeholders.rs` (new), `$W/src-tauri/src/lib.rs`
- **Operations**:
  - Add the `Win32_System_LibraryLoader` feature to the Windows `windows-sys` dependency (Cargo.toml:45).
  - Add `#[cfg(windows)] pub fn disguise_cloud_placeholders() -> Result<i8, &'static str>`:
    - `GetModuleHandleW("ntdll.dll")`, then `GetProcAddress(…, "RtlSetProcessPlaceholderCompatibilityMode")`;
    - a missing export gives `Err("unsupported")`;
    - call it with `1` (`PHCM_DISGUISE_PLACEHOLDER`). A negative return gives `Err("failed")`; otherwise `Ok(previous)`.
  - Call it first in `run()` on Windows, ignoring errors.
  - Add a pure `fn placeholder_mode_result(raw: i8) -> Result<i8, &'static str>`, with tests prefixed `placeholder_` for 0, 1, 2, −1 and −2.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml placeholder_` lists 5 tests, and clippy is clean.
- **Parallel-safe**: false

### A1b: Tag classifier fallback (only if A6 shows A1 doesn't help)
- **Agent**: main session
- **Dependencies**: A6 failure with A1
- **Duration**: 5 + 5 min
- **Files**: `$W/src-tauri/src/placeholders.rs`, `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/manifest.rs`, `$W/src-tauri/src/milestone5.rs`, `$W/src-tauri/src/asset_operations.rs`, `$W/src-tauri/src/tag_rename.rs`
- **Operations**:
  - Add a pure `reparse_tag_allowed(tag) = tag & 0xFFFF_0FFF == 0x9000_001A`.
    - Tests return true for `0x9000_001A`, `0x9000_101A` and `0x9000_F01A`.
    - Tests return false for `0xA000_000C`, `0xA000_0003`, `0x8000_0013`, `0x8000_0017`, `0x8000_001B`, `0` and `0xFFFF_FFFF`.
  - Add Windows `reparse_allowed_at(path)`: open with `access_mode(0)` and `FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS`, then `GetFileInformationByHandleEx(FileAttributeTagInfo)`. Any error gives false.
  - Route all three guard families through it, each refusing `is_symlink()` first:
    - `reject_reparse_or_symlink(path, meta)` at its 13 non-test sites: backend.rs ×9 (402, 657, 1238, 1758, 1773, 1833, 1858, 1945, 2090), asset_operations.rs:250, milestone5.rs:67 and 876, and tag_rename.rs:1275;
    - `manifest::reject_manifest_metadata` (manifest.rs:240-247);
    - `milestone5::target_has_single_link`'s `0x0400` test.
- **Verification**:
  - `grep -n 'reject_reparse_or_symlink(' src-tauri/src/*.rs | grep -v _tests | grep -v 'fn '` lists 13 lines.
  - `placeholder_` tests are listed, and Windows CI is green.
- **Parallel-safe**: false

### A2: Windows tests
- **Agent**: main session
- **Dependencies**: A1 (A1b if used)
- **Duration**: 5 min
- **Files**: `$W/src-tauri/src/placeholders.rs` (tests), `$W/src-tauri/src/backend.rs` (tests)
- **Operations**: `#[cfg(windows)]` tests prefixed `placeholder_`. Each calls `disguise_cloud_placeholders()` first, because test threads share the process.
  - A tempdir junction (`cmd /C mklink /J`) inside a library is still refused, with the existing issue.
  - A plain file and folder scan normally.
  - The mode call never panics.
  - (A1b) Manifest read, `write_atomic` and the link check refuse a junction-backed path.
  - Real file system tests use generous timeouts.
- **Verification**: the Windows CI run lists these names as passed.
- **Parallel-safe**: false

### A3: CI builds
- **Agent**: main session
- **Dependencies**: A2, the user's go to push
- **Duration**: 2 min
- **Files**: none
- **Operations**: push the branch. Then either open the PR, or run `gh workflow run windows-checks.yml --ref fix/windows-cloud-placeholders` and `gh workflow run store-msix.yml --ref fix/windows-cloud-placeholders`. Windows CI triggers only on PRs, `ci/windows-*` branches or dispatch.
- **Verification**: run URLs for both workflows, green.
- **Parallel-safe**: false

### A4: Docs
- **Agent**: technical-documentation-engineer (Sonnet)
- **Dependencies**: A2
- **Duration**: 4 min
- **Files**: `$W/CLAUDE.md`, `$W/README.md`, `$W/docs/manual-test-plan.md`, `$W/docs/progress-log.md`
- **Operations**:
  - CLAUDE.md: one sentence on how Windows cloud placeholders are handled; symlinks, junctions and mount points are still refused.
  - README: fix the OneDrive placeholder statement (README.md:177).
  - Test plan: update PLATFORM-05's expected result (line 239). Add CLOUD-W-01 to -07: library per service; online-only stays online-only; tag edit; online-only sidecar read; reconnect; Trash; junction refused.
  - Progress log: a new dated entry with the S1 evidence.
- **Verification**: `grep -n 'placeholder' CLAUDE.md README.md` shows the text, and the test plan has 7 CLOUD-W rows plus a changed PLATFORM-05.
- **Parallel-safe**: true (with A2)

### A5: Review and gates
- **Agent**: reviewer-skeptical-senior and reviewer-silent-failures (Opus), then the main session
- **Dependencies**: A3, A4
- **Duration**: 5 min
- **Files**: none new
- **Operations**: review `git diff main...HEAD`, apply findings test-first, then run the full local gates.
- **Verification**: verdicts recorded, all gates exit 0, CI green.
- **Parallel-safe**: false

### A6: Windows native proof
- **Agent**: main session guiding the user
- **Dependencies**: A5
- **Duration**: ~5 min per service
- **Files**: results in `$W/docs/manual-test-plan.md` and `$W/docs/progress-log.md`
- **Operations**: install both packagings (isolation per Open Question 1), run CLOUD-W-01 to -07 per service, and record the SHA. If A1 doesn't make placeholders scan, do A1b, A2 and A5, then repeat. Clean up.
- **Verification**: every row has a result and SHA for both packagings, and cleanup is confirmed.
- **Parallel-safe**: false

### A7: Merge
- **Agent**: main session
- **Dependencies**: A6, the user's go
- **Duration**: 2 min
- **Files**: none
- **Operations**: check proof currency, then merge.
- **Verification**: the diff is empty and CI is green.
- **Parallel-safe**: false

## Track B, Wave 1: Rust core (sequential)

### T1: Catalog token on all sides, and `commit_scan`
- **Agent**: main session
- **Dependencies**: Gate C; Track A merged or dropped; rebase done
- **Duration**: 5 + 5 min
- **Files**: `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/milestone5.rs`, `$W/src-tauri/src/milestone5_tests.rs`, `$W/src-tauri/src/tag_rename_tests.rs`, `$W/fixtures/tag-rename-dto.json`, `$W/src/types.ts`, `$W/src/native.test.ts`, `$W/src/components/TagRenameDialog.test.tsx`, `$W/src/useLibrary.test.tsx`, `$W/src/App.test.tsx`
- **Operations**:
  - Add `fn catalog_token(assets: &[Asset], issues: &[ScanIssue]) -> String`: clone the issues, sort them by `(path, message, details)`, then hex SHA-256 of `serde_json::to_vec(&(assets, sorted))`.
  - Add `fn seal_token(result: &mut ScanResult)`.
  - Add `pub catalog_token: String` to `ScanResult` (camelCase `catalogToken`), set where `scan_tree_cancellable` builds the result, after sorting.
  - In `milestone5.rs`, call `seal_token` after the repair fallbacks mutate rows (milestone5.rs:540-560 and 655-675).
  - Add `token: String` to `EditSnapshot`, set in `record_edit_snapshot`.
  - Move `scan_library`'s post-scan locked block (backend.rs:1647-1667) into `fn commit_scan(inner, library_id, root, result) -> Result<bool, AppError>`. It returns `Ok(false)` when the library or root no longer matches. `scan_library` behavior is unchanged.
  - Contract on all sides (C34):
    - Rust struct literals (tag_rename_tests.rs:856, 890);
    - `fixtures/tag-rename-dto.json` (`preview.scan`, `retryPreview.scan`, `previewOutcomeReady.preview.scan`);
    - `types.ts` `ScanResult.catalogToken: string`;
    - `native.test.ts` `scanShape`;
    - the TS `ScanResult` literals (TagRenameDialog.test.tsx:43; useLibrary.test.tsx:13, 758; App.test.tsx:1936).
  - Tests prefixed `catalog_token_`:
    - ignores `scan_id`/`scanned_at`;
    - changes for a tag, size, `modified_at` or issue change;
    - the same for permuted issues;
    - every `scan_tree` result has a 64-hex token;
    - a repair fallback result's token equals `catalog_token` of its rows.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml catalog_token_` lists 5 tests. Full `cargo test`, `pnpm test`, `tsc` and `pnpm build` are green.
- **Parallel-safe**: false

### T2: `refresh_library` and async `cancel_scan`
- **Agent**: main session
- **Dependencies**: T1
- **Duration**: 5 + 5 + 5 min
- **Files**: `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/refresh_tests.rs` (new, declared via `#[path]`), `$W/src-tauri/src/tag_rename_tests.rs`, `$W/src-tauri/Cargo.toml`, `$W/fixtures/stale-messages.json` (new)
- **Operations**:
  - Make `cancel_scan` `pub async fn`, with its body in `spawn_blocking` and the same arguments and result. Run `impact` first.
  - Keep a sync `pub(crate) fn cancel_scan_domain(state: &BackendState, library_id, scan_id) -> CommandResult<bool>` for both the command and the existing sync callers at tag_rename_tests.rs:2091 and 2131, which switch to it.
  - Add the off-by-default Cargo feature `refresh-debug-counter`. Under `cfg(feature)` it keeps an `AtomicU64` of refresh starts, logged as a count only (C60).
  - Add `RefreshOutcome { status: &'static str, committed: bool, result: Option<ScanResult> }` (camelCase). `status` is `unchanged`, `changed`, `stale` or `cancelled`.
  - Add `struct RefreshRegistration`. Its `Drop` locks poison-tolerantly and removes `(library_id, scan_id)` only if `Arc::ptr_eq`.
  - Add `fn refresh_blocking(state, library_id, scan_id, known_token: Option<&str>, before_validate: impl FnOnce(), after_scan: impl FnOnce()) -> Result<RefreshOutcome, AppError>`:
    1. Under the lock: `startup_issue` check; find the library; copy `root_path` text; read `current_generation()`; insert the cancellation `Arc`. Then drop the lock and create the `RefreshRegistration` (deadlock rule, tag_rename.rs:560-565).
    2. Call `before_validate()` (test seam). Then, outside the lock, run `validate_root(&root)`: `canonical != root` gives `AppError::scan(&root, "Approved library root path changed")`, and errors give `AppError::scan`. Then `scan_tree_cancellable` with a no-op progress: `SCAN_CANCELLED` gives `cancelled`.
    3. Call `after_scan()` (test seam).
    4. Lock again:
       - cancelled → `cancelled`;
       - generation changed, or the library's stored `root_path` changed → `stale`;
       - the snapshot's root or token differs → `commit_scan`; `Ok(false)` gives `stale`, and `committed = true`;
       - `known_token != Some(token)` → `changed` with the result;
       - otherwise → `unchanged`.
  - Add `#[tauri::command] pub async fn refresh_library(library_id, scan_id, known_token: Option<String>, state)`, which runs `refresh_blocking` in `spawn_blocking`.
  - Rule: no library-volume file system call while holding `Inner` in this path. The `commit_scan` settings write stays under the lock.
  - Tests prefixed `refresh_library_`:
    - **Token cases:**
      - equal token gives `unchanged`, with settings bytes and generation unchanged;
      - an added file gives `changed`, `committed`;
      - known `None` with an equal snapshot gives `changed`, not committed, with no settings write and no bump;
      - after a rename preview (snapshot recorded) plus an added file, the pre-preview token gives `changed`;
      - the same after `reconnect_targets`.
    - **Race and lock cases:**
      - `after_scan` calls `note_mutation`, giving `stale` with nothing committed;
      - `cancel_scan` gives `cancelled`;
      - a missing root gives `Err` "Could not scan library", and the snapshot is kept;
      - while `before_validate` blocks on a channel, `BackendState::mutate` on another thread returns within 100 ms;
      - after `edit_tags`, a refresh with known `None` gives `changed` committed once, then the same token gives `unchanged` with stable settings and generation (C35).
    - **Cleanup:** `scan_cancellations` is empty after every outcome, and `with_update_install_lock` succeeds afterwards.
  - Test `cancel_scan_async_does_not_block`: another thread holds `inner`. Build the real `cancel_scan` command future and poll it once with a noop waker; that poll returns `Pending` within 100 ms. After the lock is released, the future completes with `true`.
  - Test `refresh_library_stale_messages_pinned`, placed in `refresh_tests.rs` so the scanned files don't contain the test's own search strings (C74):
    - it builds its needles with `concat!("rescan before ", "editing")` and `concat!("rescan before ", "deleting")`;
    - `include_str!` reads `backend.rs`, `manifest.rs`, `asset_operations.rs`, `milestone5.rs` and `tag_rename.rs` and extracts every string literal containing either needle, except those starting with `Duplicate metadata UUID`;
    - it deduplicates them and asserts they equal `fixtures/stale-messages.json`, which holds these 7 entries:
      - `Asset was absent during scan; rescan before deleting`
      - `Asset changed since scan; rescan before deleting`
      - `Metadata changed since scan; rescan before editing`
      - `Manifest changed since scan; rescan before editing`
      - `Manifest changed before replacement; rescan before editing`
      - `Asset was blocked, missing or absent during scan; rescan before editing`
      - `Manifest changed during bulk preflight; rescan before editing`
  - Test `refresh_library_debug_counter_off_by_default`: without the feature, the counter symbol is absent (a `cfg` compile test).
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml refresh_library_` lists at least 13 tests, and `cancel_scan_async_` lists 1. The existing `tag_rename` cancel tests still pass. The full suite is green, and the `native.test.ts` `cancel` pins still pass. `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features refresh-debug-counter -- -D warnings` exits 0, because CI never builds that feature (C74).
- **Parallel-safe**: false

### T3: Scan-cost benchmark (S3)
- **Agent**: main session
- **Dependencies**: T1
- **Duration**: 5 min plus runs
- **Files**: `$W/src-tauri/src/backend.rs` (tests), `$W/.github/workflows/windows-checks.yml` (on the `ci/windows-bench` branch only, never merged), results in `$W/docs/progress-log.md`
- **Operations**:
  - Add an `#[ignore]` test `refresh_library_scan_cost_benchmark`. It reads `TAM_BENCH_ROOT` (a tempdir by default) and `TAM_BENCH_SIZES` (default `1000,10000,50000`), creates the files 100 per folder in a fresh subfolder, times `scan_tree` plus the token, prints the timings, and deletes its subfolder.
  - Run it locally.
  - With the user's OK, run it once on macOS with `TAM_BENCH_ROOT` in a CloudMounter-GDrive `TAM-refresh-check` folder, at 10k.
  - Windows (C50, C65), with the user's go to push:
    1. On a branch-only `ci/windows-bench` commit, add a workflow step that runs `cargo test --release --no-run --message-format=json` and uploads the test executable as an artifact.
    2. The main session writes a PowerShell runner that sets `TAM_BENCH_ROOT` to a OneDrive `TAM-refresh-check` folder and `TAM_BENCH_SIZES=10000`, then runs `<exe> refresh_library_scan_cost_benchmark --ignored --nocapture`. The user runs it.
  - Every run, macOS included, uses the release profile (`cargo test --release`), so the thresholds compare like with like.
  - Delete the folders afterwards.
- **Verification**:
  - Timings are recorded before T5.
  - Stop and ask the user if any of these is true: local 10k over 2 s; cloud 10k over 5 s on either OS.
- **Parallel-safe**: false

### T4: Dependency audit (S5)
- **Agent**: reviewer-dependency-audit (Opus)
- **Dependencies**: none (before T6)
- **Duration**: 5 min
- **Files**: report only
- **Operations**:
  - Audit `notify` 8.x: license, maintenance, advisories, default features per OS, and transitive crates with their licenses. Recommend the exact version and features.
  - Confirm the `libc` version already locked, and its license.
  - The main session then runs a scratch-copy `cargo add`, `cargo audit` and `cargo tree -i`, and shows the user the new-package list.
- **Verification**: the user approves the versions, features and packages.
- **Parallel-safe**: true

### T5: Coalescer, junk filter, volume classifier (pure)
- **Agent**: main session
- **Dependencies**: T2, S2/S4 recorded
- **Duration**: 5 + 5 min
- **Files**: `$W/src-tauri/src/watch.rs` (new), `$W/src-tauri/src/watch_tests.rs` (new), `$W/src-tauri/src/lib.rs` (`mod watch;`)
- **Operations**:
  - Use the `usage.rs` deny-lints, and declare tests via `#[path = "watch_tests.rs"]`.
  - **`Coalescer`** has `last_event`, `pending_since: Option<Instant>` and `last_sent`.
    - `on_event(now)` sets `last_event` and sets `pending_since` if it is `None`.
    - `poll(now) -> bool` returns true iff all three hold:
      - `pending_since.is_some()`;
      - `last_sent` is `None` or `now - last_sent >= 30 s`;
      - `now - last_event >= 2 s` or `now - pending_since >= 30 s`.
    - On true, it clears `pending_since` and sets `last_sent`.
  - **`fn event_is_relevant(paths: &[PathBuf], excluded_dirs: &[PathBuf]) -> bool`.** `excluded_dirs` and `home` are canonicalized by the caller (T7), so Windows `\\?\` prefixes match event paths. A path is junk if:
    - it is under any `excluded_dirs` entry (the app's data, local-data and cache folders); or
    - any of its components is `$RECYCLE.BIN`, `.Spotlight-V100` or `.Trashes`; or
    - its file name is `.DS_Store` or `Thumbs.db`, or starts with `.asset-tags.tmp-` or `.settings-`.

    Relevant if any path is not junk, or the list is empty. Never call `backend::ignored`.
  - **Volumes.**
    - `enum VolumeKind { Local, NonLocal, NoAlerts }`.
    - Pure `fn classify(root: &Path, fs_name: &str, local: bool, home: &Path) -> VolumeKind` checks, in order: `NO_ALERT_ROOT_PREFIXES` (relative to `home`, matched on the approved root only), then `NO_ALERT_FS_NAMES`, then `local`.
    - OS wrappers:
      - macOS: `libc::statfs` with `MNT_LOCAL` and `f_fstypename`.
      - Windows: `GetVolumePathNameW`, then `GetDriveTypeW` (`DRIVE_FIXED` is local) and the `GetVolumeInformationW` file system name.
  - **`WatchSignal { token: u64, kind: SignalKind }`.** `SignalKind` is `Changed` or `Degraded { reason }`. Reasons are `watch-unavailable`, `watch-error`, `volume-non-local`, `volume-no-alerts` and `watcher-disabled` (Mac kill switch). Pure `fn reason_is_transient(reason) -> bool`: true for `watch-unavailable` and `watch-error` only.
  - Tests prefixed `watch_`:
    - **Coalescer cases:**
      - a single event fires at 2 s;
      - continuous events every 500 ms fire first at 30 s;
      - events every 3 s for 120 s give at most 5 signals;
      - after one signal and 60 s idle, 3 events over 1 s give one signal at last-event + 2 s;
      - no events give nothing.
    - **Junk filter cases:**
      - `.asset-tags.json`, `.asset-tags (1).json` and `.asset-tags-PC.json` are relevant;
      - `.asset-tags.tmp-x` with `.DS_Store` is not;
      - a path under an excluded directory is not;
      - `X/$RECYCLE.BIN/a.stl` and `X/.Spotlight-V100/store.db` are not.
    - **Classifier cases:** `smbfs`/non-local gives `NonLocal`; `apfs`/local gives `Local`; a root under a no-alert prefix gives `NoAlerts`; a root outside it gives `Local`.
    - **Transient reasons:** `reason_is_transient` for each reason.
    - **Serde golden:** both signal kinds serialize to exact JSON.
- **Verification**: `cargo test --manifest-path src-tauri/Cargo.toml watch_` lists at least 15 tests, and clippy is clean.
- **Parallel-safe**: false

### T6: Watcher thread
- **Agent**: main session
- **Dependencies**: T4 approved, T5
- **Duration**: 5 min
- **Files**: `$W/src-tauri/Cargo.toml`, `$W/src-tauri/Cargo.lock`, `$W/src-tauri/src/watch.rs`, `$W/src-tauri/src/watch_tests.rs`
- **Operations**:
  - Add exactly the approved lines (audit, 2026-11-12):
    - `notify = { version = "=9.0.0", default-features = false, features = ["macos_fsevent"] }` under `[dependencies]` (8.2.2 at first; 9.0.0 after the 2026-11-28 re-audit, which adds xxhash-rust and moves notify-types to 2.3.1);
    - `libc = "0.2"` under `[target.'cfg(target_os = "macos")'.dependencies]`, via `cargo add libc@0.2 --target 'cfg(target_os = "macos")'` (a bare `cargo add` bumps the lock).

    The `Cargo.lock` diff must add exactly 7 packages (notify, notify-types, objc2-core-services, inotify, inotify-sys, kqueue, kqueue-sys), with libc still at 0.2.190.
  - `LibraryWatcher::start(root, excluded_dirs, token, sink: impl Fn(WatchSignal) + Send + 'static) -> Result<Self, &'static str>`:
    - create `notify::recommended_watcher` with an `mpsc` sender, then `watch(root, Recursive)`;
    - the thread loops on `recv_timeout(250 ms)`, checking `stop` at the start of every pass and exiting if it is set (C66):
      - `Err(Timeout)`: nothing;
      - `Err(Disconnected)`: exit;
      - `Ok(Ok(event))`: if `event.need_rescan()` or it is relevant, call `on_event(now)`;
      - `Ok(Err(_))`: send `Degraded{"watch-error"}` once and exit. notify 9.0.0 delivers Windows read failures here; FSEvents never does. The branch is tested through the injected event source.
      - after each case: `if poll(now) { sink(Changed) }`.
    - `Drop` sets `stop`, drops the watcher and joins.
  - Tests prefixed `watch_`, with real file system timeouts of 10 s (20 s on Windows):
    - creating a file in a tempdir gives `Changed` (assert only the signal, never the first event's path: FSEvents may first report the new temp root);
    - a `.asset-tags.json`-only write gives `Changed`;
    - an idle watcher stays armed through 2 s of timeouts with no `Degraded`;
    - after drop, the thread is joined within 5 s (join on a helper thread and wait on a channel, so a hang fails instead of blocking);
    - a missing path gives `Err`.
- **Verification**: `cargo test … watch_` passes, including the real file system tests. Clippy is clean, and the `Cargo.lock` diff shows only the approved packages.
- **Parallel-safe**: false

### T7: Watch state, tokens, commands, disarm
- **Agent**: main session
- **Dependencies**: T6
- **Duration**: 5 + 5 min
- **Files**: `$W/src-tauri/src/watch.rs`, `$W/src-tauri/src/watch_tests.rs`, `$W/src-tauri/src/backend.rs`, `$W/src-tauri/src/lib.rs`, `$W/src-tauri/build.rs` (`cargo:rerun-if-env-changed=TAG_ASSET_MANAGER_MAC_WATCHER`), `$W/.github/workflows/` release workflows (pass the repository variable `MAC_WATCHER` as `TAG_ASSET_MANAGER_MAC_WATCHER`; unset means on)
- **Operations**:
  - `BackendState::watch_root_text(library_id) -> Result<(String, PathBuf), AppError>` returns the stored root text and the settings directory, under the lock, with no file system calls.
  - Fields:
    - `WatchState { inner: Mutex<Watches>, next: AtomicU64 }`. `next` starts at 1, and `fetch_add(1)` returns each token, so `next - 1` is the highest token allocated (0 before any) (R6-K2);
    - `Watches { active: Option<ActiveWatch>, fence: u64 }`;
    - `ActiveWatch { token, library_id, watcher: LibraryWatcher }`.
  - Domain functions (tests call these with `&WatchState`):
    - `arm(state, token, library_id, root, excluded, sink)`:
      - starts the watcher outside the lock;
      - then, under the lock, installs it only if `token > fence` and `token > active.token`; otherwise returns it for dropping;
      - the replaced or rejected watcher is returned and dropped in `spawn_blocking`, never under the lock and never on a runtime worker or the main thread.
    - `unwatch(state, token)` sets `fence = max(fence, token)` and takes the active watch if its token is `<= token`. The caller drops it in `spawn_blocking`.
    - `disarm_unless(state, active_library_id: Option<&str>)`:
      - takes the active watch if its library differs, or always when given `None`;
      - advances `fence = max(fence, next - 1)` on every call. The wrappers call it only when the active library ID changed, so an in-flight arm for a still-active library is never fenced (C61, C70; R5-K1, R5-M1).
    - `normalize_dir(path) -> PathBuf` canonicalizes outside the locks, returning the input unchanged when the folder doesn't exist. It is used for the excluded folders and `home` (C64). Known limit: a folder created after arming (for example a cache folder) stays non-verbatim on Windows until the next arm (C74).
    - An arm rejected by the fence returns `WatchArm { healthy: false, reason: "watch-unavailable" }`, so T11 re-arms instead of trusting it (C70).
  - `#[tauri::command] pub async fn watch_library(library_id, on_change: Channel<WatchSignal>, backend, watch, app) -> CommandResult<WatchArm>`:
    1. Allocate the token on entry.
    2. Get `watch_root_text`.
    3. In `spawn_blocking`: `validate_root` with canonical equal to the text, then `classify_volume`.
    4. The excluded directories are the app's data, local-data and cache folders (via `app.path()`), each passed through `normalize_dir` inside the same `spawn_blocking`. `home` goes through it too.
    5. If the volume is local, start the watcher and `arm`. Return `WatchArm { token, healthy, reason }`. `healthy` is false when start failed or the volume isn't `Local`; then send one `Degraded` with that reason.
  - `#[tauri::command] pub async fn unwatch_library(token: u64, watch)`: `unwatch`, then drop in `spawn_blocking`.
  - Disarm wrappers: in `activate_library` and `remove_library` (sync) and `choose_library` (async), only on `Ok` and only when the active library ID changed (compared before and after the command, outside `WatchState`), call `disarm_unless(new_active_id)` and drop via `tauri::async_runtime::spawn_blocking`. Never call the backend while holding `WatchState`, and never join on the main thread.
  - Register `refresh_library`, `watch_library` and `unwatch_library`; manage `WatchState` in setup.
  - Tests prefixed `watch_`:
    - two arms completing out of order leave the higher token installed;
    - an arm whose token is at or below the fence is never installed;
    - `unwatch(old)` after `arm(newer)` leaves the newer one armed;
    - `disarm_unless` keeps a matching library and drops a different one;
    - `disarm_unless(None)` drops any watch;
    - with no watch installed, an arm for library A allocated before `disarm_unless(Some(B))` and resolving after it is never installed and returns `healthy: false` with `watch-unavailable`;
    - with no watch installed, a successful `remove_library(A)` of the active library (active becomes `None`) rejects A's in-flight arm with `watch-unavailable` (R6-K1);
    - on a fresh `WatchState`, `disarm_unless(Some(C))` followed by `arm(1)` installs it (R6-K2);
    - with `TAG_ASSET_MANAGER_MAC_WATCHER=off` (a `cfg(target_os = "macos")` unit test of the pure `mac_watcher_enabled(Option<&str>)`), `watch_library` returns `healthy: false` with `watcher-disabled`, which is not transient;
    - `normalize_dir` returns a missing path unchanged;
    - an in-flight arm for A survives a successful `remove_library(B)` and a re-choose of A, and is installed (C70);
    - a fence-rejected arm returns `healthy: false` with `watch-unavailable`;
    - (`cfg(windows)`) an event path with the `\\?\` prefix under an excluded folder given without it is junk after `normalize_dir` (moved from T5, C74);
    - a failed remove (`Err`) doesn't disarm;
    - serde golden for `WatchArm` and `RefreshOutcome`.
- **Verification**: `cargo test … watch_` passes, and clippy is clean. `src-tauri/capabilities/default.json` and the CSP are unchanged (`git diff --exit-code`).
- **Parallel-safe**: false

## Track B, Wave 2: Frontend

### T8: Types and native client
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T7
- **Duration**: 4 min
- **Files**: `$W/src/types.ts`, `$W/src/native.ts`, `$W/src/native.test.ts`, `$W/src/useLibrary.test.tsx` (fake client only)
- **Operations**:
  - Types:
    - `RefreshOutcome = { status: "unchanged"|"changed"|"stale"|"cancelled"; committed: boolean; result: ScanResult | null }`;
    - `WatchSignal = { token: number; kind: "changed" } | { token: number; kind: "degraded"; reason: "watch-unavailable"|"watch-error"|"volume-non-local"|"volume-no-alerts"|"watcher-disabled" }`;
    - `WatchArm = { token: number; healthy: boolean; reason: string | null }`.
  - Add to the desktop client (no browser client exists; `isDesktop` gates it):
    - `refresh(libraryId, scanId, knownToken)`;
    - `watchLibrary(libraryId, onSignal)` (a `Channel` plus `watch_library`);
    - `unwatchLibrary(token)`.
  - Extend the fake `LibraryClient` in `useLibrary.test.tsx:15` with these methods.
  - Tests: command names and argument keys.
- **Verification**: `pnpm exec vitest run src/native.test.ts` lists the new tests, and `tsc` and `pnpm build` exit 0.
- **Parallel-safe**: false

### T9: Scheduler and blocked predicate (pure)
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T8
- **Duration**: 5 + 5 min
- **Files**: `$W/src/backgroundRefresh.ts` (new), `$W/src/backgroundRefresh.test.ts` (new)
- **Operations**:
  - `isRefreshBlocked(flags)` is true if any field is true. The fields are:
    - `loading`, `scanning`, `operationBusy`, `installingUpdate`, `updateDialogOpen`;
    - `otherDialogOpen`, `usageDialogOpen`;
    - `notesDraftOpen`, `tagInputDraft`, `notesSaving`, `tagSaving`, `bulkEditing`, `deleting`, `recoveryBusy`, `actionBusy`;
    - `savingTheme`, `savingUsage`, `savingSearch`;
    - `renamePreviewing`, `renameApplying`;
    - `contextMenuOpen`, `tagMenuOpen`.

    `tagInputDraft` blocks (round 6): rows inserted above can unmount the row being typed in and lose its local text. Stale-edit recovery runs inside the operation, so this can't stall R15. `notesDraftOpen` blocks: an open notes editor is typed work that a revision change would discard (C53).
  - `createRefreshScheduler({ now, setTimer, clearTimer, start, isBlocked, onStatus })`:
    - Constants: `HEALTHY_MS = 300_000`, `DEGRADED_MS = 60_000`, `MIN_GAP_MS = 5_000`, `FOCUS_THROTTLE_MS = 30_000`.
    - A `seq` counter increments on every dirtying signal.
    - `startNow()` clears dirty and records `seqAtStart`.
    - Methods:
      - `signal(s)`: `changed` dirties; `degraded` sets the mode and dirties once per change out of healthy.
      - `focus()`: dirty unless healthy and the last start was under 30 s ago.
      - `visible(v)`: going from hidden to visible dirties, unthrottled.
      - `armed(healthy)`: dirties, unthrottled; `healthy` sets the mode.
      - `setPaused`, and a `paused` getter.
      - `unblocked()`: re-evaluates the start at once, called when blocking ends (C63).
      - `nudge()`: marks dirty, unthrottled; used after a stale-message failure (C74).
      - `manualScanStarted() -> seq`; `manualScanSucceeded(seqAtStart)` clears dirty only if no signal arrived after `seqAtStart`.
      - `finished(outcome)`: `stale` and `cancelled` dirty; `error` dirties with the next start no earlier than `DEGRADED_MS`.
      - `rearmDue(reason)`: true only for transient reasons and at most once per 60 s.
      - `dispose`.
    - Start only when dirty, visible, not paused, `!isBlocked()`, not in flight, and the gap or backoff has passed.
    - The interval for the current mode dirties.
    - `onStatus("live"|"polling")` fires at most once per `DEGRADED_MS`.
  - Tests in `describe("background refresh scheduler")`, with fake timers. There must be at least 18:
    - a single signal starts once;
    - a burst starts once;
    - blocked delays the start;
    - hidden delays the start;
    - visible after hidden dirties despite the throttle;
    - `armed` dirties;
    - paused gives no starts;
    - degraded gives the 60 s interval;
    - an error backs off 60 s;
    - repeated degraded signals change the mode once;
    - focus is throttled while healthy;
    - a signal during a manual scan survives `manualScanSucceeded`;
    - a signal during an in-flight refresh gives a second start after the gap;
    - `rearmDue` is false for `volume-non-local` and at most once per 60 s for `watch-error`;
    - `onStatus` fires at most once per 60 s under flapping;
    - a predicate table where each flag blocks on its own, including `notesDraftOpen`;
    - a signal while blocked, then `unblocked()` with no new signal or tick, gives one start within `MIN_GAP`;
    - `nudge()` gives one start after the gap.
- **Verification**: `pnpm exec vitest run src/backgroundRefresh.test.ts` lists at least 18 tests.
- **Parallel-safe**: true (new files)

### T10: `useLibrary`: refresh, token, cancel, stale recovery
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T9
- **Duration**: 5 + 5 min
- **Files**: `$W/src/useLibrary.ts`, `$W/src/useLibrary.test.tsx`, `$W/src/staleMessages.ts` (new), `$W/src/staleMessages.test.ts` (new; reads `$W/fixtures/stale-messages.json` with `readFileSync`)
- **Operations**:
  - Refs:
    - `operationEpoch`, incremented wherever `operation.current` becomes true and at the start of `scan`, `cancelScan` and every library switch;
    - `appliedToken`;
    - `activeRefresh` (`{libraryId, scanId}`);
    - `getRefreshBlocked`, a ref to a function App sets.
  - `appliedToken` is set from `catalogToken` on:
    - `scan` success;
    - `applyRepairScan`;
    - refresh apply;
    - the rename preview apply (useLibrary.ts:639-640).

    It is set to `null` after any partial operation result, after `cancelScan` (Stop), on a failed manual scan, and when a `changed` refresh result is dropped.
  - `refreshQuietly()`:
    1. Inside `try/finally`, always call `scheduler.finished(outcome)`.
    2. With no library, pause instead of reporting `stale`.
    3. If a manual scan or operation is running, or `getRefreshBlocked()` is true, the outcome is `stale`.
    4. Capture the epoch and library, then call `client.refresh(libraryId, scanId, appliedToken)`.
    5. Apply `changed` only if mounted, the same library, the same epoch, and `!getRefreshBlocked()`:
       - `setAssets`, `setIssues`, `appliedToken`;
       - update `lastScanAt`/`assetCount` only when `committed`;
       - clear a manual-scan error of the same library (keep an `errorOrigin` ref set by `scan()` failures).
    6. Never call `setScanning`, `setProgress`, `setValidation`, `setAssets([])` or `trackUsage`.
    7. On error, set `refreshProblem` only while rows are shown:
       - "Library folder unavailable, showing last scan" if the message is "Could not scan library";
       - otherwise "Couldn't check for changes, showing last scan".

       A success clears it.
  - Cancellation:
    - `setRefreshBlocked(true)` calls `client.cancelScan` on `activeRefresh`, ignoring errors;
    - so do `scan()` and unmount;
    - `cancelBackgroundRefresh(): Promise<void>` cancels and resolves when the in-flight refresh finishes.
  - Stop: `cancelScan` sets `setPaused(true)`. `scan()` sets `setPaused(false)`, clears `refreshProblem`, records `manualScanStarted()`, and on success calls `manualScanSucceeded(seq)`.
  - Stale recovery (C28, C52):
    - Write one helper, `recoverStale(libraryId, message): Promise<boolean>`. It is called from these failure paths, while `operation.current` is still true:
      - the catch blocks of `editTags`, `editNotes`, `bulkEditTags` and `deleteAssets`;
      - the partial `result.error` branches of `bulkEditTags` and `deleteAssets`.

      It is not called from `runNativeOperation`, `previewTagRename` or `applyTagRename`; rename errors feed the pinned rename classifier.
    - The helper runs only when the raw native message (for partial results, `result.error.message`, never the prefixed banner text) equals one of the strings in `src/staleMessages.ts`. Production code never imports the fixture: `staleMessages.test.ts` pins the list to `fixtures/stale-messages.json`, following the repo's test-only fixture rule (C69, C74). Then:
      1. call `client.refresh(libraryId, uuid, null)`;
      2. on `changed`, first set the error to `{ message: "This item changed outside the app. The list is updated; try again.", details: <native message> }`, then apply the rows as in step 5. Skip the blocked check, because this refresh is part of the operation, and don't bump `scanGeneration`, so the operation's own `current()` guard still holds. Return `true`;
      3. on `unchanged`, `stale`, `cancelled` or an error, keep the native error, call `scheduler.nudge()` and return `false`.
    - `editNotes`, `bulkEditTags` and `deleteAssets` return `Promise<boolean | { status: "stale-refreshed"; asset?: Asset }>`. The object comes back when the helper returned `true`; `asset` carries the refreshed row for single-row operations, so App can re-key or close (T12, C68). `editTags` returns `false`, as today, and its draft text is kept by `TagEditor`.
    - Messages when the helper applied a refresh (C69, C73):
      - partial delete keeps its count: "N of M items moved to Trash / Recycle Bin. Some items changed outside the app. The list is updated; try again." When M is 1, it says "This item…" (R6-M4);
      - partial bulk edit uses the plural form: "Some items changed outside the app. The list is updated; try again." Native partial bulk results put "Bulk tag edit partially applied…" in `message` and the stale text in `details` (backend.rs:1568-1580), so for bulk partials the helper matches on `result.error.details` (R6-M4);
      - a thrown stale error from a bulk edit or delete with more than one target also uses the plural form; a single target keeps "This item…" (R5-U2);
      - `editNotes(asset, value, baseNotes)` takes the notes value the draft started from. Both sides are normalized with `?? ""`, because native omits empty notes. If `(refreshed.notes ?? "") !== baseNotes`, it sets "Notes for this item also changed outside the app. Your text is kept; Save will replace them.". The refreshed notes, clipped to 2,000 characters, go in `details`, or "(No notes)" when they are empty. Otherwise it sets the generic text (R5-U1, R5-K3).
  - The `refreshProblem` notice is cleared on library switch (`applyState`) as well as on manual scan start and on success (C62).
  - `setRefreshBlocked(false)` calls `scheduler.unblocked()` (C63).
  - The hook exposes `paused` (C56).
  - Return `setRefreshBlocked`, `setGetRefreshBlocked`, `setRefreshVisible`, `notifyRefreshFocus`, `cancelBackgroundRefresh`, `liveStatus`, `paused` and `refreshProblem`.
  - Tests in `describe("background refresh")`:
    - **Applying results:**
      - `changed` replaces rows, with `scanning` false throughout;
      - `unchanged` keeps the `assets` identity;
      - a dropped `changed` result is delivered by the next refresh;
      - after a rename preview is applied, a refresh with an unchanged disk is `unchanged`;
      - `lastScanAt` changes only when `committed`.
    - **Races and cancellation:**
      - an edit that starts and ends during a refresh causes that result to be discarded;
      - blocking during a refresh calls `cancelScan` and leaves the rows untouched;
      - a result resolving while `getRefreshBlocked()` is true is not applied;
      - manual Rescan cancels the refresh;
      - Stop pauses until Rescan.
    - **Errors:**
      - the two error texts with rows kept;
      - no notice when there are no rows;
      - a failed manual scan, then a refresh `changed`: rows are shown and the error is cleared;
      - an operation error is not cleared by a refresh.
    - **Stale recovery**, driven from `fixtures/stale-messages.json` through the real hook functions:
      - each editing message through `editTags` (thrown);
      - the bulk-preflight message through `bulkEditTags`, both thrown and as a partial `result.error`;
      - each deleting message through `deleteAssets`, both thrown and partial;
      - one `editNotes` case returns `{ status: "stale-refreshed", asset }`, and one with changed outside notes gives the "also changed" text with those notes in `details`;
      - a partial delete of 5 with 3 moved gives a message starting "3 of 5 items moved" (C69);
      - a stale `editNotes` where the refreshed row has no `notes` field and `baseNotes` is `""` gives the generic text, not "also changed" (R6-U2);
      - a thrown "rescan before deleting" error with 3 targets gives "Some items…", and with 1 target gives "This item…"; a two-target thrown `bulkEditTags` gives "Some items…" (R6-U2, R6-M4);
      - a partial bulk result whose `details` holds the preflight stale text is recovered (R6-M4).

      Each case gives exactly one `client.refresh(…, null)` before the lock releases, and the mapped text.
      - An in-operation `stale` outcome keeps the native message and nudges the scheduler.
      - Duplicate UUID is not mapped.
      - A rename apply error containing "rescan before editing" is left unmapped.
      - The `editTags` retry succeeds immediately.
    - **Notice:** a library switch clears `refreshProblem`.
    - **Usage:** zero `trackUsage` calls.
- **Verification**: `pnpm exec vitest run src/useLibrary.test.tsx -t "background refresh"` lists at least 27 tests (the fixture table counts per message), and the full file passes. `pnpm exec vitest run src/staleMessages.test.ts` passes.
- **Parallel-safe**: false

### T11: `useLibrary`: watch lifecycle
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T10
- **Duration**: 5 min
- **Files**: `$W/src/useLibrary.ts`, `$W/src/useLibrary.test.tsx`
- **Operations**:
  - Add an effect on the active library and visibility.
  - When visible:
    - call `watchLibrary(id, onSignal)` and keep `currentToken`;
    - `onSignal` ignores tokens other than `currentToken`;
    - if the arm resolves after cleanup or a newer arm, call `unwatchLibrary(arm.token)` immediately;
    - otherwise call `scheduler.armed(arm.healthy)`, and for an unhealthy arm `signal({kind: "degraded", reason})`.
  - When hidden, or on cleanup: `unwatchLibrary(currentToken)`.
  - Re-arm only when `scheduler.rearmDue(reason)` is true, after a successful refresh or after `refreshProblem` clears.
- **Tests** (in `describe("background refresh")`):
  - unwatch on hidden and re-watch on visible;
  - a late-resolving arm is unwatched;
  - a stale-token signal is ignored;
  - a library switch unwatches the token;
  - a non-local reason doesn't re-arm.
- **Verification**: the `-t "background refresh"` run lists the 5 new tests.
- **Parallel-safe**: false

### T12: App wiring, anchoring, status, install
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T11
- **Duration**: 5 + 5 min
- **Files**: `$W/src/App.tsx`, `$W/src/App.css`, `$W/src/components/AppUpdates.tsx`, `$W/src/App.test.tsx` (mock defaults only)
- **Operations**:
  - **Blocked flags.** Build a synchronous `getRefreshBlocked()` from a ref assigned during render, following the `latestQuery.current = query` pattern. It reads `isRefreshBlocked(flags)` with:
    - `otherDialogOpen` (App.tsx:253);
    - `usageDialog`, `notesDraft !== null` (`notesDraftOpen`), `editingNotesAssetId !== null` (saving), `editingAssetId !== null` (saving);
    - `bulkEditing`, `deleting`, `recoveryBusy`, `actionBusy`;
    - the saving flags and rename flags;
    - `contextTarget !== null`, `tagMenu !== null`;
    - `tagInputDraft`: any `.tag-add-input` with trimmed text, read from the DOM inside `getRefreshBlocked()` each time it is called, like `getUpdateBlockedReason` (App.tsx:238-249), so it can't go stale after a programmatic clear. An `input` listener on the table calls `setRefreshBlocked(getRefreshBlocked())`, so typing cancels a running refresh.

    Pass it via `setGetRefreshBlocked`. Also push the boolean to `setRefreshBlocked` in a `useLayoutEffect`, for cancellation and for `unblocked()`.
  - **Stale outcomes (C53, C68, C73).**
    - The callers at App.tsx:495, 966 and 984 check `=== true` (or the `status` field), never truthiness. The `{ status: "stale-refreshed" }` object maps to `false` at the dialogs' `onConfirm`.
    - Notes: the draft records `baseNotes`, the notes value it started from, and `saveNotesEdit` passes it to `editNotes`. On `{ status: "stale-refreshed", asset }`, `saveNotesEdit` rebuilds the draft from the value it captured at the start of the save (never a functional update that may read `null`) plus `asset.metadataRevision`, and sets `baseNotes = asset.notes ?? ""` so a second outside change is detected again. The draft's initial `baseNotes` is also `asset.notes ?? ""`. The draft-discard effect (App.tsx:308-316) skips while `editingNotesAssetId` equals the draft's asset.
    - Bulk and delete: on `{ status: "stale-refreshed" }`, App closes the dialog explicitly. Delete keeps `selectedIds` and the anchor; after a partial delete, the existing prune effect (App.tsx:298-301) still removes the trashed IDs.
    - No refresh or recovery path discards typed notes; only Cancel does.
  - **Install (C62, C72).** `AppUpdates` gains `onBeforeInstall?: () => Promise<void>`. It is awaited after `installingRef.current = true` (so a double click can't start two installs) and before `setInstallingState` and `onInstallingChange`, raced against a 10 s timer. `getBlockedReason()` is re-read afterwards: if it returns a reason, reset `installingRef`, show the reason and return. Otherwise install proceeds; if a refresh is still registered, native returns its existing "Stop scans…" refusal. App passes `cancelBackgroundRefresh`.
  - **Listeners.** `visibilitychange` calls `setRefreshVisible`; window `focus` calls `notifyRefreshFocus`. Both are removed on unmount.
  - **Anchoring (C32).**
    - Keep `prevRender = { filteredIds, scrollTop }` from the last render.
    - In a `useLayoutEffect` keyed on `assets` identity only:
      0. If `prevScrollTop === 0` and the `focusedRowId` row, if any, stays inside the viewport after the change, don't anchor: stay at the top, so a row inserted first is shown (C54). Otherwise fall through to step 1 and anchor on that row (C71).
      1. Pick the anchor: the `focusedRowId` row, if it was in view (never `document.activeElement`, which may already be `body` because the row unmounted during the commit); otherwise the row at `floor(prevScrollTop / ROW_HEIGHT)`. Its offset is `index * ROW_HEIGHT - prevScrollTop` (R5-K2).
      2. Find the anchor's new index in `filtered`. Compute `next = newIndex * ROW_HEIGHT - offset`, clamped.
      3. Only if `next !== scrollTop`, set both `tableScrollRef.current.scrollTop` and the `scrollTop` state.
    - The existing scroll-reset effect (App.tsx:432-437) also clears `prevRender`, so sort, filter and folder changes never anchor.
  - **Focus fallback.**
    - Add `tabIndex={-1}` to the `<table>`.
    - Track focus with a `focusin` listener on the document: store `{ focusedRowId, focusedNode }`, the row containing the focus target, or `null` when focus lands outside a row. Removing a node fires no `focusin`, so the record survives an unmount (R5-K2).
    - Clear the record only when the user leaves a row deliberately inside the app. On `focusout` with `relatedTarget === null`, check in a microtask. Set the record to `null` only if all three hold:
      - `focusedNode.isConnected`;
      - `document.hasFocus()`;
      - `!focusedNode.contains(document.activeElement)`.

      Window blur (for example switching to Finder or Explorer to edit files), and React's own refocus of a moved node, both keep the record. Don't rely on engine-specific `focusout`-on-removal behavior (R6-U1, R6-K3, R6-M1, R7-U1, R7-K1).
    - `prevRender` also snapshots `focusedNode.isConnected` (R7-M4).
    - After applying, restore focus only when all of these hold:
      - `document.activeElement === document.body`;
      - the record is not `null`;
      - `focusedNode.isConnected` was true in `prevRender` and is false now;
      - the row was inside `prevRender`'s mounted window.
      - if the `focusedRowId` row is still in `filtered`, set `pendingRowFocus.current = focusedRowId` (App.tsx:169, 460-465), so the existing every-render consumer focuses the node once the anchored `scrollTop` re-render mounts it. Clear it if the row isn't in the window computed from the anchored `next` scroll position;
      - if it is gone, focus the row now at its old index, else the row at the previous index, and the table only when no rows remain.

      Always use `focus({ preventScroll: true })` (C55, R5-K2).
  - **Status (C18, C19, C48).** An always-mounted `<span className="refresh-status" role="status">` in the summary strip beside "Last scan". Its text is `refreshProblem`, or `"Live updates unavailable for this folder; checking every minute"` when polling and not `paused`, or empty. It is not inside `.toolbar-actions` (C56).
  - **App.test mock.** Add defaults for the new hook members to the typed mock (App.test.tsx:90), so `tsc` passes.
- **Verification**: `tsc` and `pnpm build` exit 0, and `pnpm test` passes.
- **Parallel-safe**: false

### T13: App tests
- **Agent**: typescript-frontend-engineer (Sonnet)
- **Dependencies**: T12
- **Duration**: 5 min
- **Files**: `$W/src/App.test.tsx`
- **Operations**: the tests mock `useLibrary` (App.test.tsx:4), so they assert the contract. All live in `describe("background refresh")`:
  - **Blocked table:** each dialog and menu state, an open notes draft and a tag-input draft with text make `getRefreshBlocked()` true and `setRefreshBlocked(true)` fire, then false. A cleared draft (as after Enter adds the tag) is no longer blocked, with no further input event.
  - **Status region:**
    - it exists empty when healthy;
    - the problem and polling texts change without a remount (same node);
    - it is not inside `.toolbar-actions`.
  - **Anchoring:**
    - 40 rows inserted above keep the anchor's offset;
    - a sort change at the top, then new `assets`, leaves `scrollTop` at 0;
    - at `scrollTop` 0 with focus in row 0, a row inserted at index 0 keeps `scrollTop` 0, the new row is mounted, and focus stays on the old row;
    - a query change behaves the same;
    - unchanged rows write no `scrollTop`.
  - **Focus:**
    - search box focused and a row removed: focus stays in the search box;
    - focus row X and call `row.blur()` with `document.hasFocus()` true, then apply `assets` without X: `document.activeElement` stays `body` (R6-U1, R6-K3, R7-U2);
    - focus row X, mock `document.hasFocus()` to return `false` (window blur), call `blur()`, then apply `assets` without X: the row now at X's old index gets focus (R7-U1, R7-K1);
    - focused last row removed: the new last row gets focus;
    - all rows removed: the table gets focus, not `body`.
  - **Drafts:**
    - a tag draft in row X survives a re-render where X has a new revision;
    - with `editNotes` resolving `{ status: "stale-refreshed", asset }`, the notes draft keeps its text under the new revision and an immediate Save calls `editNotes` with the new revision;
    - if the refreshed notes differ from `baseNotes`, the "also changed" text shows;
    - an item with no notes (the `notes` field absent), a typed draft and a stale save with unchanged outside notes show the generic text, not "also changed" (R5-U1, R5-K3);
    - `{ status: "stale-refreshed" }` from `deleteAssets` closes its dialog and, for a thrown stale error (nothing moved), keeps `selectedIds` unchanged (C68, R5-M3);
    - `{ status: "stale-refreshed" }` from `bulkEditTags` closes its dialog;
    - the `editNotes` mock first re-renders with new-revision `assets` (flushed with `await act`), then resolves `{ status: "stale-refreshed", asset }`; the textarea keeps its value (C68);
    - with the "also changed" outcome, the refreshed notes appear under Technical details (C73);
  - **Anchoring at the top (C71, R5-K2):** at `scrollTop` 0 with focus on row 3, 40 rows inserted above give an anchored scroll position, and `document.activeElement`'s `data-asset-id` equals row 3's ID.
  - **Paused:** with `paused` true and `liveStatus` `"polling"`, the status is empty.
  - **Visibility and install:**
    - `visibilitychange` calls `setRefreshVisible`;
    - install awaits `cancelBackgroundRefresh`;
    - a double click installs once;
    - a never-resolving `cancelBackgroundRefresh` reaches the install call after 10 s (fake timers);
    - a blocked reason that appears during the wait is shown, and a second click works once it clears (C72).
- **Verification**: `pnpm exec vitest run src/App.test.tsx -t "background refresh"` lists at least 29 tests, and `pnpm test` passes.
- **Parallel-safe**: false

## Track B, Wave 3: Docs

### T14: Docs
- **Agent**: technical-documentation-engineer (Sonnet)
- **Dependencies**: T13
- **Duration**: 5 min
- **Files**: `$W/CLAUDE.md`, `$W/README.md`, `$W/docs/manual-test-plan.md`, `$W/docs/progress-log.md`
- **Operations**:
  - **CLAUDE.md:**
    - **Boundary:** the watcher, `refresh_library`, the catalog token, unchanged-means-untouched, and that alerts are hints with their own junk list.
    - **Rules:** token-fenced watch and disarm; async `cancel_scan`; never a library-volume file system call under `Inner` on background paths (the app-data settings write in `commit_scan` stays under the lock); `refresh_library` is a settings-writing native operation that deliberately runs outside the hook's operation lock and is cancelled whenever the UI is blocked.
    - **Invariant:** refresh staleness depends on `note_mutation`.
  - **README:**
    - the feature line;
    - remove "no continuous watcher" (README.md:177);
    - add: "On Windows, to rename or move a folder that contains your library (or eject a USB library), minimize or close the app first. OneDrive may report a sync error for a remote rename.";
    - add: "\"Last scan\" shows the last Rescan, or the last time a change was found." (C57)
  - **Test plan:**
    - **Per service and OS:**
      - REFRESH-S1: alert latency;
      - S2: dataless stays dataless;
      - S3: conflict-copy name and warning;
      - S4: change from another device, including sidecar-only;
      - S5: inline tag edit after a sync change, where the Enter retry succeeds with no "rescan" text (note whether a click was needed before the retry);
      - S6: notes edit after a sync change, where the typed text is kept, the message appears, and Save succeeds.
    - **Once per OS:**
      - 01: add, delete and rename from Finder or Explorer;
      - 02: a 500-file storm (cadence, jank, parent bounce);
      - 03: root renamed away and back;
      - 04: minimize 15 s, change from phone, restore (appears within 5 s);
      - 05: dialog or menu open defers;
      - 06: Rescan during a refresh;
      - 07: Stop pauses;
      - 08: keyboard and VoiceOver/Narrator during a storm;
      - 09: scroll held while rows insert above;
      - 13: Validate during a refresh (no freeze);
      - 14: idle 10 minutes, where the debug start counter shows no more starts than the safety net. This row runs on the `refresh-debug-counter` feature build.
    - **Windows only:**
      - 10: parent and grandparent rename while visible, and while minimized;
      - 11: OneDrive remote parent rename;
      - 12: USB eject.
    - Update M3-11, M2-09 and PLATFORM-06 to "refresh recovers; Rescan also works".
  - **Progress log:** new dated entries and the T3 timings.
- **Verification**:
  - `grep -n 'continuous watcher' README.md CLAUDE.md` finds no "no/deferred" claim;
  - the README has the Windows and "Last scan" lines;
  - the test plan has the S1-S6 and 01-14 rows.
- **Parallel-safe**: true

## Track B, Wave 4: Prove it

### T15: Deterministic gates
- **Agent**: main session
- **Dependencies**: T14
- **Duration**: 5 min
- **Files**: results in `$W/docs/progress-log.md`
- **Operations**:
  - Run `cargo fmt --check`, `cargo clippy --all-targets -D warnings`, `cargo test`, `pnpm test`, `tsc` and `pnpm build`.
  - Run GitNexus `analyze`, then `detect_changes` against `main`, and report the risk.
- **Verification**: all exit 0, and the counts are recorded.
- **Parallel-safe**: false

### T16: Independent review
- **Agent**: reviewer-concurrency, reviewer-silent-failures and reviewer-skeptical-senior (Opus), in parallel
- **Dependencies**: T15
- **Duration**: 5 min
- **Files**: findings in the agents' final messages
- **Operations**:
  - Review `git diff main...HEAD` with the ADR, the design and `concerns.md`.
  - Concurrency focus: the watcher thread; the `WatchState` fence; drops off the main thread; `RefreshRegistration`; async `cancel_scan`; the refresh/edit race; cancel-on-block; in-operation stale refresh.
  - Fix accepted findings test-first, then repeat T15.
- **Verification**: verdicts recorded, and every accepted finding has a commit or a written deferral.
- **Parallel-safe**: true

### T17: macOS native proof
- **Agent**: main session
- **Dependencies**: T16 (and T15 re-run if T16 changed code)
- **Duration**: ~5 min per row group
- **Files**: results in `$W/docs/manual-test-plan.md` and `$W/docs/progress-log.md`
- **Operations**:
  - Also build once with `TAG_ASSET_MANAGER_MAC_WATCHER=off` and confirm the status shows the polling text and refresh still works on focus and timers (kill switch).
  - Release build with identifier `com.tagbasedassetmanager.refreshcheck`, without features, for every row except 14.
  - A second build with `--features refresh-debug-counter` (counts only) for row 14 and for the row 04 start count per restore (C60, C67). Record both SHAs and both build commands.
  - Run the REFRESH rows on macOS:
    - per-service rows in `TAM-refresh-check` folders (with the user's OK) in Dropbox, OneDrive-Personal, CloudMounter-GDrive and iCloud Drive;
    - once-per-OS rows in a disposable local library.
  - Changes from other devices are made by the user.
  - Record latency, what the webview reports for minimized and for covered windows, and the SHA.
  - If row 04 shows two or more starts per restore, report it to the user and propose holding the visible start until `armed` resolves (C67).
  - Clean up.
- **Verification**: every macOS REFRESH row has a result and the SHA.
- **Parallel-safe**: false

## Track B, Wave 5: Ship, only when the user says so

### T18: PR, Windows proof, merge
- **Agent**: main session
- **Dependencies**: T17, the user's go
- **Duration**: one evening session
- **Files**: results in `$W/docs/manual-test-plan.md` and `$W/docs/progress-log.md`
- **Operations**:
  - Push, open the PR, and install the CI build on Windows (Open Question 1).
  - Run the Windows REFRESH rows in `TAM-refresh-check` folders, including Google Drive for desktop. Add two audit rows:
    - a bulk copy large enough to overflow the 16 KiB watch buffer: the safety rescan catches up on focus or within 5 min;
    - deleting and recreating the root: the watch goes quiet, and the R8 recovery re-arms it.
  - If Track A was dropped, also run CLOUD-W-01 to -07 in both packagings.
  - Clean up and check proof currency.
  - Merge and release only on the user's separate go.
- **Verification**: every Windows row has a result and the SHA, the diffs are empty, and CI is green.
- **Parallel-safe**: false

## Dispatch conditions (round 7)

The round-7 reviewers recorded these as conditions on the tasks that own them, not as further text patches. Ledger rows C88 to C96 (`adr/background-refresh/concerns.md`) track them. Each task's dispatch prompt must include its conditions, and each condition's test counts toward that task's gate.

- **T5 (R7-K7):** T5 adds the approved `libc = "0.2"` macOS line (T4 is already approved), so the `statfs` wrapper compiles. T6 then adds only `notify`. The `Cargo.lock` check still expects 7 new packages and libc 0.2.190.
- **T6 (R7-K6):** split the loop out as `run_loop(rx: Receiver<notify::Result<Event>>, stop, sink)`. Test the `Ok(Err)` branch by sending `Err(notify::Error::generic(..))`.
- **T7 (R7-K5, R7-M3, R7-U4):**
  - `mac_watcher_enabled` returns false only for a trimmed, case-insensitive `"off"`, so `None` and `Some("")` (unset repository variable) mean on;
  - `build.rs` fails the build on any other non-empty value except `on`;
  - the arm path takes the flag as a parameter, and a test asserts `healthy: false` with `watcher-disabled`, no watcher started, and exactly one `Degraded` signal;
  - verification greps the macOS job env in `release.yml` for `TAG_ASSET_MANAGER_MAC_WATCHER: ${{ vars.MAC_WATCHER }}`.
- **T9 (R7-M5):** the transient allowlist is exactly `watch-unavailable` and `watch-error`. A test asserts `rearmDue` is false for `watcher-disabled`, `volume-no-alerts` and `volume-non-local`.
- **T10 (R7-M6, R7-U3):**
  - the partial-bulk test uses the native shape: `message` "Bulk tag edit partially applied…" with the stale text in `details`;
  - a 0-of-1 partial delete pins the singular text;
  - the hook exposes the degraded `reason` beside `liveStatus`.
- **T11 (R7-M1, R7-K2):** when a "Library folder unavailable" `refreshProblem` clears, re-arm whatever the reason, at most once per 60 s. notify does not report every dead watch (a Windows root delete or rename can go silent). Add a test.
- **T12 and T13 (R7-K3, R7-K4, R7-M2, R7-U3):**
  - Inline tag drafts live in App, keyed by asset ID. `TagEditor` becomes controlled (`value`/`onChange`), so a row remount during a stale-recovery refresh keeps the typed text. Add `src/components/TagEditor.tsx` to T12's files.
  - After a programmatic draft clear, such as Enter adding the tag, push `setRefreshBlocked(getRefreshBlocked())`.
  - When `tagInputDraft` is the only blocker, the status reads "Live updates paused until the typed tag is added or cleared".
  - For `watcher-disabled`, the status reads "Live updates are off in this version; checking every minute".
  - T13 tests:
    - a stale `editTags` whose recovery refresh inserts 9 rows above the edited row keeps its text;
    - the unblock push fires `false`;
    - both status texts show as described.
- **T14 (R7-M7, R7-U5, R7-U6):**
  - CLAUDE.md documents `TAG_ASSET_MANAGER_MAC_WATCHER` and the repository variable `MAC_WATCHER` (unset means on) beside `USAGE_ENDPOINT`.
  - The test plan adds the kill-switch row and the two Windows audit rows.
  - The progress log records the notify 9.0 re-audit.
  - No document claims that overflows or watcher failures are detected.
  - The README says outside changes wait while a tag is typed but not added, and that changes "usually appear within seconds, otherwise on return to the app or within 5 minutes". It never says "instantly".
  - Test-plan row 05 checks that changes appear right after Enter or after clearing the text.
- **T18 (R7-U7, R7-K2):**
  - The root-recreate row records whether a "Library folder unavailable" refresh happened before the root returned. If it didn't, live updates resume only after a hide/show or a library switch; that is the accepted watcher gap, not an R8 pass.
  - The overflow row records whether a single-file copy made later still appears within about 5 s.

## Success Criteria

1. With the window visible, a file copied in from Finder or Explorer appears within about 5 s on a local volume, without Rescan.
2. A tag change made on another computer reaches this one: the row updates without Rescan, within the service's recorded latency.
3. If the user edits that row's tags or notes, or bulk-edits or deletes it, before the refresh lands, the first attempt reports "This item changed outside the app. The list is updated; try again." (batches with more than one target say "Some items…", and partial deletes keep their "N of M" count). The immediate retry succeeds. Typed tag and notes text is kept, and bulk or delete dialogs close for reopening.
4. While any dialog or row, tag or library menu is open, the notes editor is open, or a save runs, the list doesn't change and nothing closes. After closing, pending changes appear at once.
5. After a refresh, the top visible row (or the focused row) is where it was. Selection of surviving rows, sort and filters are unchanged. Focus is never lost to the page body, and focus in the search box is never moved.
6. During a 500-file copy into a cloud folder, no progress bar or "Scanning library…" shows, and background scans run at most about once per 30 s.
7. Online-only files stay online-only after the app has run with refresh, unless the user opened that file's preview.
8. Renaming the library folder away shows "Library folder unavailable, showing last scan" with the rows kept. Renaming it back resumes alert-driven updates without a restart. A failed startup scan recovers on its own once the folder appears, and the error panel goes away.
9. With no edits for 60 s and no outside changes, the app writes nothing to settings, keeps a rename preview valid, and runs no more background scans than the safety net allows over 10 minutes.
10. While minimized, no background scans run. On Windows the folders above the library can be renamed. On restore, changes made while minimized appear within about 5 s.
11. After Stop, no background scan runs until Rescan.
12. Clicking Validate during a running refresh never freezes the window.
13. On Windows (Track A, only if S1 confirms), a library inside OneDrive, Dropbox or iCloud scans, edits tags, reconnects and moves items to Trash, and a junction inside it is still refused.
14. A sidecar conflict copy made by sync shows "Possible metadata conflict copy" within the service's recorded latency.
15. `src-tauri/capabilities/default.json` and the CSP are byte-identical to `main`, and refresh sends no `library_scanned`.

## Requirements Coverage Matrix

| # | Requirement | Covered by | Status |
|---|---|---|---|
| R1 | Outside changes appear | T1, T2, T5–T7, T9–T11, T17, T18 | COVERED |
| R2 | Silent; place kept | T10, T12, T13 | COVERED |
| R3 | No refresh while busy; in-flight cancelled | T2 (async cancel), T9, T10, T12, T13 | COVERED |
| R4 | Unchanged means untouched (with the C35 carve-out) | T1, T2, T10 | COVERED |
| R5 | 4 services; no content reads | T2 (scanner reuse), S2, T17, T18 | COVERED |
| R6 | Storm cadence | T5, T9, T17 | COVERED |
| R7 | Safety net; degraded definition | S2/S4, T5, T7, T9, T11 | COVERED |
| R8 | Unavailable root; wording; recovery | T2, T10, T11, T12, T17 | COVERED |
| R9 | Security | T2, T5, T7, T16 | COVERED |
| R10 | Windows placeholders | S1, A1–A7 (or T18 CLOUD-W) | COVERED (conditional) |
| R11 | Conflict copies | T5, T14, T17, T18 | COVERED |
| R12 | Rescan and Stop | T9, T10 | COVERED |
| R13 | Hidden means idle; refresh on return | T9, T11, T17, T18 | COVERED |
| R14 | No new exposure | T7, T10, T15 | COVERED |
| R15 | Editing after sync works | T10, T13, T14, T17, T18 | COVERED |

## Concern coverage

| Concern | Resolved by |
|---|---|
| C1 | T5, T6 |
| C2 | T1, T2, T10 |
| C3 | T2, T9, T10, T12 |
| C4 | A1, A1b |
| C5 | Gate S1, A6 |
| C6 | T11, T14 rows 10–12 |
| C7 | Gate S2/S4, T5, T11 |
| C8 | T5 |
| C9 | T9, T10 |
| C10 | T2, T12 |
| C11 | T9, T12, T13 |
| C12 | T2, T7 |
| C13 | Texts aligned; Decision 3 |
| C14 | T12, T13 |
| C15 | T10 (stale recovery) |
| C16 | T9, T10 |
| C17 | T3, T9 |
| C18 | T9, T12 |
| C19 | T12 |
| C20 | ACCEPTED; T14 README line |
| C21 | T1 |
| C22 | T5 |
| C23 | Rules |
| C24 | T1, T5, T7, T8, T10 |
| C25 | T14 |
| C26 | R5; T14 S2 |
| C27 | Decision 6; T2 (outside-lock validation, async `cancel_scan`, held-lock tests); T7 (`watch_root_text`) |
| C28 | T10 stale recovery; T9 (no draft flag); T13 draft test; T14 S5 |
| C29 | T5 formula and tests |
| C30 | T9 `visible`/`armed`; T11; T14 row 04 |
| C31 | T10 error origin; notice only with rows |
| C32 | T12 anchoring and fallback; T13 |
| C33 | T6 loop cases; T7 fence, disarm and off-main drops; T11 late arm and stale token |
| C34 | T1 on all sides; T8 fake client; T12 mock |
| C35 | ACCEPTED; T2 test; ADR Consequences; criterion 9 |
| C36 | T9 seq; T10 |
| C37 | T5 root prefixes; Gate S2 |
| C38 | T12 render-time getter; T10 apply check; residual ACCEPTED |
| C39 | T10 rename preview token |
| C40 | T1 `seal_token` |
| C41 | T2 guard order, `Ok(false)` gives `stale`, `committed`; T10 no-library pause |
| C42 | T9 flags; ADR D5; design R3 |
| C43 | ADR status; Decision 7 |
| C44 | A1–A3, Gate S1, T18 |
| C45 | Review before proof (A5→A6, T16→T17); T6/T7 and T10/T11 split; T12 `onBeforeInstall`; T9 re-arm test; Windows timeouts |
| C46 | T17 debug counter; row 14; criterion 9 |
| C47 | ADR Consequences; T14 README |
| C48 | T9 `onStatus` test; T12 exact text; T13 no-remount |
| C49 | T14 README line |
| C50 | T3 Windows run |
| C51 | T5 reasons and path-component junk; T7 excluded dirs; T9 `rearmDue` |
| C52 | T10 `recoverStale` in the four operations (thrown and partial); T2 `fixtures/stale-messages.json` pin; T10 fixture-driven tests; T14 S5 |
| C53 | T9 `notesDraftOpen`; T10 `"stale-refreshed"`; T12 re-key and `baseNotes`, closing bulk and delete dialogs; T13 draft tests; T14 S6; criteria 3 and 4 |
| C54 | T12 step 0; T13 top-insert test |
| C55 | T12 `focusedRowId` and fallback order; T13 two tests |
| C56 | T9 `paused`; T10 exposes it; T12 status; T13 test |
| C57 | T14 README sentence |
| C58 | T2 `cancel_scan_domain`, tag_rename_tests callers, polled-future test; T1 `milestone5_tests.rs` |
| C59 | Decision 6; T2 rule; T14 CLAUDE.md wording |
| C60 | T2 `refresh-debug-counter` feature and test; T17 two builds |
| C61 | T7 `disarm_unless(Option)` fence and `spawn_blocking` drops; tests |
| C62 | T10 library-switch clear; T12 install guard and bound; T13 tests |
| C63 | T9 `unblocked()`; T10; test |
| C64 | T7 `normalize_dir` and its `cfg(windows)` test |
| C65 | T3 branch-only workflow step and PowerShell runner; release profile |
| C66 | T6 `stop` check and bounded join test |
| C67 | DEFERRED: T17 rows 04/14 counter measurement, then decide |
| C68 | T10 return type; T12 `=== true` callers, re-key from the captured value, discard-effect skip, delete keeps selection; T13 flush-then-resolve test |
| C69 | T10 raw-message matching and the partial-delete count prefix; test |
| C70 | T7 wrappers call `disarm_unless` only on an active-ID change; the fence advances on every call (corrected in patch 2, R5-K1/M1); a fence-rejected arm is unhealthy; tests |
| C71 | T12 step 0 focus condition; T13 test |
| C72 | T12 install guard order and reason reset; T13 test |
| C73 | T10 `editNotes(baseNotes)` message choice and `details`; T12 `baseNotes` update; T13 test |
| C74 | T2 pin test in `refresh_tests.rs` with `concat!` needles and 5 files, plus the feature clippy; T7 Windows test; T9 `nudge()`; T10 `staleMessages.ts` and its pin test |
| C75 | ADR D5 install wording; design README line and notes scope |
| C76 | T7 fence on every call, wrappers on an active-ID change; tests with no watch installed (patch 2) |
| C77 | T12 `focusedRowId` from document `focusin`; steps 0 and 1; refocus via `pendingRowFocus`; T13 `data-asset-id` test (patches 2 and 3) |
| C78 | T10 and T12 `?? ""` normalization and "(No notes)"; T10 and T13 tests |
| C79 | T10 plural for multi-target thrown errors; T10 test |
| C80 | ADR D5, design R15 and criterion 3 variants clause |
| C81 | T13 count and thrown-variant test; T9 intro 18 |
| C82 | T7 `next` convention and fresh-state test; remove-active test wording (R6-K1, R6-K2) |
| C83 | T12 focus record clear-on-leave, `isConnected` restore gate, `pendingRowFocus`; T13 blur test (R6-U1, R6-K3, R6-M1) |
| C84 | T10 partial M=1 singular and bulk-partial `details` matching; tests (R6-M4, R6-U2) |
| C85 | Audit: exact Cargo lines and 7-package lock check (T6); "healthy" means armed and the safety net never depends on it (ADR D2, design R7, R3); `Ok(Err)` unit-tested only; first-event-path caveat; T18 overflow and root-recreate rows; notify 9.0 re-audit noted |
| C86 | Mac kill switch: `TAG_ASSET_MANAGER_MAC_WATCHER` (T7 files, build.rs, workflows, test; T17 kill-switch build) |
| C87 | T9 and T12 `tagInputDraft` blocks again (DOM read at call time, `input` listener cancels); T13 tests (UA round-6 outside-diff note) |
| C88 | T12 focus-record clear only on in-app leave (`hasFocus`, `contains`), the `isConnected` snapshot, the anchored window; T13 window-blur and blur tests (patch 4: R7-U1, R7-K1, R7-U2, R7-M4) |
| C89–C96 | Dispatch conditions (round 7) section: T5, T6, T7, T9, T10, T11, T12/T13, T14 and T18 |

## File conflicts

- **Track A:** A1, A1b and A2 run in sequence. A4 is docs only and can run in parallel.
- **Wave 1:** T1, T2 and T5–T7 run in sequence because they share files. T3 only adds an ignored test after T1. T4 is report-only.
- **Wave 2:** T8 and T10–T13 run in sequence. T9 touches only new files.
- **Wave 3:** docs only.

## Not covered by this plan

- Partial (subtree) rescans.
- notify 9.0: adopted 2026-11-28 by the user's decision after a re-audit (`adr/background-refresh/audit/notify-9.0-audit-2026-11-28.md`). Re-audit at 9.0.1 or 9.1.
- iCloud `.Name.icloud` stubs on macOS 13 and older.
- A setting to turn refresh off.
- A session-only "Checked hh:mm" label (C20).

## Open questions

1. Windows test-build isolation for A6/T18 is decided after tonight's S1 evidence. The options are a separate Windows account, or a CI build with an identifier overlay.

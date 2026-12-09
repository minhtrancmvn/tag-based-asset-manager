# Design: Background library refresh

Status: approved by the user on 2026-11-12. Revised the same day after consultation rounds 1 to 3 (`adr/background-refresh/concerns.md`, C1–C67) and the user's decision D1 (one delivery, watcher included). Implemented on `feature/background-refresh` through T16 (review fixes, 2026-11-29); R6 and R7 below describe the timing as revised by that review. Not merged; T17 and T18 are still to run.

## Problem Statement

The catalog changes only when the user presses Rescan. Until then, files and folders that were added, changed, moved or deleted outside the app stay invisible or stale. That includes changes cloud sync brings in from another computer. A sidecar changed by sync makes the next tag edit fail with "rescan before editing".

Libraries often live in OneDrive, Dropbox, Google Drive or iCloud Drive, and the user uses all four. On this Mac, Google Drive is mounted through CloudMounter. On Windows, it runs through Google Drive for desktop.

## Requirements

- [ ] **R1: Outside changes appear without Rescan.**
  - Covers adds, deletes, renames and moves of files and folders; size and date changes; sidecar changes; sidecar conflict copies.
  - Timing while the window is visible:
    - usually within about 5 s of activity settling on volumes that send change alerts;
    - within 60 s on degraded volumes;
    - on focus or within 5 min where alerts silently never arrive and the probes missed it (R7).
- [ ] **R2: Refresh is silent and keeps the user's place.**
  - No progress bar, no closed dialogs, no disabled controls.
  - Folder, sort and filters stay. Selection stays, minus removed rows.
  - The visual scroll position stays. The row that contains focus (if it's in view), or else the first visible row, keeps its on-screen offset. That offset is computed at apply time from the previous render. Sort, filter and folder changes reset scrolling exactly as today. Nothing is written when nothing moved. At the very top of the list the view stays at the top, so a row inserted first is shown.
  - If the row holding focus is removed and focus would fall to the page body, focus moves to the row now at the same index, else the previous row, and to the table (`tabIndex={-1}`) only when no rows remain. Focus elsewhere, such as the search box, is never moved.
  - If the current folder was deleted, the view moves to the nearest existing parent (existing behavior).
- [ ] **R3: No refresh while the user is in the middle of something.**
  - That covers:
    - any dialog, and any menu that acts on rows, tags or libraries (row context menu, sidebar tag menu, Remove library);
    - the notes editor while open, or a tag edit being saved;
    - bulk edit, delete or recovery confirmation;
    - rename preview or apply;
    - any save or operation, the update dialog or an installation;
    - a manual scan.
  - The column, theme and select menus don't block, because they don't act on rows.
  - An inline tag-input draft with text blocks. Stale-edit recovery runs inside the operation, so it isn't affected.
  - "Healthy" only means the watcher is armed. notify 9.0.0 reports Windows overflows as rescan events and Windows read failures as errors, but a Windows root rename or delete-then-recreate can still stop the watch silently, and FSEvents has no error channel after start. So the safety rescans never depend on it.
  - A refresh already running when the app becomes blocked is cancelled without the main thread waiting, and its result is never applied.
  - The blocked check is read synchronously both when a refresh starts and when its result arrives.
  - Pending changes apply right after.
- [ ] **R4: A refresh that finds nothing new changes nothing.**
  - "Nothing new" means the result equals what the frontend already shows.
  - No settings write, no rename-preview invalidation, no catalog re-render.
  - Rows the frontend doesn't have yet are always delivered: after a dropped result, Stop or a failed scan.
  - Carve-out: each metadata edit causes one self-induced refresh that commits and re-renders once (ADR Consequences).
- [ ] **R5: Works on OneDrive, Dropbox, Google Drive (CloudMounter on macOS, Google Drive for desktop on Windows) and iCloud Drive, on macOS and Windows.**
  - Refresh itself never reads file contents. It reads metadata, plus sidecars exactly as scans do.
  - An open Details preview of the selected file may reload, and so download it, when that file changed.
- [ ] **R6: Sync storms stay calm.**
  - The first refresh comes 2 s after activity settles, or 30 s after activity began, whichever comes first.
  - The first four refreshes of an activity can come 5 s apart, so a short run of Finder changes, or an edit's own sidecar write followed by an outside change, each shows within seconds (T16, T17; the user chose this short burst on 2026-11-29).
  - After those four, or after a refresh forced by the 30 s cap, at most one refresh per 30 s, however activity is spaced, until a minute passes without a refresh.
- [ ] **R7: Safety net.** A refresh runs:
  - on window focus, at most once per 30 s, healthy or degraded;
  - after every watch arm (or failed arm), unthrottled. Becoming visible after being hidden re-arms the watch, so a return to the window starts exactly one refresh (C67, measured in T17); it doesn't mark a refresh due by itself. The window focus that usually comes with a return, before or after it, waits for that re-arm too (at most 15 s, then it starts anyway), because T17 measured two starts at d1bc0e4 when only becoming visible waited.
  - A failed refresh waits 60 s before the next try, except that a watcher change ends that wait at once, so a folder that comes back shows within seconds (T17).
  - every 5 min while healthy, and every 60 s while degraded, counted from the end of the last refresh and never sooner than five times that refresh's duration, so a slow volume isn't polled flat out. A tick that lands while a refresh runs is dropped.

  "Degraded" means any of:
  - arming failed, or the Mac watcher is switched off at build time;
  - the volume is not local;
  - the approved root matches a no-alert prefix recorded by the S2/S4 probes (for example `~/Library/CloudStorage/<Vendor>-`).
- [ ] **R8: A missing library folder is handled honestly.**
  - While rows are shown and the folder is temporarily missing, the rows stay and the notice reads "Library folder unavailable, showing last scan". Examples: the cloud app is signed out, a drive is asleep, the folder was renamed away.
  - Other refresh errors show "Couldn't check for changes, showing last scan".
  - With no rows shown, no notice is added and the existing scan alert stays.
  - Retries back off to 60 s.
  - A refresh that delivers rows clears that library's manual-scan error.
  - The notice clears when a manual scan starts, on library switch, and on success.
  - The watch is re-armed when the folder returns.
- [ ] **R9: Security stays as it is.**
  - Only an approved root is watched. It is checked like `approved_edit_root` (the canonical path must equal the stored root), with the check made outside the backend lock and the root text re-checked at commit.
  - Change-alert paths are hints. They are only used for the junk check inside the native thread, and are never used to open, read or write files, and never stored, logged or sent.
  - Every refresh runs the existing guarded scanner from the root.
  - Watch tokens are fenced, and native disarms the watch on library switch, choose and remove.
- [ ] **R10: Windows cloud placeholders work (conditional on Gate S1, from in-app evidence).**
  - Inside cloud folders: scan, sidecar read and write, reconnect and Trash all work.
  - Symlinks, junctions and mount points are still refused.
- [ ] **R11: Conflict copies are noticed.** Each service's sidecar conflict copies show the existing "Possible metadata conflict copy" issue, and their alerts count as relevant.
- [ ] **R12: Rescan and Stop keep working.**
  - Manual Rescan works as today and cancels a running background refresh.
  - After Stop, background refresh pauses until the next Rescan or library switch.
  - A successful manual scan clears only background signals older than its own start.
- [ ] **R13: Hidden means idle.** While the window is hidden or minimized:
  - no background scans run;
  - the watch is released, so the folders above the library can be renamed on Windows;
  - on return, a refresh always runs.
- [ ] **R14: No new exposure.** No new usage events (refresh never emits `library_scanned`), no new frontend permissions, no CSP change.
- [ ] **R15: Editing right after a sync works without Rescan.**
  - A tag edit, notes save, bulk edit or single-item Delete can fail on the stale snapshot after sync changed a row's sidecar. The operation then refreshes the list before it finishes, using a shared helper called from all four operations, for both thrown and partial-result errors.
  - When that refresh was applied, the message reads "This item changed outside the app. The list is updated; try again." Batches with more than one target say "Some items…", and partial deletes keep their "N of M" count. An immediate retry succeeds. Otherwise the native message stays.
  - A notes draft is moved to the new revision and keeps its text. If the notes themselves changed outside the app, the message says so before the user saves. No refresh or recovery path discards typed notes; only Cancel does.
  - Bulk and delete dialogs are closed on this outcome and reopened by the user.
  - Reconnect and remove-missing keep their own messages.
  - When the refresh had already landed, the edit succeeds the first time.
  - The seven matching native messages are pinned in `fixtures/stale-messages.json`.

## Selected Approach

The approach is "Watch + safety check" (user-selected 2026-11-12), delivered in one release with the watcher (D1).

```
outside change on disk
   │  OS alert (FSEvents / ReadDirectoryChangesW) via notify
   ▼
native coalescer (own junk list, by path component):
   first Changed at 2 s quiet or 30 s after activity began; the first four
   of an activity ≥5 s apart, then ≥30 s apart until a minute without one
   ▼  Channel signal {token, kind} (no paths)
frontend scheduler: seq++, dirty; start only if visible, not paused,
                    getRefreshBlocked() false, gap/backoff passed
   │  refresh_library(libraryId, scanId, knownToken)
   ▼
native: root text under lock → validate + guarded scan outside lock → lock:
   ├─ generation or root text changed → stale
   ├─ token ≠ native snapshot → commit (persist, snapshot, note_mutation)
   └─ token ≠ knownToken → rows + token + committed flag, else "unchanged"
   ▼
frontend: apply only if getRefreshBlocked() false and op epoch unchanged

safety net: focus (throttled), visible-again, after arm, 5 min / 60 s
stale edit: failed op runs one refresh before releasing its lock, then "try again"
```

### Approaches considered

| | Watch + safety check (selected) | Timer only | Watch + partial rescans | Staged: timer first, watcher later |
|---|---|---|---|---|
| Latency | ~2–5 s; 60 s degraded | up to ~60 s | ~2 s | Stage 1 like timer |
| New dependency | `notify`, `libc` (direct) | none | `notify` | none, then `notify` |
| Risk | Medium | Low | High | Low, then Medium |
| Decision | chosen | rejected (slow) | rejected (merge complexity) | rejected by the user (D1) |

## Components

### Native (Rust)

- **Catalog token (`backend.rs`).**
  - `catalog_token(assets, issues)` returns a hex SHA-256 over the assets (already sorted) and the issues sorted by `(path, message, details)`.
  - `seal_token(&mut ScanResult)` recomputes it after any later change to a result's rows. The repair fallbacks in `milestone5.rs` use it.
  - `ScanResult` gains `catalog_token`, computed in `scan_tree_cancellable`.
  - `EditSnapshot` stores the token of the result it was built from.
- **`commit_scan` (`backend.rs`).** The post-scan block from `scan_library`, moved out unchanged. It returns `Ok(false)` when the library or root no longer matches.
- **Async `cancel_scan` (`backend.rs`).** Same name and arguments, now running in `spawn_blocking`.
- **`refresh_library(library_id, scan_id, known_token)` (`backend.rs`).**
  1. Under the lock: check `startup_issue`, read the root text, read `current_generation()`, and insert the cancellation entry. Then release the lock. No library-volume file system call happens under the lock. The app-data settings write in `commit_scan` stays there, as in `scan_library`.
  2. Create `RefreshRegistration`, a drop guard compared with `ptr_eq` that tolerates a poisoned lock.
  3. Outside the lock: run `validate_root` with the canonical-equals-stored check, then a cancellable guarded scan.
  4. Under the lock again:
     - cancelled → `cancelled`;
     - generation or stored root text changed → `stale`;
     - token differs from the snapshot → `commit_scan` (`Ok(false)` → `stale`);
     - token differs from `known_token` → `changed` with the result and `committed`;
     - otherwise → `unchanged`.
- **`watch.rs` (new), split into pure and runtime parts.**
  - **Pure parts:**
    - the coalescer (formula in R6);
    - the junk filter, matched by path component and covering the app's data, local-data and cache folders. Those folders are canonicalized outside the locks, so Windows `\\?\` paths match;
    - the volume classifier: macOS `libc::statfs` (`MNT_LOCAL`, `f_fstypename`); Windows `GetVolumePathNameW`, then `GetDriveTypeW` and `GetVolumeInformationW`; plus `NO_ALERT_ROOT_PREFIXES` and `NO_ALERT_FS_NAMES` from S2/S4;
    - `WatchSignal { token, kind }`, where `kind` is `changed` or `degraded` with a reason: `watch-unavailable`, `watch-error`, `volume-non-local`, `volume-no-alerts` or `watcher-disabled`.
  - **Runtime parts:**
    - Watcher thread loop: check `stop` on every pass; on `Timeout`, poll the coalescer; on `Disconnected`, exit; on `Ok(Err)`, send `Degraded` once and exit.
    - `WatchState`: the active watch (`token`, `library_id`) plus a `fence`.
    - Async `watch_library`: allocates its token on entry; resolves and validates the root outside both locks; installs only if its token is above the fence and above the installed token; returns `WatchArm { token, healthy, reason }`.
    - Async `unwatch_library(token)`: advances the fence and drops off the main thread.
    - The `activate_library`, `choose_library` and `remove_library` wrappers call `disarm_unless(Option<active id>)` on `Ok`. That drops a watch whose library is no longer active (off the main thread), and advances the fence to the highest token allocated so far.
    - Replaced or rejected watchers are always dropped in `spawn_blocking`.
- **Windows placeholders (Track A, only if S1 confirms).**
  - **First try:** process placeholder mode at startup. It needs the `Win32_System_LibraryLoader` feature, and negative return codes map to `Err`.
  - **Fallback:** one shared tag classifier used by all three guard families.
- **Stale-message pin:** `fixtures/stale-messages.json` lists the seven native messages matching `rescan before (editing|deleting)` (excluding "Duplicate metadata UUID"). A Rust test extracts those literals from the sources and compares them with the fixture.
- **Debug start counter:** the off-by-default Cargo feature `refresh-debug-counter` counts refresh starts (counts only). The default build excludes it.
- **Dependencies:** `notify = { version = "=9.0.0", default-features = false, features = ["macos_fsevent"] }` under `[dependencies]`, and `libc = "0.2"` under `[target.'cfg(target_os = "macos")'.dependencies]` (add it with `cargo add libc@0.2`, because a bare `cargo add` bumps the lock). 8.2.2 was audited and approved 2026-11-12; the user chose to move to 9.0.0 after the 2026-11-28 re-audit (`adr/background-refresh/audit/notify-9.0-audit-2026-11-28.md`).
- **Mac kill switch:** `TAG_ASSET_MANAGER_MAC_WATCHER=off` at build time (`option_env!`, plus `cargo:rerun-if-env-changed` in `build.rs`) makes `watch_library` return `healthy: false` with the non-transient reason `watcher-disabled` on macOS. Release workflows pass the repository variable `MAC_WATCHER`, which is unset by default (watcher on).

### Frontend (TypeScript)

- **`src/types.ts`, `src/native.ts`**:
  - `ScanResult.catalogToken`;
  - the `RefreshOutcome`, `WatchSignal` and `WatchArm` types;
  - the `refresh`, `watchLibrary` and `unwatchLibrary` methods, desktop only.
- **`src/backgroundRefresh.ts` (new)** holds a pure scheduler and the blocked predicate.
  - Signal sequence numbers; dirty is cleared when a refresh starts.
  - Intervals: healthy, degraded, `MIN_GAP`, 60 s error backoff.
  - Focus is throttled; arm results are not, and becoming visible refreshes only through the re-arm. After a return, nothing starts until the re-arm reports or `ARM_GRACE_MS` (15 s) passes. A change signal ends the error backoff.
  - Paused after Stop, exposed as `paused`. `unblocked()` restarts it at once when blocking ends.
  - Re-arm at most once per 60 s, transient reasons only.
  - `onStatus` fires at most once per 60 s.
  - `isRefreshBlocked(flags)`.
- **`src/useLibrary.ts`.**
  - `refreshQuietly` reports an outcome in `finally`. It checks `getRefreshBlocked()` at start and again at apply, plus the operation epoch.
  - Tracks the applied `catalogToken` for every full apply: scan, refresh, repair, rename preview. Clears it after partial results, Stop and a failed scan.
  - Cancels on block, unmount, manual scan, and install (awaited).
  - A shared stale-recovery helper is called from `editTags`, `editNotes`, `bulkEditTags` and `deleteAssets`, for both catch blocks and partial `result.error`. While the operation lock is held, it runs one refresh. Only if that refresh is applied does it set the mapped message and return `stale-refreshed`. The fixture drives the tests.
  - Watch lifecycle with tokens: unwatch when hidden, re-watch when visible, unwatch late arms, ignore stale-token signals.
  - Error origin tracking: a refresh that delivers rows clears that library's manual-scan error.
  - `refreshProblem` is set only while rows are shown.
  - Never calls `trackUsage`.
- **`src/App.tsx`, `src/components/AppUpdates.tsx`.**
  - A synchronous `getRefreshBlocked()` built from App state. It includes `notesDraft !== null`.
  - On `stale-refreshed`: the notes draft is moved to the new revision, keeping its text, and the bulk and delete dialogs close.
  - `visibilitychange` and `focus` listeners, plus the native window's minimized state on resize and focus changes (WebView2 on Windows reports a minimized window as visible).
  - Apply-time scroll anchoring, but none when the previous `scrollTop` was 0.
  - The focus fallback: the same index, else the previous row, else the table (`tabIndex={-1}`), with `focusedRowId` tracked via `focusin`.
  - An always-mounted status region in the summary strip. It stays empty while refresh is paused.
  - `AppUpdates` awaits `onBeforeInstall`, inside its installing guard, bounded to 10 s. It resolves when any in-flight refresh has ended.

### Docs

- **`CLAUDE.md`:** the boundary, the architecture, the `note_mutation` dependency, and the rule "no library-volume file system call under `Inner` on background paths (the app-data settings write in `commit_scan` stays under the lock)".
- **`README.md`:** feature line; Windows folder-lock note; "Last scan" shows the last Rescan, or the last time a change was found.
- **`docs/manual-test-plan.md`:** the REFRESH rows, and updates to M3-11, M2-09, PLATFORM-05 and PLATFORM-06.
- **`docs/progress-log.md`:** new dated entries only.

## Spikes and probes

| ID | When | Question | Decides |
|---|---|---|---|
| S1 | Before Track A; tonight with the #21 test build | Does the app itself show placeholders as reparse points when scanning OneDrive, Dropbox, iCloud and Google Drive folders? PowerShell `Attributes`/`fsutil` are supporting evidence only. Also: Google Drive stream or mirror mode, and whether a GitHub (NSIS) copy is installed. | Track A in or out, and its form |
| S2 | Before T5, on this Mac | Zero-code FSEvents probe on a disposable `TAM-refresh-check` folder in each cloud folder. Do changes made on another device produce events? Do files stay dataless after a metadata read? | `NO_ALERT_ROOT_PREFIXES`; R5 evidence |
| S3 | T3, right after T1 | `scan_tree` plus token cost on 1k/10k/50k local files; one 10k run in a cloud folder on macOS, and on Windows (the user runs the benchmark binary) | Stop threshold: 10k files over 2 s locally or 5 s in a cloud folder means stop and ask |
| S4 | Before T5, on Windows | Zero-code PowerShell `FileSystemWatcher` probe per service, including Google Drive stream or mirror mode | `NO_ALERT_FS_NAMES` / prefixes |
| S5 | T4, before T6 | `notify` and `libc` audit (2026-11-12); notify 9.0.0 re-audit (2026-11-28) | Dependency approval |

## Domain Agents

- **Rust:** main session (no Rust agent exists).
- **Frontend:** `typescript-frontend-engineer` (Sonnet).
- **Reviews:** `reviewer-concurrency`, `reviewer-silent-failures` and `reviewer-skeptical-senior` (Opus). They run before the native proofs.
- **Dependency audit:** `reviewer-dependency-audit` (Opus).
- **Docs:** `technical-documentation-engineer` (Sonnet).

## Open Questions

1. Resolved: Track A ships first if S1 confirms the problem.
2. Resolved: code starts after PR #21 merges.
3. Resolved: Google Drive is CloudMounter on this Mac and Google Drive for desktop on Windows.
4. Windows test-build isolation for A6/T18: decided after tonight's evidence.

## Trade-offs Accepted

- **Scan cost:** a full rescan per burst. One self-induced commit after each edit. One extra scan when a settings write or manual action overlaps a refresh.
- **Dependencies:** `notify =9.0.0` and direct `libc`. 9.0.0 closes 8.2.2's silent Windows overflow and error gaps and removes its known macOS panic sites (the kill switch stays as a precaution). Remaining gaps: a Windows root rename or delete-then-recreate can stop the watch silently, and FSEvents has no error channel after start. Re-audit at notify 9.0.1 or 9.1.
- **Windows locks:** while the window is visible, the folders above the library are locked, and a USB library can't be ejected.
- **Stale rows while blocked:** rows can be out of date while the app is blocked.
- **A cancel that races a refresh's registration** may let one refresh commit. A rename preview started in that instant then reports its existing "out of date" outcome.
- **Restore cost:** returning from hidden cost two scans (focus or visible, then armed). Measured in T17 (C67) and fixed: a return waits for its re-arm.
- **Slow fallback for silent services:** where a watch arms but alerts never arrive and the probes missed it, changes appear on focus or within 5 min.
- **Not handled:** iCloud `.Name.icloud` stubs on macOS 13 and older.

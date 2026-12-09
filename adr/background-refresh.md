# ADR: Background library refresh

**Date:** 2026-11-12. Revised the same day after consultation rounds 1, 2 and 3 (`adr/background-refresh/concerns.md`).
**Status:** Accepted. Implemented on `feature/background-refresh` through T16 (independent review and its fixes, 2026-11-29); not merged. T17 (macOS native proof) and T18 (Windows proof, PR, merge) are still to run. Order of checks, with their state:
- Gate S1 (in-app Windows evidence) runs before Track A. Done for OneDrive on 2026-11-18: the packaged app scanned online-only placeholders like local files, so Track A was not started. Dropbox, Google Drive and iCloud in-app evidence on Windows is still owed and runs with T18's CLOUD-W rows; if any of them shows the reparse-point problem, Track A comes back before Track B merges.
- S3 (scan cost) is T3, right after T1. Done 2026-11-28.
- The zero-code alert probes S2 and S4 run before watcher code (T5). Done 2026-11-28.
- The `notify` audit S5 completes before `notify` is added (T6). Done, then redone for `notify` 9.0 on 2026-11-28.

**Complexity:** Medium. It adds a native watcher module and a new Rust dependency (`notify`), a new `refresh_library` command beside the unchanged `scan_library`, a catalog token on scan results, an async `cancel_scan`, a frontend scheduler, and possibly a Windows placeholder change.

## Context

The catalog changes only on manual Rescan. Libraries often sit in cloud-synced folders; the user uses OneDrive, Dropbox, Google Drive and iCloud Drive on macOS and Windows. Outside changes stay invisible until Rescan, and a sidecar changed by sync makes the next tag edit fail with "rescan before editing".

On Windows, three guards refuse the reparse-point attribute: `reject_reparse_or_symlink` (13 call sites), `reject_manifest_metadata` and `target_has_single_link`. Microsoft documents that most applications see cloud placeholders "exposed", but per-process defaults differ, so whether this app sees them is unknown until Gate S1 tests the app itself.

Design: `docs/design/background-refresh.md`. Plan: `docs/design/background-refresh-plan.md`.

## Decisions

1. **Update automatically, in place, without surprises.**
   - Refresh is silent: no progress, no closed dialogs, no disabled controls.
   - Folder, selection, sort and filters stay.
   - Scroll stays visually. When rows change, the row that contains focus (if visible) or the first visible row keeps its on-screen offset. The anchor is computed when the rows are applied, from the previous render. Nothing is written when nothing moved. At the very top of the list the view stays at the top, so a row inserted first is shown.
   - If the focused row disappears and focus would fall to the page body, it moves to the row now at the same index, else the previous row, and to the table only when no rows remain.
   - Manual Rescan stays and cancels a running background refresh.
   - Background refresh pauses after Stop until the next Rescan or library switch.
   - Single delivery including the watcher (user decision D1, "All at once").
2. **OS change alerts trigger silent full rescans, plus safety checks.**
   - A `notify` recursive watcher on the approved root of the active library feeds our coalescer. It sends a pathless `Changed` 2 s after activity settles, or 30 s after the activity began if it never settles, whichever comes first. The first four signals of an activity are at least 5 s apart; after that, or after a signal forced by the 30 s cap, at most one per 30 s until a minute passes without a signal (revised in T16 and T17).
   - The frontend also refreshes:
     - on focus (throttled to once per 30 s);
     - after every watch arm, including the re-arm on becoming visible again after being hidden, so a return starts one refresh; a window focus that comes with the return waits for that re-arm (C67, T17);
     - every 5 min while healthy, or 60 s while degraded.
   - "Degraded" means any of: arming failed; the volume is not local; the root matches a no-alert entry recorded by the S2/S4 probes; or the Mac watcher is switched off at build time. Those entries are matched against the approved root path, never against event paths.
   - "Healthy" only means armed. notify 9.0.0 reports Windows overflows as rescan events and Windows read failures as errors, but a Windows root rename or delete-then-recreate can still end the watch silently, and FSEvents has no error channel after start. So the safety rescans run on their own schedule whatever the watcher reports, and neither the UI nor the docs claim that overflows or watcher failures are always detected (dependency audits, 2026-11-12 and 2026-11-28).
   - Mac kill switch (user decision, 2026-11-12): notify 8.2.2 panicked, and with `panic = "abort"` the app quits, on an FSEvents flag it didn't know or a non-UTF-8 path. 9.0.0 removed those panic sites (audit, 2026-11-28); the switch stays as a precaution. A build-time variable turns the macOS watcher off for a release, and refresh then runs on focus and timers only.
   - `Degraded` is sent once per change out of healthy. Only transient reasons are re-armed (at most once per 60 s), and errors back off to 60 s.
   - The watcher is armed only while the window is visible, because a Windows directory watch blocks renaming the folders above the watched one.
   - Rejected: timer-only polling, partial subtree rescans, and staged delivery.
3. **Alerts are hints, never inputs; background work never blocks the UI.**
   - Event paths are only checked, component by component, against the watcher's own junk list inside the native thread. The list holds `.DS_Store`, `Thumbs.db`, `$RECYCLE.BIN`, `.Spotlight-V100`, `.Trashes`, `.asset-tags.tmp-*`, `.settings-*`, and the app's data, local-data and cache folders. Those folders are compared in canonical form, so Windows `\\?\` paths match.
   - `.asset-tags.json` and its conflict copies are always relevant.
   - Paths are never used to open, read or write files, and are never stored, logged or sent.
   - Every refresh runs the existing guarded scanner. The root is checked like `approved_edit_root`, except that no library-volume file system call (root validation, traversal, sidecar reads) is made while holding the backend lock on any background path. The app-data settings write in `commit_scan` stays under the lock, as in `scan_library`. The steps:
     1. read the root text under the lock;
     2. validate it outside the lock;
     3. re-check the stored root text at commit.
   - `cancel_scan` becomes async, so the main thread never waits for the backend lock.
   - Watch tokens are allocated when `watch_library` is called, behind a fence. Unwatch advances it to the token it names; disarm advances it to the highest token allocated so far. A late or older arm is never installed.
   - The frontend unwatches arms that resolve after cleanup and ignores signals carrying a stale token.
   - The `activate_library`, `choose_library` and `remove_library` wrappers disarm, only on success and only when the watched library is no longer active.
   - Watchers are swapped under their lock and dropped off the main thread.
   - The watcher lock and the backend lock are never nested.
4. **Unchanged means untouched, measured against what the user sees.**
   - Every full scan result carries a catalog token: SHA-256 of the assets plus the sorted issues, excluding `scan_id` and `scanned_at`.
   - The token is sealed again after any later change to the result's rows.
   - `refresh_library` takes the token the frontend last applied and returns rows when the fresh token differs from it.
   - Settings, the edit snapshot and `note_mutation` change only when the fresh token differs from the native snapshot's token.
   - The frontend sets its token from every full result it applies: scan, refresh, repair scans, rename preview.
   - It clears the token after partial operation results, Stop and a failed scan.
   - Staleness uses the existing `RenameState::current_generation()`. A changed generation, or a changed library root at commit, means `stale` and nothing is committed.
5. **Refresh only when idle and visible; blocking cancels; a stale edit recovers in place.**
   - One predicate decides "blocked". It is read synchronously when a refresh starts and again when its result arrives. It covers:
     - dialogs, and menus that act on rows, tags or libraries;
     - the notes editor while open, and a tag edit while saving;
     - any operation, the update dialog and installation, and a manual scan.
   - An inline tag-input draft with text also blocks. Rows inserted above can unmount the row during the commit and lose the typed text. The stale-edit recovery below runs inside the operation, outside the blocked check, so a draft can't stall it (round 6).
   - Becoming blocked cancels a running refresh, without waiting on the main thread. Becoming unblocked restarts the scheduler at once. Results are applied only if, on arrival, the predicate is false and the operation epoch is unchanged. Otherwise they are dropped and the token guarantees a later delivery.
   - Dirty flags use a signal sequence number. A refresh clears dirty at its start; a successful manual scan clears only signals older than its own start.
   - A tag edit, notes save, bulk edit or delete can fail with a message matching `rescan before (editing|deleting)`, either thrown or as a partial result's error. "Duplicate metadata UUID" and tag rename are excluded. A shared helper then handles it:
     1. it runs one refresh while the frontend operation lock is still held;
     2. if that refresh was applied, it shows "This item changed outside the app. The list is updated; try again." with the native text in `details`. Batches with more than one target say "Some items…", and partial deletes keep their "N of M" count;
     3. otherwise the native error stays and the scheduler is marked dirty.

     Inline tag edits and single-item Delete can then retry at once. An open notes draft is moved to the new revision and keeps its text. If the notes themselves changed outside the app, the message says so before the user saves. Bulk and delete dialogs are closed on this outcome and reopened by the user. The seven matching native messages are pinned by a shared fixture.
   - The refresh registration is removed by a drop guard created after the lock is released.
   - Installation awaits the end of any in-flight refresh, bounded to 10 s; native then refuses with its existing message.
6. **Cloud-safe and honest about failures.**
   - Refresh reads metadata and sidecars only. An open Details preview of the selected file may reload, and so download it, when that file changed.
   - With rows shown, an unavailable root keeps them and shows "Library folder unavailable, showing last scan" (only for scan-root errors). Other errors show "Couldn't check for changes, showing last scan".
   - With no rows shown, no notice is added; the existing scan alert stays.
   - A refresh that delivers rows for the active library clears that library's manual-scan error.
   - The notice clears when a manual scan starts, on library switch, and on success.
   - Sidecar conflict copies keep the existing "Possible metadata conflict copy" issue, and their alerts are relevant.
7. **Windows cloud placeholders, decided by Gate S1 (in-app evidence).**
   - If the app itself shows placeholders as reparse points, first try a single startup call: `RtlSetProcessPlaceholderCompatibilityMode(PHCM_DISGUISE_PLACEHOLDER)`, via `GetProcAddress`, with negative return codes treated as failure. Cloud placeholders then look like normal files to every existing guard, while symlinks, junctions and mount points stay visible and refused.
   - Only if that fails does a reparse-tag classifier (cloud-files family accepted; name surrogates and unknown tags refused) replace the attribute check in all three guard families.
   - Either way, the fix ships first, as its own PR.
   - If only the NSIS build shows the problem, Track A comes back before Track B merges.
8. **No new usage events, frontend permissions or CSP changes.** Refresh never emits `library_scanned`.

## Consequences

- **Dependencies:** `notify =9.0.0` (`default-features = false`, `macos_fsevent`) and `libc 0.2` (macOS only, stays at 0.2.190). 8.2.2 was audited 2026-11-12 and approved by the user; the user chose 9.0.0 after the 2026-11-28 re-audit (`adr/background-refresh/audit/`). Against the main branch they add 8 lockfile packages (the 7 audited for 8.2.2 plus xxhash-rust), with notify-types at 2.3.1. Re-audit at notify 9.0.1 or 9.1.
- **Cost:**
  - Full rescans cost O(library) per change burst.
  - Each metadata edit causes one self-induced refresh that commits and re-renders once, because the app's own sidecar write is an alert and partial results clear the frontend token. Accepted for v1.
  - An overlapping settings write or manual action costs one extra full scan (`stale`).
  - A settings write happens on each refresh that finds a change.
  - S3 measures cost on local and cloud folders, on both OSes, before the watcher is built.
- **Latency:**
  - About 2–5 s on local volumes.
  - 60 s on degraded volumes, including probe-recorded no-alert services.
  - On focus or within 5 min where a watch arms but alerts silently never arrive and the probes missed it.
  - Changes wait while the app is blocked or hidden, and are applied on return.
- **Windows locks:** while the window is visible, the folders above the library probably can't be renamed or moved, a USB library can't be safely ejected, and OneDrive may report a sync error for a remote rename of those folders. Minimizing releases the watch. The README says so.
- **Not handled:** iCloud `.Name.icloud` stubs on macOS 13 and older.
- **Manual acceptance:** service-dependent rows run per service and OS; the rest once per OS. Browser and jsdom evidence don't prove watcher behavior.

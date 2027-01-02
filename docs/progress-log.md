# Progress log

## Milestone 1 — scaffold and mocked interface (2026-10-05)

Built on `feat/milestone-1-desktop-scaffold`; no commits or pushes made during this milestone.

### Delivered

- Tauri v2 desktop shell with React, TypeScript, Vite, Tailwind CSS, pnpm and Vitest. Offline bundled fonts; no runtime remote assets.
- Dense 16-row sample catalog: All assets, Untagged, Needs attention, grouped tags with counts, required/excluded tag and quoted-path search, sortable/resizable columns, optional column visibility, click/Shift/Ctrl/Command selection, keyboard row selection and optional inspector.
- Typed frontend `Asset` / `LibrarySummary` shapes; native DTO commands deferred.
- Three frontend test files: catalog logic (21 tests), UI behavior (8), fixture library (3).
- Inert sample library with per-directory version-1 JSON, UUIDs, `.` folder tags, missing reference and Unicode path.
- README setup/build/platform prerequisites; metadata target specification; manual Windows/macOS/OneDrive plan.

### Verification

- `pnpm install --frozen-lockfile`: passed.
- `pnpm test`: **32 tests passed across 3 files**.
- `pnpm build`: **passed**, TypeScript plus Vite production output in `dist/`. Earlier fixture test type errors (`node:fs`, `node:path`, `ImportMeta.dirname`) fixed with explicit Node types in `tsconfig.json` and build rerun.
- `pnpm tauri dev`: native dev compile finished in 48.84 seconds; executable launched. Native on-screen 1440×900 window verified through OS window list on Apple Silicon macOS.
- Native screenshot attempt failed `could not create image from window`. Native WKWebView content/interaction not independently verified. Do not substitute browser screenshots for native screenshots.
- Separate Chrome smoke over Vite frontend: 16 initial rows; query `category:animal style:flexi -status:printed` returns 2; selecting result displays inspector; no JavaScript errors. Screenshots visually inspected.
- `cargo test --manifest-path src-tauri/Cargo.toml`: passed test-profile compilation with **0 Rust tests**. Backend only launches shell; requested manifest/path/atomic-write Rust tests belong with native features.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` and `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings`: passed.
- Native release `pnpm tauri build --no-bundle`: **passed**, optimized build finished in 2m 29s; 4.5 MB executable at `src-tauri/target/release/tag-based-asset-manager`. This is a host executable, not a signed installer.
- Windows 11, Intel macOS, installers, signing/notarization and OneDrive synchronization **not tested**.

Rust was absent initially. Installed Homebrew `rustup`, stable toolchain, `rustfmt` and `clippy`; used `export PATH="$(brew --prefix rustup)/bin:$PATH"`. Homebrew no longer supplies `rustup-init`; use `rustup toolchain install stable --profile minimal` and `rustup default stable` instead. No shell startup file changed.

### Scope limits

No native folder picker, root authorization, scan, manifest parsing/writes, single/bulk tag editing, saved-search persistence, open/reveal/copy paths, reconciliation, validation or backup export yet. Native-dependent UI actions disabled and marked as later milestones. No user library is read or changed. Demo state and column preferences reset on relaunch.

Query follows requested semantics: unquoted plain tokens required tags; `-tag` excluded; quoted text filename/relative-path search. Earlier concurrent edits briefly disagreed; final code/tests agree.

## Milestone 2 — native libraries and read-only scan (2026-10-05)

Branch `feat/milestone-2-safe-library-scanning`; resumed after interrupted session. No commits or pushes.

### Built

- Rust-only native folder picker; library roots and active registration durable in app-data `settings.json`, never library metadata. ID-only frontend commands, no broad filesystem/dialog permissions.
- Background recursive scan for files/folders plus root `.`; relative paths, type, timestamps and size; excludes sidecars/OS junk/private temporary files. Metadata only, no file/manifest contents read.
- Progress Channel and structured scan issues; links/reparse points/non-Unicode entries skipped and reported. Root canonical validation rejects changed approvals.
- Typed DTO bridge and lifecycle hook; stale scan IDs/generations discarded after switch/remove/unmount, cancellation retains library, old rows cleared on failed rescan.
- Real-library selector, registration-only removal confirmation, first-run/empty/loading/error states, scanned table and optional inspector. Browser shows desktop-required state rather than mock catalog.
- Tag metadata explicitly not loaded; parsing/editing still milestone 3. Existing catalog query semantics unchanged.

### Verification so far

- Frontend frozen-lockfile installation, production build and **53 tests across 5 files passed**, including no-active-library selector regression.
- Browser smoke passed zero rows, disabled picker, desktop-required message, panel toggles and no JS errors; screenshot inspected.
- Native dev executable launched; isolated native window screenshot inspected with real registered library rows and selected asset details. No screenshot or user library data published.
- Native picker automation not run: Accessibility permission unavailable. User picker/cancel/restart/platform tests remain in manual plan.
- **12 Rust tests passed**: settings roundtrip/malformed preservation, rejected malformed mutation, closure/persist rollback, root-only scan, missing-root structured error, fixture Unicode scan, junk/byte invariance, symlink/non-Unicode skipping, settings symlink rejection, approved-parent replacement rejection and 128-entry progress batches.
- Rust format check and `cargo clippy --all-targets -- -D warnings` passed.
- `pnpm tauri build --no-bundle` **passed** on Apple Silicon, optimized build finished in 1m 47s; executable at `src-tauri/target/release/tag-based-asset-manager`. Installer bundles/signing not tested.

### Limits

Windows/Intel, installers/signing and OneDrive synchronization not tested. Standard path revalidation does not eliminate hostile concurrent filesystem substitution. All Windows reparse entries skipped, including some Files On-Demand placeholders. In-flight scan may finish after removal, but cannot restore removed registration; frontend ignores its result. Large tables not virtualized. All scanned tags empty, no sidecar validation or UUID identity yet.

## UI cleanup before milestone 3 (2026-10-05)

Branch `fix/ui-deduplicate-library-scan`. Sidebar is sole expanded-panel location for active library selector and root path; redundant breadcrumb and library/location summary cells removed. Collapsed sidebar shows library context in header only. Compact summary retains asset count and last scan. Catalog owns one progress strip and one Rescan action; duplicate outer progress, sidebar progress/count, and repeated scanning headline removed. Progress counts use locale formatting.

Verification: three new regression tests failed against duplicates before cleanup, then full 56-test frontend suite and TypeScript/Vite build passed. Browser route-intercepted mock hook exercised scanning, idle, rescan and sidebar-collapse states; screenshots inspected, no JavaScript errors. Mock existed only in scratch browser test, never production app. No backend/filesystem changes or user library scans. Native rebuild/interaction not rerun for this UI-only cleanup. No commits/pushes.

## Milestone 3 — sidecar metadata and single-item tags (2026-10-05)

Branch `feat/milestone-3-sidecar-tags`. No commits or pushes.

### Built

- Strict version-1 per-directory manifest parsing with valid UUIDs/timestamps/string tags/notes, safe direct-child keys, duplicate JSON key rejection and unknown-field preservation.
- Scans load normalized display tags, notes and durable metadata UUIDs; no manifests/UUIDs created during scanning. Missing references retained as rows and original metadata left unchanged.
- New folder self `.` ownership; legacy parent entry honored when self absent; both-present/malformed/duplicate ownership blocks edits rather than merging identities.
- Direct compact Tags editor with colored chips, remove control, typed Enter creation, native datalist autocomplete, click-to-filter and horizontal overflow. Notes/UUID inspector read-only. Deduplicated library/progress/Rescan layout retained.
- `edit_tags` uses approved library/row IDs, successful-scan authorization snapshot, target-entry/owner revision and fresh validation. Tag edits serialized; no optimistic chips or erased failed input. Current-directory duplicate IDs and scan-known conflicts blocked.
- Same-directory temporary write, flush, metadata safety and exact-byte recheck, platform replacement; old file and temporary cleanup verified under injected failure. Existing identity, notes, unknown fields and stale entries preserved. Legacy no-op tag edits do not rewrite original bytes.

### Verification

- **81 frontend tests across 6 files passed**; TypeScript/Vite production build passed.
- **36 Rust tests passed**, including real command-domain first folder/root edits, sibling revisions, stale target/ownership, forged blocked-row revision, symlink escape rejection, copied fixture scan/edit/reload, UUID/notes/asset-byte preservation, malformed/invalid field/duplicate-key rejection and atomic failure cleanup.
- Rust formatting and all-target Clippy with warnings denied passed.
- `pnpm tauri build --no-bundle` passed on Apple Silicon; optimized executable built in 2m 49s, about 4.9 MB.
- Native dev launched with separate verification app-data identifier to avoid scanning/editing user library. WKWebView first-run window screenshot inspected. Accessibility automation unavailable; native picker/tag-write UI not automated.
- Browser isolated hook smoke verified add/remove/filter/inspector/error states; screenshot inspected. Backend mocked only in scratch browser route, no production fallback.
- Seven repository fixture files unchanged byte-for-byte after native tests; mutation tests use temporary copies. No user library metadata edited or uploaded.

### Limits and handoff

Windows/Intel, installer signing and cross-OS OneDrive synchronization remain unverified. Path-based checks and exact-byte preconditions minimize but do not eliminate hostile path swaps/external writes in final check/replace gap. Newly introduced cross-directory UUID duplicates need Rescan; edits do not rescan whole filesystem. Unix manifest hardlinks rejected; Windows rejects symlinks/reparse but hardlink-specific check not implemented. OneDrive conflict-copy auto-detection/merge not implemented. Missing item original kind may be unknown. Bulk tags, notes editing, saved searches, open/reveal/reconnect/export and explicit validation command remain later milestones.

Populated agent worktrees retained locally because project cleanup rule requires committed/pushed agent work and no commits/pushes were authorized. Final reviewed files integrated into primary branch; incomplete prior backend worktree not merged.

## Milestone 4 — bulk tags, filters and saved searches (2026-10-06)

Branch `feat/milestone-4-bulk-saved-searches`; no commits/pushes.

### Built

- Frozen-target bulk review modal: exact selected count, normalized added/removed tags, autocomplete, blocked selection handling, focus trap/Escape. Enter composes draft only; Cancel writes nothing; explicit Confirm invokes native mutation.
- Native preflight for every target before any writes. Shared owner entries grouped into one atomic sidecar replacement; UUID/notes/unknown/stale data retained. On later-folder failure, return completed assets and exact completed/selected count with technical details; no unsafe cross-directory rollback.
- All/Any required tags, NOT exclusions, quoted text, file/folder kind and browse view combine consistently.
- Per-library saved searches create, explicitly update/overwrite, rename preserving stored filters, and confirmed delete. Persist query/view/mode/kind atomically in app-data; legacy settings default missing saved-search list to empty. Malformed settings stay unchanged. Settings commands preserve current catalogue, no hidden rescan.
- Existing single-item editor and deduplicated library/progress layout retained.

### Verification

- Frontend full suite: **121 tests passed across 9 files**; TypeScript/Vite production build passed. Tests cover confirmation-only writes, cancellation, full saved filters, rename/delete, serialization, partial bulk response, busy serialization and stale lifecycle.
- Rust full suite: **45 tests passed**. Grouped-write test proves one replacement for folder self `.` and child together; injected later replacement failure preserves existing sidecar and cleans temp; stale/missing/blocked/duplicate preflight writes zero; preference closure/persist rollback and old-settings migration/reload verified.
- Rust formatting and all-target Clippy with warnings denied passed. Initial rollback test setup omitted active-library assignment; corrected. Six needless borrows fixed without validation changes.
- `pnpm tauri build --no-bundle` passed on Apple Silicon; optimized host executable built in 1m 11s, approximately 5.0 MB.
- Browser smoke over isolated mocked native hook: Enter/cancel zero writes, one explicit bulk confirmation, Any/kind filters, saved search create/rename/reload. Screenshots inspected. No production fallback or user file access in browser test.
- Native picker/bulk/settings UI interaction, Windows/Intel, installer signing and OneDrive synchronization not verified in this milestone. Domain tests use disposable libraries only.

### Limits

Atomic per manifest, not whole library. Earlier completed groups stay saved on later failure. External cross-directory UUID changes need Rescan; path/replace races remain existing limitation. Saved searches are local to this installation/library registration, not synchronized via sidecars. File actions, notes editing, reconnect, export and explicit metadata validation remain milestone 5 work. Agent workspaces retained under project rule requiring committed/pushed changes before cleanup; no commits/pushes authorized.

## Milestone 5 — native actions, validation, recovery and backup (2026-10-06)

Branch `feat/milestone-5-native-recovery-export`; no commits/pushes.

### Built

- Native Rust-only opener/reveal/clipboard actions, approved root + latest scan ID authorization and fresh existing-path checks. Double-click, inspector and context menu dispatch safe enum/IDs, never concatenated shell commands or broad webview filesystem access.
- Fresh read-only validation report for malformed/invalid metadata, missing references, duplicate UUIDs and unreadable directories. Likely metadata conflict copies excluded and reported, never merged/deleted.
- Explicit same-folder reconnect choice/review/confirmation for valid missing metadata. Fresh checks reject stale source, reappeared source, occupied/wrong-folder/linked target, duplicate identity and malformed library states. Exact UUID/tags/notes/unknown fields transferred atomically; asset bytes/paths unchanged. Durable repair followed by failed refresh returns committed rows and visible issue, not false failure.
- Native save-picker JSON metadata backup export to a new destination. Existing/symlink/private destinations refused. Backup includes scanned assets/issues and parsed/exact raw readable manifests; no ordinary asset contents copied. Create-only publication prevents overwriting concurrent destination, cleanup/failure tested. Import deferred.
- UI native-action errors, validation/details, export success/cancel state and missing-entry recovery. Context menu rendered in document-body portal and closes on explicit user wheel/outside/Escape, not layout scroll. Existing dense layout, bulk/saved-search/tag behavior preserved.

### Verification

- **146 frontend tests across 10 files passed**; TypeScript and Vite build passed.
- **64 Rust tests passed**; format check and all-target Clippy with warnings denied passed. Tests use dispatcher/picker/writer abstractions and temporary libraries, never open user assets.
- Native optimized executable `pnpm tauri build --no-bundle` passed on Apple Silicon, release built in 1m 40s. `pnpm tauri build --bundles app` also passed, producing unsigned `src-tauri/target/release/bundle/macos/Tag-Based Asset Manager.app` (5.78 MiB). Signing/notarization/DMG/Windows/Intel unverified.
- Browser route-mocked hook smoke: double-click/context action IDs, validation report/export notice, missing-action disabled state, reconnect review/cancel zero writes then one explicit confirm; metadata visible afterward. Screenshots inspected. Mock only test driver, not production fallback.
- Real-browser smoke found context menu closing from table layout scroll despite unit tests. Portal, `preventScroll` focus and explicit wheel-close fixed it; regression test + smoke passed.
- Native dev compiled/launched under isolated verification identifier, then emitted IPC custom-protocol fallback and stale callback warnings before exit. Actual picker/open/reveal/clipboard/reconnect/export UI interaction **not verified**. Compile/tests do not establish cross-platform acceptance.
- Original fixture bytes preserved; native mutation tests copy disposable libraries. No user metadata edited/uploaded.

### Release limits

First usable MVP code is implemented, but release acceptance still needs Windows 11, Apple Silicon/Intel macOS, locally available OneDrive library and cross-OS synchronization/manual native integration checks. Path-based TOCTOU and external final-check/replace races remain; no automatic matching/hash/conflict merge. New external duplicate UUIDs need Rescan. Export requires hardlink-capable destination filesystem and new filename. Existing asset rename/move/delete, import, notes editing and continuous watcher remain deferred. App-data UI preferences still session-only except library registration/saved searches.

Agent-created workspaces retained per repository rule requiring committed/pushed changes before cleanup; no commits/pushes authorized. Final reviewed files integrated, incomplete prior workspaces not merged.

## Current-folder browsing (2026-10-06)

Branch `feat/current-folder-browsing`; no commits/pushes. The recursive scan remains the approved library index, while the table now projects only direct children of the selected folder. Folder double-click enters in-app; breadcrumbs and Up navigate; filters, counts, tags and scan issues scope to current folder. Root `.` remains addressable for metadata but is excluded from catalog rows and counts. Library display name remains derived from root folder rather than development label; existing virtualized viewport remains bounded.

Verification: full frontend suite **158 tests passed across 11 files**; TypeScript/Vite build passed. Browser route-mocked smoke passed three levels of direct-child browsing, root filtering, folder entry, nested navigation, breadcrumb and Up, with no JS errors. The smoke used an isolated browser hook mock and did not read filesystem. Screenshot `/private/tmp/folder-browse-root.png` visually inspected. Rust/native source unchanged; native folder navigation acceptance not separately run. No user files touched, commits or pushes.

A previous test run showed two failures because filename selectors matched both Name and Path columns; selectors now scope to `.name-cell` and all tests pass. First build flagged unused projection temporaries; removed. Edge review found that successful rescan to empty index retained stale current folder; guard removed and regression added. First smoke targeted a folder as button; corrected it to click the table row and reran successfully. Final full frontend suite **159 tests passed across 11 files**, and frontend build passed.

## Catalog controls, Trash and previews (2026-10-06)

Branch `feat/table-folder-up-button`. Up moved to catalog toolbar; sidebar breadcrumbs remain. Folders lead files for every sort column and direction. Stop cancels recursive scan cooperatively during traversal/metadata merge, discards partial/stale frontend responses and unlocks library selection. Scanning remains recursive; lazy current-level scans were explained but not implemented. OS reads already running cannot be interrupted.

Delete UI supports single and multi-selection, with review and explicit confirmation. Native operation uses system Trash / Recycle Bin, never permanent-delete fallback. All targets authorized from successful scan IDs; root/missing/unsafe/overlapping targets rejected; fresh kind/size/mtime checked. Completed targets and descendants removed from authorization snapshot and UI while untouched rows remain usable. Remaining sidecars are preserved for recovery; contained sidecars travel with a trashed folder. Partial failures return completed IDs and error. Actual system Trash/platform permissions remain manual acceptance; automated native tests inject a dispatcher and never trash user data.

Details previews bounded UTF-8 text (64 KiB) and PNG/JPEG/GIF/WebP images (8 MiB) via native approved IDs; unsupported formats explicit, HTML/SVG not executed. Selection/library changes reject late preview display. No broad frontend filesystem permission.

Verification so far: **182 frontend tests across 13 files passed**, frontend build passed, **78 Rust tests passed with one ignored scale benchmark**, formatting and all-target Clippy passed. Isolated real-browser smoke verifies toolbar Up, folders-first, Details text preview, Trash cancel/one-confirm and Stop unlocking picker; screenshots inspected. Final native release rebuild `pnpm tauri build --no-bundle` passed in 3m 12s on Apple Silicon. Broader native/Windows/Intel/OneDrive acceptance remains unverified. Intermediate parallel test timeouts resolved with two test workers; no production timeout changes. Independent review found per-target regular-file substitution gap; per-target kind/size/mtime recheck and deterministic replacement regression now pass. Last validation/OS-call race remains a known path-based limitation. Custom prefixes such as `oole:identity` now display fully under Other; recognized groups still shorten their own prefix. Final frontend count is **183 tests across 13 files**; final Rust count is **79 passed, one ignored**.

Initial Up/Stop commit `d1281ea` is local only; expanded work uncommitted. No user library reads/trash/metadata changes in verification. Theme settings requested for later after core features stabilize; gradient palette reference/backlog recorded in `notes.md`, not implemented here.

## Prefix-derived tag groups (2026-10-07)

Removed predefined Category/Style/Theme/Status/Other groups and their fixed colors. Sidebar groups derive from lowercase text before the first colon, sorted alphabetically; plain tags use their whole name. All prefixes shorten consistently in sidebar while exact full tags remain filter inputs and row/inspector labels. Groups remain scoped to current-folder tags and update when tags change. Generic chip/swatch styling works without CSS classes derived from arbitrary prefixes. Stored tags, metadata and native behavior unchanged.

Baseline 183 frontend tests passed. Thirteen prefix-grouping regressions failed before implementation; full frontend suite then passed **189 tests across 13 files**, including exact-filter, nested-colon, Unicode, folder-scope and live-tag-change coverage. TypeScript/Vite production build passed; Vite emitted plugin timing notice, not a compilation failure. Native/backend tests and browser smoke not rerun for this frontend-only change. No commits/pushes or user library changes.

## Isolated native acceptance (2026-10-07)

Actual Apple Silicon macOS debug Tauri WKWebView launched with unique identifier and synthetic library, using a scratch Vite observer on port 1421. No React/native mocks and no application source/config edits. Seeded app-data bypassed picker UI only; actual Rust scan authorization, IPC and filesystem commands executed. Noncanonical `/var` test path was correctly rejected; canonical `/private/var` registration fixed test setup without weakening authorization.

Verified alphabetical custom/plain/Unicode groups, exact `oole:identity` excluding `oole:identity:brand`, nested-folder `author` group and toolbar Up. Native text preview displayed script-like content literally without execution; 70,000-byte file truncated to 65,536 bytes with notice; invalid UTF-8 rejected and HTML unsupported. PNG decoded in WKWebView. These are debug-mode results, not production CSP/release acceptance.

Single-file Delete Cancel preserved bytes. Review/final confirmation invoked actual system Trash; unique synthetic file found in macOS Trash with matching SHA-256, remaining sidecar unchanged. Exact-path rename restored only that owned file, and Rescan recovered tags and original UUID. Finder Put Back UI, folder/bulk/partial Trash native platform behavior remain untested. Forty thousand synthetic empty files exercised Stop at 256 visited: partial rows discarded, Choose/picker unlocked, no late rows after 1.5-second observation, subsequent Rescan recovered all 11 root rows. Validation passed for 13 assets.

Rust suite **79 passed, one ignored**; isolated native build passed. Default debug build restored afterward and passed in 10.64s. Repository fixture seven-file hashes and all 13 synthetic asset/sidecar hashes matched after restore. Zero observed runtime warning/error/CSP events. App-only screenshot inspected. Owned app/server stopped, synthetic workload/library and separate settings removed; only primary worktree remains. Scratch evidence retained at `/var/folders/d3/47mnxs2x33q95gbms0193hxr0000gn/T/tag-native-acceptance-hk8mhzs3/`, including `acceptance-results.json`, `events.jsonl` and `tag-native-acceptance-window.png`. Accidental full-desktop screenshot removed; only app-window screenshot retained.

Native picker/open/reveal/clipboard/reconnect/export UI, production release WKWebView/CSP, Windows/Intel and OneDrive remain manual acceptance. No commits/pushes or user library/settings changes.

## Release preview policy and bounded acceptance (2026-10-07)

Optimized custom-protocol executable with copied bundled frontend and isolated app-data reproduced raster preview failure: production image CSP omitted `data:` while native preview returned raster data URLs. Original image policy produced explicit decode error with intact catalog in three isolated native runs. Valid native PNG payload decoded after permitting `data:` in `img-src` only. Added config regression test; scripts/documents remain restricted by self-only default, without data or unsafe-inline script sources. No native asset authorization or preview bounds changed.

A separate full-sequence observer timeout/blank occluded window remained with corrected image policy. Instrumented runs and unified WebKit logs show background suspension; scratch-only `backgroundThrottling: disabled` plus foreground activation completed all checks 3/3 with zero observed warning/error/CSP events. Production window policy was not changed; default-background/recovery behavior remains unverified, and this control is not a shipping fix for blank windows.

Control matrix verified prefix grouping/exact filter/folder navigation, native literal text, 65,536-byte truncation, invalid UTF-8 rejection, unsupported HTML, decoded PNG, clean validation of 10 assets and Rescan recovery to eight root rows. App-window-only screenshot inspected. **190 frontend tests across 13 files**, frontend build, **79 Rust tests/one ignored**, fmt and warnings-denied all-target Clippy passed. Instrumented optimized control build passed in 3m 06s. Final default `pnpm tauri build --no-bundle` passed in 3m 47s; diagnostic identifier/assets/window overrides removed from rebuilt executable. Final frontend rerun passed190/13 in28.14s. Fixture7/synthetic10 hashes preserved; owned library/settings and runtime removed. Only primary worktree remains.

Evidence: `/private/var/folders/d3/47mnxs2x33q95gbms0193hxr0000gn/T/tag-release-acceptance-_tv_sbmp/`, including original/compatible-policy native results, `matrix-results-disabled-throttling.json` and `release-awake-window.png`. Scratch receiver method collision and early stale controls caused setup timeouts; corrected before controlled comparisons. No user library/settings access, commits or pushes. Native picker/action/reconnect/export UI, default-background behavior, signed/distribution, Windows/Intel/OneDrive acceptance remain pending.

## Default-policy occlusion recovery (2026-10-07)

Archived optimized custom-protocol executable with corrected image CSP and no background-throttling override was exercised using a temporary `.app` wrapper, separate app-data and recreated synthetic library. Only loopback telemetry differs from production connect-src; frontend remains bundled. Three fresh sessions rendered native PNG/literal text, then a separate owned opaque full-screen window covered the app for 15 seconds. Removing overlay and reactivating app recovered eight-row snapshots in 0.050/0.129/0.111 seconds. Each session then passed exact-prefix filtering, nested navigation, 65,536-byte text truncation, unsupported HTML, decoded PNG, metadata validation and Rescan recovery. Final app active=true; zero recorded runtime warnings/errors/CSP violations; all three app-only screenshots inspected.

OS `NSRunningApplication.hide()` returned false even with temporary wrapper, so attempted Hide runs are explicitly excluded from hide/recovery evidence. Startup activation before process registration also failed before interaction; bounded startup retry corrected driver. Passing tests establish bounded occlusion/foreground recovery, not true Hide/minimize, sleep/wake, long background intervals, or a root-cause proof for earlier blank screenshots. No production code/config or window-policy changes warranted by this run.

Frontend rerun **190 tests across13 files** passed in7.74s; whitespace diff check passed. Synthetic10/fixture7 file hashes unchanged. Owned app/overlay/receiver stopped; recreated library/separate settings/temporary wrapper removed; default release executable untouched. Evidence `background-recovery-occlusion-results.json`, excluded hide/control results and `recovery-{1,2,3}.png` retained in earlier release acceptance directory. No user library/settings changes, commits or pushes. Remaining manual acceptance: true Hide/minimize/sleep/wake, native picker/actions/reconnect/export UI and cross-platform/distribution.

## Native reconnect UI acceptance (2026-10-07)

Actual debug Tauri WKWebView/native IPC tested synthetic missing metadata and Unicode replacement file with separate app-data. Missing-row Open/Reveal/copy actions disabled; reconnect choices excluded already-tagged file and wrong-folder file. Cancel and Review left manifest byte-identical. Explicit Confirm transferred full entry (UUID/tags/notes/unknown custom fields) to selected same-folder untagged `Replacement 世界.txt`, removed old missing key, preserved unrelated entry/manifest unknown field and all asset bytes. Native restart restored transferred tags/UUID/notes. App-only screenshot inspected.

Reveal inspector button completed real native action without error and Finder running; exact Finder selection was not visually verified. Accessibility check returned false, so native picker/save-panel interaction was not attempted or bypassed. Clipboard tests skipped to avoid replacing user clipboard; default-app Open skipped to avoid uncontrolled external application/data state. These remain explicit manual gates, not passed checks.

**190 frontend tests/13 files passed in6.65s**; **79 Rust tests passed, one ignored**. Default debug executable restored with2.95s build. Zero runtime warning/error/CSP events. Repository fixture hashes and synthetic asset bytes preserved; sole intentional metadata change independently verified. Owned app/server stopped; synthetic library/separate settings removed. No application source/config changes, commits or pushes. Evidence `/private/var/folders/d3/47mnxs2x33q95gbms0193hxr0000gn/T/tag-actions-acceptance-gjhxc3wb/`, including `actions-results.json`, synthetic before/after metadata, events and app-only screenshot.

Remaining UI acceptance requires human host interaction: native Choose/cancel and registration persistence, Open/reveal selection/full/relative clipboard, JSON export/cancel/new-file safeguards. True Hide/minimize/sleep/wake, folder/bulk/partial Trash and Windows/Intel/OneDrive/signed-distribution remain pending.

## User-reported manual macOS checks (2026-10-07)

User reports all checks in the supplied manual sequence passed except existing-destination export, which was not exercised because timestamped default filenames produced separate files. This covers picker Cancel/select, Open, exact Reveal, full/relative path copy, export Cancel/new JSON, restart persistence and Hide/minimize recovery as user-reported results, not independently automated evidence. Screenshot shows successful export to disposable `/private/tmp/tag-manual-acceptance.kld93N/` with 11 metadata items included. Follow-up screenshot and user report confirm native save-panel Replace was accepted, then app refused existing path with `Backup destination already exists; choose a new filename`. App-level collision refusal verified manually; original-byte preservation still awaits before/after SHA-256 confirmation. Native panel Replace consent does not override intentional create-only export policy. No export defect established. Sleep/wake, folder/bulk/partial Trash, Windows/Intel/OneDrive and signed/distribution checks remain pending.

## Theme settings (2026-10-07)

Implemented on `feat/app-theme-settings`: app-local `theme` setting with strict values `workshop|coral|lavender|ocean|mint|sunset|stone|midnight`; missing setting defaults to Workshop without migration rewrite. New `set_app_theme` command uses atomic shared settings mutation and restores prior state if persistence fails. All `LibraryState` responses include selected theme. Roots, saved searches, unknown settings, scan summaries and scan authorization are preserved. Top-bar selector is available without a library and with sidebar collapsed; browser-only selector is disabled. Theme updates serialize with other native mutations, apply only committed theme, do not rescan or clear folder/query/selection, and remain app-data only. Eight semantic token palettes include readable dark Midnight; tag/row content stays neutral.

Verification: **209 frontend tests across 15 files passed**, TypeScript/Vite production build passed; **88 Rust tests passed, 1 ignored**, format check, strict all-target Clippy and `git diff --check` passed. Contrast regressions cover text/surface/status/focus pairs. Isolated native WKWebView built/launched using unique app identifier, synthetic library with two inert text files, one saved search and unknown settings sentinel; real native scan showed three metadata entries. Workshop screenshot was captured with existing Screen Recording permission and visually inspected. Native observer did not become ready; controller could not receive commands (HTTP 403) despite scratch-only origin/CSP experiments. No palette selections, theme IPC, changed-settings comparison or restart persistence were exercised. Thus Rust/native command path is unit-tested, but native theme-selection UI acceptance remains unverified. Synthetic app-data and scratch evidence preserved at `/private/tmp/theme-native-acceptance.Q8MgJi/`; no real library/settings touched, no product config/CSP/throttling changes, no commits or pushes. Native UI acceptance harness issue remains release/manual gate.

## Theme native retry and sidebar separators (2026-10-08)

Removed repeating 40px sidebar background stripes that looked like misaligned menu separators; actual header/footer borders remain. Selected row marker uses theme accent. Regression added against repeating sidebar stripes; full frontend suite **210 tests / 15 files** and TypeScript/Vite build passed. Rust rerun **88 passed, 1 ignored**, fmt and strict all-target Clippy passed. Independent review found no confirmed defects after withdrawing an operation-lock claim contradicted by source.

Previous debug-build acceptance executable bundled assets instead of loading Vite observer, explaining absent telemetry. Actual development executable emitted native observer readiness but instrumented page remained blank. A separate copied production bundle with same-origin external observer and loopback-only telemetry connection succeeded: actual WKWebView UI changed through all eight presets, native Rust IPC persisted each value, query and selected row remained intact, and all non-theme settings (including scan timestamp/count), registered root, saved search and unknown sentinel were byte-semantically unchanged. Two synthetic asset hashes matched before/after. Midnight selected-row screenshot visually inspected; sidebar no longer has repeating false separator lines. Evidence `/private/tmp/theme-native-acceptance.Q8MgJi/bundled-retry/matrix-results.json` and `midnight-selected.png`.

Restart preserved `midnight` in isolated app-data, registration, saved search and unknown fields. However restarted instrumented window was blank and observer timed out. Clean copied bundle without observer and with original production CSP also produced blank window; screenshot inspected. Therefore settings persistence is verified, but successful native restart rendering remains unverified and blocks full acceptance. No root-cause attribution to theme or host lifecycle established. Evidence `restart-settings.json`, `midnight-restart.png`, `midnight-clean.png`. Only synthetic test library/app-data used; no user library/settings or production CSP/window-policy changes. Owned app/receiver stopped; default debug executable restoration tracked in task plan. No commit or push.

## Published unsigned prerelease and remaining native checks (2026-10-08)

User explicitly selected publication of unsigned prerelease, not stable release. Existing GitHub release406923852 was published at **2026-10-08T15:27:50Z** as [v0.1.0 — unsigned preview builds](https://github.com/minhtrancmvn/tag-based-asset-manager/releases/tag/v0.1.0), retaining prerelease status and requesting `make_latest: false`. Newly created lightweight tag resolves to exact build source `09fc921e4e11a7ab5a8a586e45720f856e1a1f1c`; no tag moved. Independent API reads verified four asset IDs/names/sizes/digests unchanged, matching preserved local packages/checksum manifest. Notes changed draft/publication wording only; unsigned/runtime limitations retained. No packages rebuilt or production app launched for publication. [Release ledger](../REALEASE.md) records exact artifacts; stable/signed readiness remains NO-GO.

Follow-up native checks used clean source `f1ae63084a08277e3bdfc8f3b7405c9e6c31c2af` (application source identical to published source) and pre-theme source `0cd2e38cfa933ef9c3b5ef98b4821b3ec30a0acb`, rebuilt with fresh identifier `com.tagbasedassetmanager.remaininggates.waizam2a`. Both version0.1.0; isolated rebuilds are not the published production-identifier packages. User registered only new synthetic library through native picker. Asset47bytes and valid sidecar315bytes retained original SHA-256 throughout.

**Native export collision:** User selected exact synthetic existing `collision.json` through actual export save picker. Screenshot and independent accessibility snapshot confirm native error `Backup destination already exists; choose a new filename` and exact path. Before/after destination remains55bytes, SHA-256 `db3dae3077ae52267a87e2871fe3933a7afdd5928660c212225866d54b8bcf0a`; ordinary asset and sidecar hashes unchanged. This closes bounded current macOS native collision-preservation case, not earlier manual destination bytes or Windows picker acceptance.

**Source/settings rollback:** Selected Coral through UI and verified committed settings. Stopped current app, launched pre-theme build with same isolated settings, verified loaded synthetic catalog and absence of theme control. Old Rescan advanced `lastScanAt` from `2026-10-08T15:46:47.148Z` to `2026-10-08T15:51:32.592Z`, retaining root/library ID and opaque `theme: coral`. Stopped old app; current restore rendered catalog and Coral. Separately stopped current app, restored exact settings backup bytes (SHA-256 `49d61240c3a5059ab40d26b1f3a04f3b0a224fae8ea631d21ad64dd9193eb7c6`), then verified current native restart recovered library and Coral. Source/settings reversal and settings-backup recovery passed; signed/versioned/timed installer downgrade and nonempty saved-search mutation remain untested. Search-name automation failed despite AX value-set success and guarded HID attempts; retries stopped, dialog closed, no searches created. Code rollback does not reverse metadata edits or Trash; import still absent.

**Reliability:** Three populated Coral sessions passed startup, minimize/restore and Hide/unhide; hidden intervals5/5/120seconds. Each final Rescan independently advanced settings timestamp; nine app-only screenshots visually inspected. Original production CSP/background policy unchanged; no instrumentation injected into frontend and no blank reproduced. Historical blank-window cause remains unresolved, not fixed. Scoped app-process unified logs retained; healthy-run diagnostics cannot establish a past failure's cause. No new OS sleep, long-duration soak, PNG-preview failure reproduction or Windows/Intel runtime acceptance claimed.

**Cleanup:** All owned rehearsal processes stopped. After hash/ownership checks, removed175task-owned files/22,653,962bytes: old-source copy, temporary current/old app bundles, synthetic library/destination, isolated settings and incidental picker screenshot. Logs, JSON results, nine clean native screenshots, scripts and synthetic settings snapshots retained at `remaining-gates-20261008-wAizAM2A/` under local release-evidence root; publication records under `release-build-6jm1apzo/`. Requested release artifacts, recoverable worktree backups and prior user-expanded app/settings preserved; real libraries untouched. Optional contact-sheet failed because PIL unavailable; no dependency installed, originals inspected directly. Repository unchanged/clean and only primary worktree remained after tests. This later documentation update does not rerun tests or alter application behavior.

## Synthetic OneDrive conflict-copy acceptance (2026-10-08)

Checklist merged/pushed to main8cd35bf; [Windows CI run37767252623](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/37767252623) passed. New fixture created exclusively in empty approved `test-tag-sync`: inert Conflict sample.txt, canonical `.asset-tags.json` tagged acceptance:canonical, and divergent `.asset-tags-conflict-test.json` tagged acceptance:conflict-copy. Screenshot shows one ordinary file row/canonical tag, conflict JSON excluded from catalog, one scan issue and canonical preview/notes. User explicitly confirms expanded scan issue and Validate metadata both report expected conflict warning. Independent SHA-256 checks prove all three bytes unchanged; app performed no conflict merge/delete.

Under standing user cleanup request, removed only three known synthetic files after baseline/type/content verification; approved cloud root left empty. Final result/preservation evidence retained at `/Users/coffeemug/Programming/tag-based-asset-manager-release-evidence/onedrive-conflict-20261008-xfe1jns8/final-result.json`. Later documentation verification found approved root no longer present; cause not established, parent exists, no directory recreated or other cloud contents inspected. This verifies detection/preservation of a synthetic noncanonical sidecar on local OneDrive path, not actual OneDrive conflict generation, second-device/cross-OS sync, placeholder behavior or cloud deletion delivery. No source changes or release publication; real libraries/settings untouched. Remaining platform/signing/reliability gates retained in [release readiness](release-readiness.md).

## Consolidated release acceptance snapshot (2026-10-08)

[Release readiness](release-readiness.md) now consolidates exact verified/deferred gates against main95a287a. [Windows main run37763555390](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/37763555390) passed tests/build/fmt/strict Clippy/unsigned NSIS. Branch-run installer hash recorded below is not assumed to be main-run artifact hash. Intel x86_64 cross-build passed but hardware runtime remains unverified. Populated Coral native startup5/5 and120-second app-hidden recovery passed with screenshots and six unchanged hashes; separate explicit Rescan timestamp transition proved scan commit. Original repeated-ready predicate did not prove every scan commit. Manual label/dialog and sleep/wake passes are user-reported; OS sleep chronology/preview retention not independently established. Evidence lives outside repository in release-evidence recovery/intel/windows directories.

User-approved OneDrive `/Users/coffeemug/Library/CloudStorage/OneDrive-Personal/test-tag-sync` was initially empty. Created three inert Unicode/nested assets and two sidecars exclusively. User reports native scan, single-tag edit, nested navigation, sync-status and restart passed. Independent hashes show all ordinary assets unchanged, nested sidecar byte-identical, root sidecar only adds status:checked on Sync sample.txt plus timestamp; UUIDs/notes/unknown fields preserved. Evidence `onedrive-20261008-_swdwhww/manual-result-verification.json`; cloud sync is user-reported, second-device/cross-OS/placeholder/conflict tests remain open. Synthetic synced files subsequently removed under explicit test-data cleanup request; approved cloud root left empty, unrelated cloud files untouched. Local deletion verified; cloud deletion delivery not independently verified.

pnpm audit reported0 advisories; installed cargo-audit0.22.2 reported0 vulnerability entries and2 informational GTK warnings (unmaintained proc-macro-error, unsound glib), absent resolved macOS arm64/Intel graphs; not full security sign-off. Isolated no-sign bundle fails strict signing/Gatekeeper checks as expected distribution blocker. Windows manual acceptance deferred by user; signing/notarization deferred until Developer account available. Historical blank startup cause, forced native partial failure and platform/sync edge cases remain open. Public distribution remains NO-GO; no release authorized. This documentation consolidation changes no source behavior and does not publish test installers.

User-requested post-acceptance cleanup: removed94 task-owned files/30,838,118bytes (inactive app copies, Intel test app, downloaded unsigned Windows installer/validator, synthetic local library, five OneDrive test files/nested directory, redundant harness/empty logs/summary copies). Retained final evidence files were hash-verified; all11 recoverable worktree backup files unchanged. Active rebuilt app and user-expanded app-data preserved after finding a non-test registration; real library files not accessed. Approved OneDrive root remains empty; cloud deletion delivery unverified. Cleanup manifest/results retained in onedrive evidence directory. No source behavior changes, commits/push or release publication in this consolidation.

## Windows CI and traversal fixture correction (2026-10-08)

Added `.github/workflows/windows-checks.yml` on `ci/windows-release-checks`: GitHub-hosted Windows runner, Node24/pnpm12.4.2, stable Rust, locked dependency installs/tests, frontend JUnit/build, Rust fmt/tests/strict Clippy and unsigned NSIS installer. Actions pinned to reviewed commit SHAs; read-only contents permission, checkout credentials not persisted, concurrency cancellation,45-minute timeout and14-day log/installer artifacts. No release publishing or signing credentials. Local actionlint and frontend211/Rust88+1ignored/build/fmt/Clippy passed before approved workflow commit561d303/push.

First Windows run37753762418 failed `export_cancel_writes_nothing_and_existing_destinations_are_never_overwritten`; diagnostic commit0159c24/run37757152265 then failed explicit ParentDir fixture precondition. Canonical Windows verbatim root joined with ../escape.json had normalized into legitimate sibling JSON destination before export validator invocation. This was test construction error, not production safety bypass. Approved test-only commitd89f951 builds raw path with OsString/native separator and retains ParentDir/rejection/existing-byte assertions; production export logic unchanged. Windows RED diagnostic and subsequent full GREEN verified; no test disabled or security check relaxed.

[Successful Windows run37758578777](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/37758578777) at d89f951: **211 frontend tests**, **76 Rust tests passed / 1 pre-existing ignored benchmark**, type/build/fmt/strict Clippy and unsigned NSIS build passed. Logs/JUnit and installer artifacts downloaded to separate untrusted directory, never executed. Installer `Tag-Based Asset Manager_0.1.0_x64-setup.exe`,2708064bytes; PE header valid; SHA-256 matches runner `6af1774686219524f0a19214de072a0775153b43f29ed0eab3358ee0e4d5d77c`. Evidence `/Users/coffeemug/Programming/tag-based-asset-manager-release-evidence/windows-readiness-20261008-vq3zrj1z/windows-final-verification.json` and downloaded logs. Windows-specific tests differ from macOS because Unix-only cases are naturally gated; neither CI nor artifact checks establish native installer/picker/WebView2/Recycle Bin UI acceptance. User defers Windows manual testing; notarization deferred until Developer account available. Intel cross-build passed separately but hardware runtime unverified. OneDrive/cross-OS sync and forced native partial-failure remain open. Historical intermittent blank startup cause not claimed fixed. No main merge or release publication at this recording.

## Manual Trash report and inspector label clarification (2026-10-08)

User reports remaining supplied manual checks passed except ambiguity between toolbar Delete selected and inspector Delete. Screenshots show two selected rows, bulk toolbar, and inspector action opening a one-item dialog for the displayed file. This is existing intentional scope, not lost selection. Approved clarification changes inspector label to **Delete this item** and tooltip to **Move this item to Trash / Recycle Bin**; `requestDelete(selected, false)`, bulk/context targeting, native API and two-step confirmation unchanged.

Regression written/executed RED for missing explicit label, then GREEN; multi-selection test requires dialog and final dispatch contain only displayed Second.stl and verifies no dispatch before final confirmation. Full frontend **211 tests / 15 files passed in6.30s**, TypeScript/Vite build passed1.29s, whitespace check passed; independent source/test review found no defects. GitNexus upstream App impact LOW with zero indexed callers/processes; index limitations noted. Rust unchanged; prior88/1ignored remains last Rust verification, not newly rerun. No refactor needed for this bounded wording change. Current open native acceptance app is prior build; updated label has component/build validation, not fresh native visual acceptance.

Manual results remain user-reported, not blanket release/platform sign-off. Independent post-report SHA-256 checks confirm root `.asset-tags.json`, keep file and both bulk files at original library paths match baseline. Folder remains absent from library; exact known `~/.Trash/folder-r58bwlu7l` contains nested.txt and contained sidecar, both byte-identical to baseline. No other Trash contents read or modified; no restoration performed by agent. Folder Put Back and fresh Rescan/UUID/tag recovery still need verification. Native forced partial failure not exercised; existing injected tests remain separate. Evidence: `manual-trash-after-user-report.json`, `manual-folder-trash-verification.json`, `inspector-label-red-corrected.log`, `inspector-label-green.log`, `inspector-full-tests.log`, `inspector-build.log` in durable release evidence directory. No commit, push or release publication.

Follow-up: user restored folder through system file manager and reports successful Rescan. Independent SHA-256 confirms restored nested.txt and folder sidecar match baseline, preserving folder/nested UUIDs/tags; root sidecar and keep file also unchanged. Both bulk files are now absent at original paths after user deletion. Screenshot shows four catalog rows and two scan issues, consistent with preserved missing metadata rows for deleted bulk files, not four existing filesystem assets. Exact issue text not visible because issue section is collapsed; expand it to confirm missing references rather than treating screenshot count alone as a new defect. Bulk-file restore/Rescan remains next recovery check. Evidence `manual-trash-restored-folder-check.json`.

Bulk recovery continuation: on explicit proceed, verified only the two exact disposable bulk-file paths in system Trash against original SHA-256, then restored them to absent original destinations with create-only hardlinks and removed only the verified Trash sources. No overwrite or unrelated Trash access. All six baseline files now exist in disposable library and match original bytes, including both sidecars/UUIDs/tags. This verifies byte recovery, not Finder Put Back UI. Existing owned app PID22530 exposes only AXApplication and no Rescan control even after activation; native Rescan/zero-issue UI remains manual/unverified. No process force-quit/restart or permission request. Evidence `bulk-recovery-precheck.json`, `bulk-restoration-results.json`, `bulk-restored-native-state.json`.

Final recovery screenshot/user confirmation: native Rescan shows all four root rows, restored folder with acceptance:folder, both bulk files and untouched sibling with acceptance:trash, Needs attention0 and no scan-issue panel. Together with six matching baseline hashes, normal folder/bulk Trash and byte/metadata recovery acceptance is verified through combined manual screenshot and independent filesystem evidence. Bulk restoration used create-only filesystem recovery, not Finder Put Back; forced native partial failure remains untested. No further source changes, commits or pushes.

Commit-preparation verification: fresh frontend211/15 passed5.75s, Rust88/1ignored passed0.62s, TypeScript/Vite build, fmt, strict Clippy and diff check passed. Rebuilt isolated optimized `.app` with label change. First acceptance script stopped prelaunch because Finder added `.DS_Store`; preserved/ignored only that metadata file while still requiring all six baseline files unchanged. Two bounded owned-PID row-click attempts loaded four tagged root rows/Needs attention0 but timed out before inspector label/dialog; no final delete confirmation, all baseline hashes unchanged. Therefore rebuilt native startup is verified, label/dialog native visual acceptance remains manual; component regression is passing. Owned retry apps stopped, original user test app not force-quit. Evidence `precommit-frontend.log`, `precommit-rust.log`, `precommit-build.log`, `precommit-clippy.log`, `label-native-build.log`, `label-native-results.json`. GitNexus detects five expected changed files with low risk/zero affected processes but stale indexed symbols; actual diff reviewed. No files staged, no commit or push.

## Release-readiness continuation (2026-10-08)

Verdict: **NO-GO for distribution**. Continued all three requested areas without source/config changes, real library/settings access, new permissions, commits or pushes. Earlier temporary release evidence disappeared between continuations; do not treat it as currently inspectable. Fresh evidence is retained outside temporary storage at `/Users/coffeemug/Programming/tag-based-asset-manager-release-evidence/release-20261008-58bwlu7l/`.

**Startup/recovery:** Built clean optimized arm64 app with original production CSP/window policy and separate identifier `com.tagbasedassetmanager.releasecheck.r58bwlu7l`. Three fresh launches reached complete no-library first-run UI; actual Hide/unhide and AX-confirmed minimize/restore completed in all three, with six app-only screenshots visually inspected. An additional disposable installation copied from DMG launched and recovered with complete first-run UI. These checks cover empty registration/Workshop only, not populated-library recovery, long background or sleep/wake. Historical Midnight blank restart remains unexplained, not fixed. Current clean stderr logs and accessibility snapshots are not browser console/error telemetry. Initial driver raced process registration; later screenshot helper crashed with `CGS_REQUIRE_INIT`; initializing `NSApplication.shared` fixed the helper, not product code. Evidence: `visual-results.json`, `first-run-{1,2,3}.png`, `restored-{1,2,3}.png`, `installed-results.json`, `installed-first-run-1.png`.

**Trash:** Native Choose button opened actual picker, but bounded owned-foreground Go to Folder attempt failed with `Native path field did not accept text`. Picker canceled and owned app stopped. No disposable library registered through picker; no folder/bulk Trash operation executed, no native authorization bypass. Four disposable file SHA-256 values unchanged. Existing Rust second-dispatcher-failure/preservation tests and frontend completed-target tests pass, but do not establish real OS partial-failure/restoration acceptance. TRASH-01 through TRASH-04 remain manual/native gates for folder/bulk/partial scenarios. Evidence: `native-results.json`, `asset-baseline.json`, full regression logs. Do not induce failures using valuable files or add a production fault-injection API.

**Platform/distribution:** Fresh unsigned/ad hoc `.app` and `.dmg` built locally with isolated identifier. `hdiutil verify` reports VALID; read-only mounted DMG app matches built app, disposable install copy matches DMG byte-for-byte, `/Applications` link present. DMG SHA-256 `e4a4b208a49fb03a087530b613dc593796031950cddf531a296a30be1d841e7e`. This is local packaging/copy/launch acceptance, not signed distribution or Gatekeeper/quarantine acceptance. Host macOS 27.0 arm64; only `aarch64-apple-darwin` Rust target installed; `security find-identity` reports zero valid identities. Signature ad hoc, TeamIdentifier absent, resources unsealed. Developer ID signing, notarization, stapling, Windows 11/NSIS, Intel runtime and OneDrive/cross-OS sync remain blocked/unverified. Real cloud files untouched. Evidence: `native-build.log`, `dmg-verify.log`, `signature.log`, `dmg-results.json`.

Fresh regression gates: **210 frontend tests / 15 files passed in 6.20s**, TypeScript/Vite build passed, **88 Rust tests passed / 1 pre-existing benchmark ignored in 0.71s**, fmt and strict all-target Clippy passed. Full named-test/build logs retained in evidence directory. Only primary worktree remains. Owned native apps stopped, owned DMG detached, diagnostic bundles/data preserved. Release sign-off not given; no release published.

## Bounded foreground restart investigation (2026-10-08)

Historical blank restart not reproduced in six fresh launches of the same archived bundles and unchanged Midnight setting: clean bundle **3/3** rendered full UI, both synthetic rows and saved search; instrumented bundle **3/3** returned real native DOM snapshots with Midnight selector, `data-theme="midnight"` and `--floor: #171d24`. App-only screenshots inspected. Clean stdout/stderr empty; instrumented telemetry captured zero window errors, unhandled rejections, console errors or CSP violations. Synthetic asset hashes unchanged; theme/registration/searches/unknown settings preserved, only normal startup scan `lastScanAt` changed.

This verifies bounded foreground restart acceptance, not a fix or explanation for earlier blank screenshots. Foreground activation/lifecycle timing remains an unconfirmed hypothesis. No deterministic RED reproduction, no production source/config/window-policy change justified. Historical blank remains unresolved intermittent release risk. Evidence in earlier bundled-retry folder: `restart-reproduction-results.json`, `restart-{1,2,3}.png`, `runtime-retry-results.json`, `runtime-3.png`, `restart-investigation.json`. Owned apps/receiver stopped; synthetic app-data and diagnostic evidence retained. No real user library/settings accessed, permission changes, builds, commits or pushes in this investigation.

## Gradient theme revamp acceptance and v0.2.0 authorization (2026-10-09)

The approved gradient-theme feature replaces the eight-name native selector with a toolbar popover containing twenty full themes: the existing eight preset IDs remain valid with redesigned palettes, twelve IDs are added, and treatments include fourteen light and six dark themes. Workshop remains the default. Swatch gradients identify themes; coordinated semantic tokens preserve readable catalog surfaces. Theme persistence uses the existing native settings operation and applies only committed state; theme selection must preserve the active library/catalog session and leave asset/sidecar bytes unchanged.

Automated feature-source verification passed: **248 frontend tests across 15 files**, Rust **88 passed / 1 ignored**, TypeScript/Vite production build, Rust format check and strict all-target Clippy. Isolated Apple Silicon macOS `feedback-matrix-results.json` records all twenty theme commits and catalog/settings/asset/sidecar preservation; `settings-after-theme-matrix.json` records final Aurora. Minimum-window geometry records 820×600. Validation report records Right Arrow focus-only, Return commit, and Escape trigger-focus restoration; the exact Tab destination was not captured. The archived task plan remains unchecked at setup despite later matrix outputs and validation report; rely on dated results/report for completed checks. Windows native UI acceptance remains unavailable. These are feature-source/native synthetic checks, not v0.2.0 package acceptance; fresh release build and CI evidence remain pending. Full results are archived at `theme-native-20261009-q4FEamMu/` in the local release-evidence archive.

User authorized PR-based preparation and publication of unsigned prerelease **v0.2.0**, not stable. No v0.2.0 PR, merge, package or release exists at this snapshot. Signing/notarization, Windows native acceptance, exact Tab focus destination, Intel runtime, cross-device OneDrive sync and other listed release gates remain open. See [release readiness](release-readiness.md) and [theme backlog/design decisions](product-backlog.md#theme-revamp--gradient-palettes-and-swatch-grid-picker). This documentation records acceptance and authorization only; it does not publish a package or authorize stable distribution.

## v0.2.0 unsigned prerelease publication and verification (2026-10-12)

PR #4 merged; release source is exact commit `f63186fd9db9502266c98320905dd71645c5bd20` (tree `f831a822fb3c0b866a00b01526950ef1e759fe80`). GitHub release [v0.2.0 — unsigned preview builds](https://github.com/minhtrancmvn/tag-based-asset-manager/releases/tag/v0.2.0), release ID `410138488`, published at **2026-10-12T03:52:17Z**. Tag points to exact source commit. Release state: prerelease=true, draft=false, latest=false; latest endpoint returned 404, confirming no stable/latest release designated. v0.1.0 tag, release and assets remained unchanged. Four public asset digests, downloaded byte counts and SHA-256 values match local manifest: Apple Silicon macOS DMG (3,360,926 bytes), app ZIP (3,255,381 bytes), Windows x64 NSIS installer (2,713,054 bytes), and `SHA256SUMS.txt` (328 bytes). Exact hashes and evidence references appear in [release readiness](release-readiness.md) and [release ledger](../REALEASE.md).

Exact-source checks: macOS frontend **248 tests / 15 files**, Rust **88 passed / 1 ignored**, TypeScript/Vite build, Rust fmt and strict Clippy passed. Windows [main CI run 38197210176](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/38197210176) passed on the exact commit: frontend 248, Rust **76 passed / 1 ignored**, build, fmt, strict Clippy and unsigned NSIS packaging. Local arm64 macOS bundle reports identifier `com.tagbasedassetmanager.desktop`, bundle version/short version 0.2.0, minimum OS 10.13; DMG and ZIP integrity checks passed. Windows installer PE header is valid and runner checksum matches; bootstrapper machine is x86, CI output records x64 payload target, which was not independently extracted. Production macOS package and Windows installer were not launched. These results verify packaging and CI, not native package runtime acceptance.

The feature-source isolated macOS theme matrix remains bounded evidence: twenty selections, Aurora restart, minimum 820×600 layout, Right Arrow focus-only, Return commit and Escape dismissal/focus restoration passed. Exact Tab focus destination and Windows native UI remain unverified. Intel hardware, cross-device/cross-OS OneDrive, signing/notarization, startup reliability, partial native Trash failure and stable sign-off remain open. v0.2.0 is unsigned prerelease only; stable release remains NO-GO. 3MF preview/Space shortcut remains proposed backlog, not implemented in v0.2.0. No new source behavior or runtime capability was added by this record.

## Tag and prefix-group rename (2026-11-04)

Implemented on branch `feat/tag-rename` from base `64b5c55`. Nothing is committed, pushed, merged or released, and no release or Store acceptance is claimed. Design and plan were approved by the user, then re-reviewed after one amendment: saved-search query rewriting moved to the TypeScript parser, so native code never parses queries.

### Built

- Native `preview_tag_rename` and `apply_tag_rename` in `src-tauri/src/tag_rename.rs`: fresh cancellable read-only whole-library preview, native-held preview and in-memory settings-retry state, all-target preflight, one atomic write per owning sidecar committed in order, exact committed/failed/unattempted partitions, and bound saved-search replacements persisted only after every eligible sidecar commits.
- Frontend: `src/tagRename.ts` (mapping normalization, query rewrite, blockers), hook operations in `src/useLibrary.ts`, `src/components/TagRenameDialog.tsx`, and sidebar tag and prefix-group menus in `src/App.tsx` reachable by right-click, the context-menu key and Shift+F10. Unresolved outcome notices block update installation.
- Shared fixtures `fixtures/tag-rename-mappings.json`, `fixtures/tag-rename-queries.json` and `fixtures/tag-rename-dto.json`.

### Verification

Last full run on the final source:

- `pnpm exec vitest run`: 897 tests passed in 23 files.
- `pnpm exec tsc --noEmit` and `pnpm build`: exit 0.
- `cargo test`: 284 passed, 1 ignored.
- `cargo fmt --check`: exit 0. `cargo clippy --all-targets -- -D warnings`: clean.
- `git diff --check`: exit 0.

An independent source review found no blocking product defect. It found a `#[cfg(unix)]` attribute placed on a helper instead of the symlink test it guarded, which would have broken the Windows test compile; merge disclosure for migrated searches missing from the dialog; a second rename request reachable by keyboard while the dialog was open; wording of native rejections that the dialog matches by regular expression with no guard; and a brittle command-count assertion. Each was fixed in source. All but the Windows compile fix are covered by passing tests, including a Rust test that reads the dialog source to pin the rejection wording; the Windows fix is unverified (see below).

### Unverified

- All interface evidence is jsdom. No application launch, WKWebView run, real-library run, Windows 11 run or Intel macOS run has happened. The 1 s duplicate-`contextmenu` guard is proven only against synthetic events. See the [rename acceptance cases](manual-test-plan.md#tag-and-prefix-group-rename-acceptance).
- The `#[cfg(unix)]` fix could not be verified on the development host: `cargo check --all-targets --target x86_64-pc-windows-msvc` fails in the `ring` build script (`assert.h` not found) before this crate compiles. A real Windows build, from the Windows checks workflow, is outstanding.

### Accepted limits

- The settings-retry proof is in memory only. It ends when the app closes, the library is removed or a later rename overwrites it; dismissing the notice does not clear it. No persisted retry exists, and no native command discards the proof.
- An unresolved partial or settings-failed notice blocks update installation. A partial rename whose rows keep failing blocks updates until the library is switched or the app restarted.
- No undo and no cross-directory or sidecar-plus-settings rollback. Skipped-row lists cannot be copied as text.

## macOS native acceptance of v0.5.1 and in-app confirmations (2026-11-06)

Apple Silicon, macOS 27. The user ran M2-01 to M2-11 by hand on the installed 0.5.1 release. Claude Code ran the rest of the macOS plan on an isolated build of the v0.5.1 source (`a309b00`). That build has its own bundle identifier and app-data folder, and was used only on disposable library copies. It drove the real WKWebView interface through the accessibility API and synthetic input, and checked each case against file hashes, sidecar and settings bytes, and screenshots. It is the release source, not the signed release binary, so in-app update, Gatekeeper and quarantine behaviour are not covered.

### Results

All 116 cases in the [manual test plan](manual-test-plan.md) have a recorded result:

| Result | Count | Cases |
|---|---|---|
| Passed | 92 | |
| Passed with a note | 14 | Notes below |
| Partial | 2 | RENAME-01, RENAME-03 |
| Failed on v0.5.1 | 2 | M2-06, M4-11 (fixed below) |
| Not run | 5 | M3-17, M4-14 (saves finish too fast to see the busy state; need a slow filesystem); PLATFORM-04 to 06 (need a disposable OneDrive folder) |
| Not applicable | 1 | M4-04: the folder-level catalog never shows a folder and its own child together |

All tag-rename cases ran natively for the first time. RENAME-12 and RENAME-13 injected the write failures into disposable copies only. RENAME-14 used an updater-enabled 0.5.0 build of the same source against the live 0.5.1 feed. It showed that an unresolved rename notice blocks installation, but Install was never clicked. RENAME-16 cancelled a running preview on a 96,000-file library.

### Failures: confirmations that never asked

- **M2-06:** **Remove library registration** removed the library at once, with no confirmation, and deleted that library's saved searches with it.
- **M4-11:** **Delete…** on a saved search deleted it at once.

In both cases no files or sidecars changed.

**Cause:** `tauri-plugin-dialog` 2.8.1 injects a script that replaces `window.confirm` with an async function. `if (!window.confirm(...))` then tests a Promise, which is always truthy, so the check never stops the action. The frontend has no dialog permission, so no prompt appears either. jsdom keeps the synchronous browser `confirm`, so the interface tests passed.

**Fix:**
- Remove library registration now opens an in-app dialog (`src/components/RemoveLibraryDialog.tsx`). It states that files and folders are not changed and how many of the library's saved searches will be deleted. Focus starts on Cancel; Escape and a click on the backdrop cancel.
- Saved-search **Delete…** now shows an in-app second step inside its dialog, with **Keep search** and **Delete search**. Escape at that step returns to the dialog and does not close it.
- The tests now stub `window.confirm` the way the plugin does. `src/nativeDialogs.test.ts` fails if app source calls `window.confirm`, `alert` or `prompt`. Against the old source the new tests fail, and the guard names both call sites.
- No dialog permission was added; frontend dialog grants stay out of scope.

**Re-test on an isolated build of the fix branch:**
- **M2-06 passed.** The library had 3 saved searches, and the dialog said so. Cancel and Escape each left settings byte-equal. Confirm removed only that library and its searches; other libraries and searches were unchanged, and the library's files had no changes.
- **M4-11 passed.** Delete… kept the search stored. Keep search and Escape each kept it and the dialog. Delete search removed only that search; the other searches were byte-equal.

The user's earlier manual pass of M2-06 on the installed release conflicts with this result. That release was built from the same source and lockfile, so it is expected to have the same defect.

### Partial cases

On macOS the PC keyboard's context-menu key reaches WebKit's own menu, which offers only "Reload", instead of the tag rename menu (RENAME-01 and RENAME-03). Right-click and Shift+F10 open the app menu and close it correctly. Apple keyboards have no such key. Windows WebView2 is unverified.

### Findings not fixed here

- The first Trash move asks macOS for permission to let the app control Finder, which is how the `trash` crate moves items.
- A Trash rejection for a file changed since the scan also says "Some items may already be in Trash / Recycle Bin", even when nothing moved. Fixed on 2026-12-25.
- Quoted path search is sensitive to Unicode normalization: `"café"` typed in composed form (NFC) misses a name that macOS stores decomposed (NFD). Exact names, clipboard copies and sidecar keys keep the decomposed form. Fixed on 2026-12-25.
- One invalid saved search in settings makes startup refuse the whole settings file, so every library disappears until the file is fixed. The original bytes are preserved. Fixed on 2026-12-25.
- In the Figures test folder, "Needs attention" showed 2 while listing one row.
- The first scan of a legacy settings file that has an active library writes `"theme": "workshop"` into the file.
- Tab from a theme swatch closes the picker and moves focus to the page itself, not to a control.
- The Export JSON save panel opens in the library folder.
- The release build shows WebKit's default text menu (Look Up, Translate and similar) on right-click outside app menus.
- Re-adding an existing tag does nothing and leaves the text in the field, with no message.
- Choosing a sidebar view resets the query, match mode, Kind filter and selection. This is by design.

### Still open

- Windows 11 native acceptance.
- Intel macOS.
- OneDrive (PLATFORM-04 to 06).
- A real in-app upgrade from 0.5.0.
- Gatekeeper and quarantine behaviour of the downloaded package.
- The context-menu key on Windows.
- M3-17 and M4-14 on a slow filesystem.

## Microsoft Store MSIX package (2026-11-07)

PR #16 adds a Microsoft Store edition. Builds compiled with `TAG_ASSET_MANAGER_STORE_BUILD=1` refuse the in-app update check and install before any network request; the Store installs their updates. The edition uses its own Tauri identifier (`com.tagbasedassetmanager.store`), so its settings stay separate from the GitHub copy. The manual workflow **Microsoft Store package** packs an unsigned MSIX for Partner Center and test-signed `.0`/`.1` copies for sideloading. Package identity comes from Partner Center: the `Publisher` derives the given package family name, and the account owner confirmed `DisplayName` and `PublisherDisplayName`. Details and the test are in [Microsoft Store edition](microsoft-store.md).

Verification:

- macOS: `cargo fmt --check`, strict Clippy, 285 Rust tests (1 ignored) on a clean checkout, 902 frontend tests, actionlint on all workflows.
- GitHub Actions on `windows-latest`: Windows checks and the Store package workflow green on commit `64204c7` (run 42238367518). The downloaded artifacts were checked: checksums, identity, versions `0.5.2.0`/`0.5.2.1`, upload package unsigned, test copies signed by a certificate whose subject matches the publisher.
- Windows 11 x64, the account owner's PC: STORE-01 to STORE-10 all passed, as reported by the account owner. This is the first native Windows run of the app. It covered a fresh start, the Store update message, folder picker and scan, tagging with restart, open/reveal/copy, JSON export, Recycle Bin delete, in-place upgrade from `.0` to `.1`, side-by-side with the GitHub copy, and uninstall keeping library files.

Not done: Partner Center upload and certification; the GitHub NSIS installer and the rest of the manual test plan on Windows; Windows 10.

2026-11-08: the first Partner Center upload of `0.6.0.0` (Store package run 42420532367 on `eb420bc`) failed package acceptance: "The PublisherDisplayName element in the app manifest of Tag-Based-Asset-Manager_0.6.0.0_x64.msix is Minh Tran, which doesn't match your publisher display name: kaishj91." The name `Minh Tran` is taken in Partner Center, so the manifest now uses `kaishj91`, the account's publisher display name. The rebuilt `0.6.0.0` package (Store package run 42422444473 on PR #17) passed Partner Center's upload validation, as reported by the account owner. Certification is pending.

2026-11-09: Submission 1 (`0.6.0.0`, Store package run 42422444473) passed Microsoft certification and is published on the Microsoft Store, as reported by the account owner. The Store copy updates only through new submissions; GitHub releases after `0.6.0` (currently `0.7.0`) do not reach Store users until a higher version is submitted.

## Usage analytics: shared contract and Worker (2026-11-11)

Branch `feature/usage-analytics` adds opt-in usage analytics, as specified in [the design](design/usage-analytics.md) and [the ADR](../adr/usage-analytics.md). Nothing is sent unless the user opts in. This first wave adds:
- the shared allowlist `usage-events.json`;
- one golden request body per event in `fixtures/usage-payload.json`;
- the Cloudflare Worker in `usage-proxy/`, which validates each event and forwards it to Google Analytics without the user's IP address or headers.

Before any code, a test property (563333501) showed that Google Analytics' standard reports work for Measurement Protocol events:
- event count, users, sessions and country;
- every custom dimension;
- device category and operating system.

An event sent from Vietnam with `user_location.country_id` set to `JP` showed Japan, with no city, so the country comes from the request body, not the sender's IP address. Retention is 14 months for event and user data, with reset on new activity off. Granular location and device data collection is off.

Wrangler: `4.154.0`, published 2026-10-27, which is at least 14 days before first use on 2026-11-11. It runs through `pnpm dlx --allow-build=esbuild --allow-build=workerd wrangler@4.154.0`, so the app's lockfile doesn't change. pnpm 12 blocks the install scripts of those two dependencies unless they're allowed by name. `deploy --dry-run` bundles the Worker (7.63 KiB) with the rate limit and both variables bound.

### Rust core (2026-11-11)

The usage module (`src-tauri/src/usage.rs`) and the consent setting are in place.
- **Not active in any build yet.** The frontend doesn't call `track_usage` or `set_usage_consent` yet, and no build carries an endpoint, so nothing is asked or sent.
- **New dependencies:**
  - `reqwest` 0.13.5 and `rustls` 0.23.46 are now direct dependencies, at the versions and TLS stack the updater already locks. `Cargo.lock` gains only the two dependency edges and no packages; `cargo tree -i native-tls` and `-i openssl` find nothing.
  - `tauri-plugin-single-instance` is pinned to `=2.5.5`, published 2026-10-28, with `Cargo.lock` checksum `726b6da0dd5bd1344f84f4108a622c07d01923baacb5c803a605189672c5352f`. The lock diff adds only that crate; its dependencies were already locked. Version 2.5.4 can leave a second process running on Windows.
- **How the single-instance plugin behaves:**
  - It is registered first, in release builds only.
  - It keeps its lock as an app resource and closes it in `cleanup_before_exit`, after `RunEvent::Exit`, which includes the updater's restart.
  - On Windows that releases and closes the named mutex, and the OS also closes it on any process exit.
  - On macOS it removes `/tmp/<identifier>_si.sock`. A socket left by a crash is cleared on the next launch when the connection is refused.
- **Tests:** strict Clippy (debug and `--release`) and 328 Rust tests pass, 1 ignored, on macOS.

### Usage Worker deployment (2026-11-11)

Deployed `tag-asset-manager-usage` from commit `6675c52`, which adds the custom-domain route. It went to the owner's own Cloudflare account through Wrangler 4.154.0, with Wrangler telemetry off. Version: `78a9259e-5a41-45ae-ab7c-7c3240906c18`. Live checks against `https://usage.minhtran.id.vn/v1/events`:

- **Rejections:**
  - GET returns 405;
  - another path returns 404;
  - an off-list event returns 400, and so does an allowlisted event with an extra param;
  - all with empty bodies.
- **Delivery:** fixture bodies return 204 and appear in GA Realtime with the right event names and Location Vietnam, from a Vietnamese network: `tag_edit` from the fixture, and a test client sending `app_open`, `folder_navigate`, `tag_edit`, `theme_change` and `library_scanned`. `/debug/mp/collect` accepts all 26 fixture bodies in the Worker's outbound shape, with consent DENIED and `user_location`. The Realtime user snapshot showed only the first event of the test client, while "Event count by Event name" listed all of them, so user snapshots are not a complete record.
- **Kill switch:** with `FORWARD = "off"` deployed, a fixture `sort_change` returned 204 and never reached Realtime, and an invalid body still returned 400. Then `"on"` was redeployed.
- **No client IP reaches the upstream.** A throwaway Worker sent a request the same way, with only `content-type`, to a header echo, with and without spoofed client-IP headers. It received no `cf-connecting-ip`, `x-real-ip`, `x-forwarded-for`, `true-client-ip` or `forwarded` header. The test machine's address appeared nowhere, and the echo saw a Cloudflare address. Cloudflare adds its own `cf-ray` (with a data-center code), `cf-worker`, `cf-visitor`, `cf-ew-via` and `cdn-loop` headers, none of them an address. The throwaway Worker was deleted.
- **Configuration:**
  - the rate limit binding (600 requests per 60 s, namespace 7301) deployed on the account's plan;
  - Workers Logs, Traces and Issues are disabled;
  - `workers.dev` is disabled.
- **Unexplained traffic:** the dashboard counted about 250 invocations in the first hours, far more than the test requests. These are probably scanners that found the new hostname through certificate transparency logs; this wasn't verified. Anything off-list gets 404, 405 or 400 and is not forwarded.

### macOS native proof (T18, 2026-11-11 to 2026-11-12)

Run at commit `d1ccb48` on macOS (Apple Silicon). There were three release builds, all with the test identifier `com.tagbasedassetmanager.usagecheck`:
- one sending to a local listener at `https://127.0.0.1:9443/v1/events`, which logs every connection attempt and then closes it, so TLS fails;
- one with no endpoint;
- one with the real endpoint.

The libraries were disposable copies on a scratch disk image, and the first launch used settings in the v0.7.1 shape. The account owner clicked through most checks; the final replay was driven through macOS accessibility scripting. Afterwards the test app data, caches, disk image and builds were removed. The real `com.tagbasedassetmanager.desktop` data was never touched.

- **First ask and upgrade:** the dialog appeared on v0.7.1-shape settings, with the design's text. A click outside was ignored, and Escape saved `declined` with no ID. Libraries and theme were kept, and the dialog didn't appear after relaunch.
- **No connections without consent:** after declining and after opting out, there were 0 connections across navigating folders, sorting, clicking a tag and editing a tag. While undecided (from launch to the answer, and through a failed first-ask save) there were 0 connections too, but no tracked actions were done in that state. Opting in, the positive control, connected at once. Each tracked action then opened one connection. TLS failing never caused an error or a hang.
- **Opt-in after a decline, and off then on:** each opt-in sent `app_open` and stored a new client ID. The topbar showed On, and "Local files · sharing usage data" replaced the offline dot.
- **Opt-out not saved:**
  - With the app-data folder read-only, Turn off stopped sending at once. The dialog showed the not-saved message, with Save "off" in Turn off's position, and the topbar read "Usage data: Off (not saved)".
  - A repeated Save "off" showed the message again. Settings still held `granted`, and there were 0 connections.
  - After write access was restored, Save "off" saved `declined` with no ID. After relaunch, sharing stayed off.
- **Long operation:** Validate ran on a library of 300,000 empty files. During it, Turn off showed the "another action is running" not-saved message. A double-click and repeated Enter on Save "off" never turned sharing on, and nothing connected. After Validate, Save "off" saved and survived a relaunch. The window stayed responsive.
- **Single instance:** `open -n` while running, including while minimized, left one process. The second launch handed over to the running app, and the window came forward and was restored from the Dock.
- **Layout at 820×600:** the dialog and its messages fit. The first run found Save "off" half hidden below the dialog's scroll area after a repeated failure; this is fixed in `d1ccb48` and was confirmed on screen. The focus ring touches the dialog's bottom edge, which is cosmetic.
- **VoiceOver at 820 px with a large library scanning:** the title, body, Currently line and each message were read. The saved choice was announced once ("Usage data is off."). A caption once read "In dialog, content is empty", probably an empty wrapper; no content was missed.
- **No-endpoint build:** no dialog and no Usage data control, even while undecided. `strings` finds no usage host in the binary.
- **Real-endpoint build:** GA Realtime showed `app_open`, `folder_navigate`, `sort_change`, `tag_filter_click`, `tag_edit`, `theme_change`, `search_used`, `library_switch` and `library_scanned`, with `edition` = github and the common params, and the search text was not sent. A `wrangler tail` replay confirmed every request reached the Worker and got 204 (the tail output was deleted, because it holds the client IP). Some events showed in Realtime minutes after they were sent, so a quick Realtime look can undercount.

### Independent review (T19, 2026-11-12)

Three reviewers (config safety, silent failures and a skeptical senior review) read `52f7f75`, and all three approved. The fixes:

- **Worker:**
  - the kill switch forwards only when `FORWARD` is exactly `on` (before, anything but `off` forwarded, including a missing value);
  - it answers 503 when `GA_API_SECRET` is missing or empty or `GA_MEASUREMENT_ID` isn't a `G-` ID, and 415 for any content type other than `application/json`;
  - `preview_urls = false`, with comments on why observability stays off and what a rollback restores.
- **Allowlist only grows:** `usage-events.v1.json` freezes the first published list, and a Worker test checks the current list still contains all of it.
- **App:**
  - turning sharing off, or saving a decline, aborts requests already in progress;
  - the HTTP client follows no redirects and is HTTPS only;
  - native update installation refuses while an opt-out isn't saved (before, only the UI blocked it);
  - a test pins the app version to the Worker's `x.y.z` pattern;
  - asset actions map to events through an exhaustive switch;
  - consent buttons scroll with room for the focus ring.
- **Release guard:** checks GitHub repository ID 1405177639 and uses the name only when no ID is set, so a rename can't turn the check off.
- **Docs:** the runbook's status table, a rotation step that confirms the new secret in GA Realtime before deleting the old one, a rollback warning, a post-release check, the dev-build wording, known limits, the test plan's Result cells and `.gitignore` entries for Worker env files.

Deferred:
- **VoiceOver caption "In dialog, content is empty" (K6, U2):** the cause is unverified, and the proposed fix (clearing the live region on a timer, or one always-mounted status area) changes design decision U5-6. Revisit it with a native VoiceOver trace.
- **Failed consent saves discard the error details (S3):** showing them is a UI change beyond the design. Revisit if a save failure is reported.
- **Fork pull requests (C10):** whether repository variables reach `store-msix.yml` builds of fork pull requests is unverified.

ADR decision 9 and the design say development builds stay silent. That is true only when they're compiled without the endpoint variable. Both files are hash-bound to the consultation's verdict, so the correction is in [usage analytics](usage-analytics.md) and `CLAUDE.md` instead.

Test events in the production GA property (times are UTC+7; client IDs are the random test IDs' first 8 characters). The account owner chose not to add GA annotations for them, so use this table to leave them out when reading reports:

| When | What | Client |
|---|---|---|
| 2026-11-09 | GA setup checks (S0); time not recorded | test |
| 2026-11-11, about 11:30 | location check through `user_location` (Japan) | test |
| 2026-11-11, 14:43 to 14:54 | Worker deployment checks with the fixture events | `6db6f1e8` |
| 2026-11-12, 01:27 to 01:48 | real-endpoint build (T18) and its replay | `98dce666`, `ef3dc59d` |
| 2026-11-12, 10:42 | one fixture `app_open` after the Worker redeploy (T17 re-check) | `7ebfbeda` |
| 2026-11-12, 11:42 to 11:44 | real-endpoint build (T18 re-run) | `f3814da8` |
| 2026-11-15, 11:16 to 11:19 | Windows Store test package (T21, USAGE-10, 13 and 14) | `e7320c9d`, `63a0e4c2`, `44b88e50`, `a7e75354` |

From 2026-11-15 13:00 the property also holds `store` / `0.7.1` events from the account owner's own copy of the Windows test package, used with sharing on. They are real use, not tests, but they come before any release. Treat the first release date as the start of real reporting.

Verification at the fix commit:
- `cargo fmt --check`, and Clippy with `-D warnings` on debug and release, all targets, pass;
- `cargo test`: 332 passed, 1 ignored;
- Vitest: 1045 tests in 25 files pass, and the type check and production build pass;
- Node: 206 Worker and script tests pass, and `actionlint` is clean.

The Worker checks (T17) and the macOS native proof (T18) had to be repeated at this commit, because the Worker and the app both changed. Both are below.

### Worker re-check (T17, 2026-11-12)

The Worker was redeployed from `e7c0d47` (version `cd79f32f`) with the same bindings: `FORWARD` "on", `GA_MEASUREMENT_ID` and the rate limit. Live checks against `usage.minhtran.id.vn`:
- 415 for a valid body sent as `text/plain`, as curl's default form type and with no content type;
- 405 for GET, 404 for another path, and 400 for a malformed body and an off-list event;
- 204 for one valid `app_open` sent as `application/json; charset=utf-8`, and the account owner saw it in GA Realtime.

The strict kill switch and the 503 configuration check are covered by Worker tests only, because checking them live would mean deploying a broken configuration.

### macOS native proof re-run (T18, 2026-11-12)

Run at commit `e7c0d47` on macOS (Apple Silicon), with three release builds under the test identifier `com.tagbasedassetmanager.usagecheck`:
- one sending to a local listener that logs each connection attempt and closes it, so TLS fails;
- one with no endpoint;
- one with the real endpoint.

Disposable libraries (a copy of the sample fixture, 30,000 and 300,000 empty files) were on a scratch disk image. The first launch used v0.7.1-shape settings with a saved search and the Ocean theme. The app was driven through macOS accessibility scripting, and the account owner did the VoiceOver step. Afterwards the test app data, caches, disk image and builds were removed; the real `com.tagbasedassetmanager.desktop` data was never touched. The per-row results are in the [manual test plan](manual-test-plan.md); in short:

- **No connections without consent:** 0 connections while undecided (after a failed first ask and **Close**), after declining, and after opting out, across opening a folder, sorting, clicking a tag and editing a tag. While on, there was one connection per action. Opt-in after a decline, and off then on, each stored a new ID.
- **Failures and busy states:** all four USAGE-04 cases (No thanks and Turn on, each failed and busy) showed the pressed button and the alert together at 820×600. The keyboard flow, the focus trap and Escape retry behaved as designed. The focus ring now clears the dialog's bottom edge.
- **Opt-out not saved and long operation:** sending stopped at once while the choice couldn't be saved. During Validate on 300,000 files, a double-click and repeated Enter on **Save "off"** never turned sharing on, and "off" survived a relaunch.
- **Service down:** with every request failing at TLS, nothing showed an error or hung, 9 sends failed quietly, and quit took 0.4 s.
- **Single instance, no-endpoint build:** a second launch left one process and restored the minimized window. The no-endpoint build showed no dialog or control and contains no endpoint string.
- **Real endpoint:** GA Realtime showed `app_open`, `sort_change`, `tag_filter_click` and `theme_change` from client `f3814da8`, and **Turn off** removed the ID.
- **Not covered:** VoiceOver read the busy review dialog only as "dialog with 11 items"; the account owner accepted this. Open, reveal and copy events weren't driven natively, because a synthetic right-click doesn't open the WebKit context menu; a Vitest test covers all four actions.

An early version of the automation sent one keystroke sequence (a tag name, Return, and a select-all and delete) to whichever app was in front, and VS Code was in front at the time. The tag name arrived as a chat message; no file on disk changed. From then on, every keystroke and click checked first that the test app was in front and stopped the run if it wasn't. The check never fired again.

### Full local gates (T20, 2026-11-12)

Run at `7ec1a96` (code unchanged since the proof commit `e7c0d47`), in the plan's order. Every command exited 0:
- `pnpm build`; `pnpm test`, 1045 tests in 25 files; `node --test` on the script and Worker tests, 206 tests;
- `cargo fmt --check`; strict Clippy on debug and `--release`, all targets; `cargo test`, 332 passed and 1 ignored, including the three fixture scan tests that fail only in a dirty main checkout;
- `actionlint` on all workflows;
- `git diff --exit-code main...HEAD` on `src-tauri/capabilities/default.json` and `src-tauri/tauri.conf.json`: unchanged.

GitNexus was re-indexed first (`CLAUDE.md` and `AGENTS.md` restored byte-for-byte afterwards). `detect_changes` against `main` rates the branch critical: 613 symbols in 45 files and 184 flows, almost all through the shared settings-save path (`load`, `mutate`, `update_locked`, `capture` and `restore`) that Wave 2 rebuilt so consent saves roll back and never block. The Rust suite covers those flows.

Secret scan: the account owner ran a script that read the GA API secret from a hidden prompt and counted it in tracked files, all git history, untracked and ignored files in both checkouts, the last release build, this project's Claude Code transcripts, the session scratchpad, shell history and Wrangler local state. It found 0 matches. A canary run beforehand confirmed the script detects a match.

### Windows Store package check (T21, 2026-11-13 to 2026-11-18)

Run with the test-signed Store package (version 0.7.1.0) that CI built for PR #21 at `689925d` (run 43160990907), on Windows build 26300.9974. The package has the same identity as the Store listing, and the account owner's main Windows account had the Store copy installed, so the checks ran in a separate standard local account. The test certificate was added to the machine's Trusted People store, and the artifact's hash matched its `SHA256SUMS.txt`.

Setup:
- **Libraries:** a copy of the sample fixture and a disposable library of 300,000 empty files, both in the test account.
- **No-connection rows:** `usage.minhtran.id.vn` was pinned to `192.0.2.1` and `100::1` in `hosts`, with a `pktmon` real-time capture, both started before launch.
- **Unwritable settings:** the read-only attribute on `settings.json`.
- **Starting undecided:** `usageConsent` was rewritten to `undecided` while the app was closed.

The account owner ran the pinned rows step by step. USAGE-10, 13 and 14 ran against the real endpoint and were driven remotely: SSH with a key into the test account, and WebView2 remote debugging reached through the SSH tunnel. The per-row results are in the [manual test plan](manual-test-plan.md); in short:
- **Pass:** USAGE-02, 04, 05, 06, 09 (a) to (d), 10, 11, 12, 13, 14 and 15. The capture saw connection attempts with sharing on, and none while undecided, declined or after turning off.
- **Edition:** the standard report shows the three `app_open` events of 2026-11-15, 11:00 with `edition` = `store`, `app_version` = `0.7.1` and operating system Windows (reviewer item M6-3b).
- **Partial:** USAGE-03. The first ask fit at the minimum size, but the review dialog's states weren't checked one by one at that size.
- **Skipped by the account owner's choice (2026-11-12):** the Narrator rows USAGE-07 and 08, as VoiceOver was accepted as partial. The owner also chose not to add GA annotations for test windows.
- **Asset bytes:** before cleanup, SHA-256 hashes of the five sample asset files matched the baseline taken before the first launch. Only `Animals/.asset-tags.json` changed, from the tag edits the rows asked for.

Deviations:
- The first attempt to remove the pin didn't take effect, so the pin and capture stayed in place until 2026-11-15, about 11:15. No row depended on that.
- The account owner also installed the test package in their main account. Its use there with sharing on sent the real events noted under the test-event table above.

Cleanup: the test package and its app data were removed from the test account, and the disposable libraries were deleted. The test certificate stays installed until a Store release replaces the test package in the owner's main account, because removing it earlier could stop that copy from opening.

Google Analytics follow-up for T18: the standard report for 2026-11-12 shows only `edition` = `github`, `app_version` = `0.7.1` on macOS. That is 18 events from 2 users at 01:00, 1 event at 10:00 and 4 events from 1 user at 11:00, which matches the test windows above.

## Background refresh: scan cost (S3, T3, 2026-11-28)

`refresh_library_scan_cost_benchmark` (ignored test in `src-tauri/src/backend.rs`) times `scan_tree`, which now includes the catalog token, then the token alone. Each size uses a fresh `tam-bench-<uuid>` subfolder with 100 files per folder, which the test deletes afterwards.

Local run: Apple M2 (arm64), APFS internal disk, macOS temp folder, release profile (`cargo test --release --manifest-path src-tauri/Cargo.toml refresh_library_scan_cost_benchmark -- --ignored --nocapture`). The code was T1 and T2 uncommitted on top of `121ea50`.

| Files | Rows | `scan_tree` with token | Token alone |
|---:|---:|---:|---:|
| 1,000 | 1,011 | 20.5 ms | 1.2 ms |
| 10,000 | 10,101 | 197.8 ms | 12.4 ms |
| 50,000 | 50,501 | 982.2 ms | 62.0 ms |

10k files took 0.2 s, under the 2 s local stop threshold. The token adds about 6% to the scan.

Cloud run on macOS, with the account owner's OK: the same release binary at `bb2013c`, `TAM_BENCH_SIZES=10000`, in a new `TAM-refresh-check` folder in the CloudMounter Google Drive File Provider folder. 10,000 files (10,101 rows) scanned in 234.4 ms including the token (token alone 12.4 ms), under the 5 s cloud stop threshold. The files were local when scanned, because the benchmark had just created them. The subfolder was deleted afterwards.

Windows run: the release test binary built by Windows CI on the branch-only `ci/windows-bench` commit `ca97b2c` ([run 46142616216](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/46142616216), SHA-256 `41ad73c9571dbb0b3dcb2059947539fbdc7b1cbc1fb67f5da6ac1c3319284544`, checked before the run), started by the account owner in their main Windows account with `TAM_BENCH_ROOT` in a OneDrive `TAM-refresh-check` folder and `TAM_BENCH_SIZES=10000`. 10,000 files (10,101 rows) scanned in 1.408 s including the token (token alone 24.2 ms), under the 5 s cloud stop threshold. OneDrive was syncing the new files during the scan. Windows PowerShell 5.1 turned the benchmark's stderr line into a terminating error, so the run stopped before its own cleanup; the leftover subfolder was removed by a script that checked it held only the benchmark's files.

## Background refresh: alert probes (S2, S4, 2026-11-28)

The account owner created, renamed and deleted a file in each service's `TAM-refresh-check` from the web or a phone. Probes logged event times, counts and flag names only, never paths.

S2, macOS (FSEvents, `FileEvents | NoDefer | WatchRoot`, 0.2 s latency):

| Service | Remote create | Rename and delete | Latency | Dataless after a metadata-only `stat` |
|---|---|---|---|---|
| OneDrive (File Provider) | events | events | about 6 s | stays dataless, 0 blocks |
| Dropbox (File Provider) | events | events | about 2 s | stays dataless, 0 blocks |
| Google Drive through CloudMounter (File Provider) | events | events | under 60 s | not observed: the 2 KB file was downloaded at once |
| iCloud Drive | events | events | under 60 s | not observed: the 2 KB file was downloaded at once |

Latency is the gap between the file's server-side time and the event where the file kept that time (OneDrive, Dropbox); otherwise it is bounded by the minute the owner reported. Every macOS service raised events, so no macOS root prefix needs to go into `NO_ALERT_ROOT_PREFIXES`.

S4, Windows (`System.IO.FileSystemWatcher` with `IncludeSubdirectories`, in the owner's main account; the watchers started after the uploads, so only rename and delete were observed):

| Service | Rename and delete | Volume |
|---|---|---|
| OneDrive | events, within about 20 s of the Mac's | `D:`, fixed, NTFS |
| Dropbox | events, within about 1 s of the Mac's | `D:`, fixed, NTFS |
| iCloud Drive | events, within about 5 s of the Mac's | `C:` (user profile), fixed, NTFS |
| Google Drive through CloudMounter | **no events**; the folder listing showed the delete when read | drive type `Removable`, file system name `CloudMounter/googledrive` |

Result for T5: `CloudMounter/googledrive` goes into `NO_ALERT_FS_NAMES`. Not covered: Google Drive for desktop on Windows (not installed), and other CloudMounter providers, which may report other `CloudMounter/` names.

## Background refresh: implementation (Waves 1 and 2, 2026-11-28)

Local commits on `feature/background-refresh`, not pushed. Native (T1 to T7): the catalog token and `commit_scan`, `refresh_library` with async `cancel_scan`, the S3 benchmark, the pure watch parts (coalescer, junk filter, volume classifier), the watcher thread, and the watch commands with token fences and the macOS kill switch. Frontend (T8 to T13): the native client types, the refresh scheduler, refresh and stale-edit recovery in `useLibrary`, the watch lifecycle, and the App wiring (blocked flags, scroll anchoring, focus fallback, status line, install guard).

Dependency: the account owner chose notify 9.0.0 over the audited 8.2.2. An independent re-audit (`adr/background-refresh/audit/notify-9.0-audit-2026-11-28.md`, not committed) approved it with conditions: pin `=9.0.0`; the lock adds xxhash-rust 0.8.21 and moves notify-types to 2.3.1, against main 8 added packages and none changed; event paths follow the form passed to `watch()`, so the watcher canonicalizes the root; keep the safety rescans independent of the watcher; the Windows proof adds the overflow and root-recreate rows (REFRESH-16 and 17). Re-audit at notify 9.0.1 or 9.1.

Automated results at the Wave 2 commit: Rust 399 passed and 2 ignored, clippy clean with and without the `refresh-debug-counter` feature, fmt clean; frontend 1199 passed in three consecutive runs, `tsc` and `pnpm build` clean; capabilities and CSP unchanged. Key behaviors were mutation-checked (deliberately broken and confirmed to fail a test). Not verified yet: any native run of the watcher or refresh in the app (T17 macOS, T18 Windows), and Windows compilation of the watch commands beyond CI, which runs on the first push.

Deterministic gates (T15) at `996aed1` on macOS arm64: `cargo fmt --check` exit 0; `cargo clippy --locked --all-targets -- -D warnings` exit 0, also with `--features refresh-debug-counter`; `cargo test --locked` exit 0 (399 passed, 2 ignored: the two benchmarks); `pnpm exec tsc --noEmit` exit 0; `pnpm test` exit 0 (27 files, 1199 tests); `pnpm build` exit 0. GitNexus re-indexed the worktree (4,453 nodes, 300 flows); `detect_changes` against the main merge base `121ea50` reports risk critical, with 499 changed symbols in 38 files and 123 affected flows, as expected for a change that touches the scanner, `useLibrary` and App. The existing tag rename flows appear among them because `backend.rs` and `useLibrary.ts` changed around them; their tests pass unchanged.


### Independent review (T16, 2026-11-29)

Three independent reviewers read the branch after T15: silent failures (APPROVE WITH CHANGES), concurrency (APPROVE WITH CHANGES) and production readiness (SHIP WITH CHANGES, gated on the T17 and T18 native proofs). The main session triaged their findings: 16 accepted and fixed, 6 deferred with the reasons below. Every fix was written test-first, and each new rule was then broken on purpose to confirm a test fails.

Native fixes (`bd74a35`):
- The watcher's coalescer keeps the 30 s gap only while activity is sustained (the last send was forced by the 30 s cap, or came less than 60 s after the one before). After a lone change the next one can go out 5 s later, so an in-app edit's own sidecar write no longer holds back the next outside change for 30 s.
- `commit_scan` treats the snapshot as current only when its rows match too, not just its token, so a refresh after an in-place edit commits.
- A refresh of a library removed meanwhile stays cancellable.
- "Could not scan library" is pinned in `fixtures/refresh-messages.json` for Rust and TypeScript.

Frontend fixes (`704cf8d`):
- Every committed local row change clears the applied token: tag edit, notes edit, bulk edit, delete and rename apply. The next refresh then returns rows even if the disk reverted to its earlier bytes. A dropped refresh clears the token only if it is still the one sent.
- Watch signals that arrive before their arm resolves are replayed for that arm's token.
- Arms run one at a time, each waiting at most 10 s for the previous one, so native hands out tokens in request order. The cap keeps an arm that hung on a dead volume from holding up the next library: its token is the lower one and can't replace the newer arm.
- A refresh or manual scan that fails with "Could not scan library" marks a folder failure, whether or not rows or the notice are shown. The next successful refresh or manual scan re-arms the watch; this is throttled to once per 60 s, and a throttled re-arm stays due. A library switch forgets the failure.
- Scheduler changes:
  - a refresh that finished stale or cancelled leaves dirt that a manual scan covers;
  - the next interval runs from the end of the last refresh, never sooner than five times its duration;
  - ticks that land while a refresh runs are dropped;
  - focus is throttled to once per 30 s in every mode;
  - the status throttle resets on a library switch.
- The scheduler reports a held refresh (due but blocked). The status names a typed tag or an open notes edit only while a refresh is held and that draft is the only blocker, including with Details hidden. The tag check is the same DOM check that blocks, so a draft in a row scrolled out of view isn't named.
- The update guard reads tag drafts from App state, so a draft in an unmounted row still blocks an install. The button reads "Preparing to install…" while the background refresh stops.
- The empty status region stays in the accessibility tree (visually hidden rather than `display: none`), and `recoverStale` catches only the refresh call.
- Docs: ADR, design and plan status headers; R6 and R7 timing; the README now says Windows removable drives are polled and records the dead-volume limit; REFRESH-05 updated; REFRESH-18 to -23 added.

Deferred, with reasons:
- Re-arm doubling polling while a transient re-arm keeps failing: performance only, same pattern as the deferred C67; revisit with T17 counter data.
- The watch failure cause isn't shown to the user: diagnostic only; revisit if field reports need it.
- A refresh hung on a dead volume: cooperative cancellation can't interrupt a blocked file system call (the existing Stop limit); now documented in the README.
- The "Stop scans…" update refusal after the 10 s cap: C75 accepted this wording; revisit after T17.
- A real App-plus-hook integration test: T17's native proof covers the wiring; revisit if T17 finds wiring bugs.
- Three concurrency nits (`choose_library`'s `before` read, `disarm_unless` reading outside the lock, `watch_root_text` on the async worker): harmless as written; defense in depth only.

Gates repeated at `704cf8d` (docs uncommitted, no code change after) on macOS arm64:
- `cargo fmt --check` exit 0.
- `cargo clippy --locked --all-targets -- -D warnings` exit 0, also with `--features refresh-debug-counter`.
- `cargo test` exit 0: 403 passed, 2 ignored (the two benchmarks).
- `pnpm test` exit 0: 28 files, 1234 tests.
- `pnpm exec tsc --noEmit` exit 0; `pnpm build` exit 0.
- `detect_changes` over the frontend fix reports risk critical (59 symbols in 14 files, 17 flows). The changed hunks are only in the refresh scheduler, the hook's refresh, watch and edit-success paths, App's refresh status and update guard, and AppUpdates. Tag rename preview, theme and library-choice flows are listed only because the index's line ranges predate the edit; those functions are unchanged and their tests pass.

Not verified yet: any native run of these fixes (T17 macOS, T18 Windows).

### macOS native proof (T17, 2026-11-29 to 2026-12-08)

The manual acceptance in "Background refresh acceptance" ran natively on macOS against test builds with the identifier `com.tagbasedassetmanager.refreshcheck` (product name "TAM Refresh Check"), so no real app data or real library was touched. Libraries were disposable: a sparse disk image, an exFAT image, and `TAM-refresh-check` folders in Dropbox, OneDrive, iCloud Drive and Google Drive (through CloudMounter). The driver was a Swift accessibility tool plus Finder scripting; all evidence is in an untracked `results.jsonl`, one entry per measurement, each naming the build SHA.

Builds: `pnpm tauri build --bundles app --config refreshcheck.conf.json -- --locked` (main), the same with `--features refresh-debug-counter` (counter, prints the refresh start count), and `TAG_ASSET_MANAGER_MAC_WATCHER=off pnpm tauri build ...` (off). Built at `d1bc0e4` for the cloud rows and rebuilt at `45b5a96` for the local rows.

Two behaviors were decided during T17 and fixed. At `d1bc0e4` a refresh start came with each return of the window plus a start for the window focus that comes with it, which gave two starts per restore (C67); `45b5a96` makes a focus on return wait for the re-arm, or 15 s, so there is one start per return. A watcher change now ends the 60 s error backoff (REFRESH-03, `d1bc0e4`). The coalescer is four quick signals at least 5 s apart, then one every 30 s until a minute passes with no signal (`9c7df62`).

| Row | Build | Result |
|---|---|---|
| REFRESH-S1 to S6 (Dropbox, OneDrive, iCloud, Google Drive) | `d1bc0e4` | Pass. A new file from the PC shows in 2.0 to 4.3 s. Online-only files stay `dataless`. S6 shows the notes-specific message. On S5 the retry always needs a click, because focus leaves the tag input after the stale recovery; this is a follow-up, not a failure. |
| REFRESH-S3 | `d1bc0e4` | Dropbox conflicted copy: warning after 5.76 s. OneDrive copy: 3.93 s. iCloud can't produce a conflict copy (no pause). CloudMounter has no sync engine, so the row doesn't apply. |
| REFRESH-01 | `45b5a96` | Pass. Add folder 2.89 s, add file 2.85 s, rename folder 2.53 s, rename file 2.45 s (first four changes in a minute). Delete folder 25.9 s and delete file 25.3 s (5th and 6th, so held to the 30 s rule). No scan bar. |
| REFRESH-02 | `45b5a96` | Pass. Local burst of 500 files: 1 start. Local trickle over 100 s: starts at 30.2, 60.4, 91.9 and 121.9 s, no scan bar, the parent folder row held one position. Dropbox copy of 500 files: 4 starts in the first 45 s (3.7, 12.6, 33.6, 45.0 s), no scan bar. |
| REFRESH-03 | `45b5a96` | Pass. Notice after 2.8 s with rows kept; cleared 2.7 s after the folder returned (three runs: 2.69, 2.72, 2.78 s); a change after the return showed in 2.7 s. |
| REFRESH-04 | `45b5a96` | Pass. 0 starts while minimized, the row 1.1 s after restore, one start per restore, on 4 attempts. |
| REFRESH-05 | `45b5a96` | Pass. Pause texts correct for a typed tag (3.1 s) and a notes draft (2.6 s, also with Details hidden). The Saved search dialog, row context menu and sidebar tag menu hold the list for 12 s and stay open; the row appears 0.2 to 0.3 s after closing. The Color theme menu doesn't block, by design (R3). The plan wording now names the blocking menus. |
| REFRESH-06 | `45b5a96` | Pass. One scan run, correct count. |
| REFRESH-07 | `45b5a96` | Pass. After Stop: no rows, no scan, empty status; the next Rescan works. |
| REFRESH-08 | `d1bc0e4` | Pass with VoiceOver on. Focus and status text were checked by automation; speech was not verified by ear. |
| REFRESH-09 | `45b5a96` | Pass. Top row `Animals` anchored and focus kept while 50 items were added above (4 to 54 items). |
| REFRESH-13 | `45b5a96` | Pass. Validate metadata passed during a refresh; slowest accessibility read 0.37 s. |
| REFRESH-14 | `45b5a96` | Pass. 10 minutes idle: starts only at 298.7 and 598.7 s (the 5-minute safety net), settings file unchanged. A rename preview stayed valid for 330 s with no starts, and applying it renamed 2 files and 1 folder. |
| REFRESH-15 | `45b5a96` | Pass. With the watcher off, status reads "Live updates are off in this version; checking every minute"; a change showed after 53.8 s with no focus, and 0.83 s after a window focus. |
| REFRESH-18 | `45b5a96` | Pass. New folder shown 4.24 s after a tag edit (counted by item count). |
| REFRESH-19 | `d1bc0e4` | Pass. The Mac slept about 6 minutes rather than 10; the change showed 3.08 s after wake. |
| REFRESH-21 | `45b5a96` | Pass. 50,000 files: manual Rescan 1.55 s, background change shown in 4.0 s, 166 to 184 MiB, accessibility reads at most 0.37 s. |
| REFRESH-22 | `45b5a96` | Pass. exFAT: Missing with tags after 2.76 s, Ready with tags 2.35 s after Put Back, sidecar unchanged. |
| REFRESH-20 | | Not run. No SMB share was available and the account owner doesn't use one. |
| REFRESH-23 | | Not run. The update feed URL is compiled in, so a real install would replace the test bundle with the production app and its real app data. |

Measurement bugs found and fixed in the harness, not the app: the list is virtualized, so name lookups against rendered rows time out for rows scrolled out of view (REFRESH-01, 02 and 18 first read `null` or empty; they now count items, and the library was reset to a small baseline); the scroll anchor keeps the top visible row fixed, so rows inserted above the view stay off screen; typing a name that matches an existing tag opens the suggestion popup, so tests use new tag names; a screen lock during REFRESH-14 failed its rename step. A one-off 20 s notice clear on REFRESH-03 did not reproduce in three runs on a clean baseline and is attributed to the 40 leftover test folders from earlier rows.

Follow-ups, not fixed here: after a stale recovery the focus leaves the tag input, so the retry needs a click (S5); on exFAT the catalog lists macOS AppleDouble files such as `._.asset-tags.json` as rows, which the scanner did before this branch (fixed on 2026-12-25).

### Windows native proof (T18, 2026-12-08 to 2026-12-09)

The Windows rows ran on the owner's PC (Windows 11, `D:` NTFS) against CI builds from the throwaway branches `ci/windows-refresh-check` and `ci/windows-refresh-check-id`. Neither branch is the feature branch, and the feature branch was not pushed. The `-id` branch differs from the feature branch only in `tauri.conf.json`: identifier `com.tagbasedassetmanager.refreshcheck`, product name "TAM Refresh Check", so the test build installs per-user next to the real app and keeps its own settings. Local rows first ran in the standard test account; when its OneDrive and Dropbox clients could not be set up, the owner approved running in the main account with the test identity. The driver ran on the Mac over SSH and read the app through WebView2 remote debugging; evidence is in an untracked `win-results.jsonl`.

Builds: `pnpm tauri build --bundles nsis --no-sign --ci -- --locked` in the "Windows checks" workflow. Runs 48014780629 (`132dbbd`, production identity, standard account only), 48133354037 (`e405df8`, test identity) and 48221457848 (`b73d60c`, the fix `7fcc4ae` with the test identity). Each run passed Rust (395 passed, 2 ignored; the Mac runs 407 because some tests are macOS-only) and frontend (1252 at the fix) on `windows-latest`; installer hashes were checked against the run's log before installing.

Finding, fixed in `7fcc4ae`: WebView2 on Windows keeps `document.visibilityState` "visible" for a minimized window (`IsIconic` true). The app kept its watch, so Windows refused to rename the library's parent and grandparent folders while minimized (REFRESH-10, "Access denied" in all four cases on `e405df8`). The app now also asks the native window `isMinimized()` on every resize and focus change (`src/windowVisibility.ts`), using permissions `core:default` already grants. Written test-first; both key rules (minimized means hidden, a late answer can't overwrite a newer one) were broken on purpose and failed a test. macOS was not rerun at this SHA by the owner's decision: macOS already reported a minimized window as hidden, and the unit tests cover the combined rule.

| Row | Build | Result |
|---|---|---|
| REFRESH-10 | `7fcc4ae` | Pass. Minimized: parent and grandparent renames succeed, rows kept, the folder-unavailable notice shows on restore and clears about 54 s after the rename back (the minute poll), then a new file shows in 2.3 s. Visible: Windows refuses both renames ("Access denied"), which the row records rather than fails. |
| REFRESH-11 | `7fcc4ae` | Pass. Renaming the parent on the OneDrive website while the app is visible: OneDrive reports the folder as in use and leaves the local folder alone; the app keeps its rows with no notice. After minimizing, OneDrive applies the rename within about 90 s; on restore the notice shows with rows kept. Renamed back on the website with the app visible: no OneDrive error, the notice clears (the exact recovery time fell between two recordings; at most about a minute), and a new file shows in 3.7 s. |
| REFRESH-12 | | Not run: no USB drive was available. |
| REFRESH-16 | `7fcc4ae` | Pass. A `robocopy /MT:64` copy of 8,000 files took 257 s; all 8,001 items showed 0.7 s after it ended. A single file copied 10 s later showed in 22 s, inside the coalescer's 30 s limit because the copy's activity was still within its minute. |
| REFRESH-17 | `7fcc4ae` | Delete and recreate: "Library folder unavailable" after 2.5 s, rows kept, the recreated folder shown after 59 s (error backoff), then a new file in 2.2 s with no hide/show. Rename away and back: no notice while away (70 s), changes shown 2.1 s after the return and live updates resumed (2.2 s). Same results on `e405df8`. |
| REFRESH-S1 OneDrive | `7fcc4ae` | Pass. Time from the change reaching the PC's disk to the app: second upload under 3 s, delete 2 s, a local create in the same folder under about 2 s. The first upload took 73 s, which matches the 5-minute safety rescan after the library opened; no live signal reached the app for that one create. The rename was not timed. |
| REFRESH-S1 Dropbox | `7fcc4ae` | Pass. Uploads 2 s and 4 s, rename 17 s, delete 2 s. |
| REFRESH-S2 | `7fcc4ae` | Pass. OneDrive: both uploads stayed online-only (Offline + RecallOnDataAccess) after the app scanned them. Dropbox downloaded uploads in full on arrival; after the owner made one online-only in Explorer, an app refresh left it at 0 of 438,228 bytes on disk. |
| REFRESH-S3 to S6 | | Not run by the owner's decision: each needs a second device editing the sidecar, and the Mac no longer had Dropbox and had not synced the new OneDrive folder. |

Harness problems found and fixed, not app bugs: the app stores and compares the canonical root, which on Windows is the verbatim `\\?\D:\...` form, so seeded settings must use it ("Approved library root path changed" otherwise); `settings.json` must be written without a byte-order mark; multi-line PowerShell over SSH needs a script file rather than `-Command -`; Windows OpenSSH ends a session's child processes when the session closes, so a long copy needs its own open connection; and stopping the test app by process name could also close the owner's real app, so it is stopped by install path.

Follow-ups, not fixed here: during a long bulk copy on Windows the list showed no partial progress until the copy ended (on macOS the trickle refreshed about every 30 s); one OneDrive download-create on Windows was caught only by the safety rescan; a Dropbox rename took 17 s against 2 to 4 s for other changes.

## macOS Trash for online-only cloud items (2026-12-10)

Deleting an online-only iCloud Drive file from the app showed Finder's "needs to be downloaded" alert and left the Delete dialog on "Deleting…" until the alert was dismissed. The cause is the `trash` crate's default macOS method, which asks Finder to delete through AppleScript. Delete now calls `trashItemAtURL` first and falls back to Finder only when that fails and the item is still in place (`move_to_trash` and `trash_with_fallback` in `src-tauri/src/asset_operations.rs`). Windows is unchanged.

Measured on macOS 27.2.1 with disposable `TAM-trash-check` folders, files made online-only with `evictUbiquitousItem` and confirmed dataless with 0 bytes on disk:

| Item | Finder | `trashItemAtURL` |
|---|---|---|
| iCloud online-only file or folder | Fails with the alert (owner's report) | Moves to iCloud's trash in 0.01 to 0.06 s and stays online-only; moving it back restores it still online-only |
| iCloud downloaded file | Not measured | Moves to iCloud's trash |
| OneDrive online-only file or folder | Inconsistent: once deleted in 2 s into OneDrive's online recycle bin (owner confirmed), once failed after 8 s with error -8013 "needs to be downloaded" after starting a download, and once blocked for over 120 s | Fails at once: "the volume doesn't have a trash" |
| OneDrive downloaded file | Not measured | Moves to the Mac's Trash with a Put Back location recorded |

The app's own `move_to_trash` was run against the same kinds of items: iCloud online-only file and folder succeeded directly; OneDrive online-only items fell back to Finder with the results above. Deleting online-only OneDrive items therefore behaves as before this change, including Finder's inconsistency; the Finder Automation permission prompt now appears only when the fallback is needed. Not checked in the packaged app by hand.

## 3D model preview and Space preview window (2026-12-12)

The October 2026 model-preview design (Expat through C FFI, a custom parser arena and a 512 MiB tracked native budget, eight ADR revisions) never reached a working preview and is archived outside the repository. The owner restarted it on current main with these choices: 3MF, STL and OBJ as interactive 3D; the details panel shows a model on selection like an image; Space opens a larger preview window for every file the details panel previews; no risk warning or Disable switch; limits of 128 MiB per file and 3,000,000 triangles.

- **Native.** `src-tauri/src/model_mesh.rs` parses in Rust with `zip` (stored and deflate entries, pure-Rust inflate) and `quick-xml`, both already in the lock file. It refuses any DOCTYPE, reads core-namespace elements only, follows Production `p:path` parts, caps unpacked bytes, ZIP entries, XML depth, component depth and instances, and returns an indexed mesh in millimetres. `preview_model` resolves the row under the backend lock and releases it before reading; a file that changed since the scan is refused; a newer request stops an older parse.
- **Webview.** three.js 0.187.0 (MIT) in a lazily loaded chunk of about 560 kB (138 kB gzipped); the start-up bundle grew by about 8 kB. No CSP or capability change.
- **Sample files**, copies in temporary folders, release build:
  - 3MF Consortium `3mf-samples` (80 files): every core, production, slice and material example parses; the two beam-lattice examples made only of beams have no triangles and show "no shapes to show"; all 13 MUSTPASS files parse. 32 of 38 MUSTFAIL files are accepted: they break rules about metadata, materials and relationships that don't change the geometry, and the preview is not a validator.
  - OrcaSlicer's `OrcaBadge.3mf` (objects in separate Production parts) and `OrcaSliced.3mf`: 72,586 and 256,568 triangles, 85 ms and 284 ms.
  - A generated 2,495,378-triangle binary STL of 125 MB: 0.4 s.
- **Tests.** 33 new Rust tests (parsers, limits, the command path, the lock released during a parse, the preview-kinds fixture); frontend tests for decoding, preview kinds, the details panel, the preview window, Space and Enter, and the shared model request. Rendering was checked in Chromium (SwiftShader) and Playwright WebKit with the visual harness, including the Midnight theme.
- **Not verified:** native WKWebView and WebView2 (PREVIEW-04 to 08), real Bambu Studio and PrusaSlicer exports, and screen readers. STEP is not previewed yet.

## STEP model preview (2026-12-12)

STEP (`.step`, `.stp`) joins 3MF, STL and OBJ in the details panel and the Space window.

- **Reader.** monstertruck 0.4.3 (`monstertruck-io` with only the `step` feature, `-meshing`, `-assembly`, `-core`; pure Rust, Apache-2.0, 123 packages in its tree, all permissive). Rejected: occt-import-js (LGPL, WebAssembly that would need a CSP change), ogeom (LGPL), brepkit (AGPL) and crates with under 200 downloads.
- **Helper process.** `ocsas_screw.step` makes the tessellator loop forever and it can't be stopped from inside, so STEP never runs in the app process. The app starts its own executable with `--tam-step-mesh`, sends the file on stdin and reads the mesh from stdout, checks it with `check_encoded`, and kills the helper after 30 seconds or when a newer preview replaces it. The helper also ends itself at 45 seconds. Measured with the bundled release build: the screw file exits 16 (timed out) after 46 s; the as1 assembly comes back in 0.6 s including process start.
- **Units and assemblies.** The first `LENGTH_UNIT` is used, and a conversion-based inch or foot wins over the SI unit it is defined from. CAx-IF `dm1-id-214` (inch units defined from centimetres) comes out at 50 × 87 × 100 mm. Assembly placements multiply outer by inner along each path; a part's solid is found directly or through a non-transforming shape-representation relationship. The CAx-IF as1 assembly (18 placed parts) draws 62,904 triangles at 200 × 150 × 84 mm, checked in a screenshot. Chord tolerance is 0.0002 of the model's size; 0.001 looked faceted on cylinders.
- **Sample files**, 56 CAx-IF, OCCT and occt-import-js STEP files (copies in a temporary folder, release build, in-process): 45 draw and 11 say "no shapes to show". The 11 are assembly roots whose parts live in other files, which the preview doesn't open. Slowest: `linkrods.step` 116 ms for 10,410 triangles, as1 68 ms.
- **Tests.** Rust tests for units, assembly placement (two copies, a rotated sub-assembly, the related-representation hop), the no-product-structure fallback, limits, coordinates too large for f32, `check_encoded`, the helper's kill on timeout, replacement and reply overflow, exit-code mapping, STEP going only to the helper from `preview_model_domain`, and an integration test that runs the built executable as a helper. 30 of 30 mutations of these rules were caught.
- **Size.** The macOS release executable grew from 8,254,736 to 9,611,856 bytes (+1.3 MiB); the TAM Preview bundle from 9.5 MB to 11 MB.
- **Not verified:** native WKWebView and WebView2 selection of a STEP row (PREVIEW-09), the helper starting from the Windows installer and MSIX builds (PREVIEW-10), and real Fusion, SolidWorks, Onshape and FreeCAD exports. The helper has a time limit but no memory limit. Colours are not shown.

## Pinned categories (2026-12-12)

Pin and unpin a category (prefix group) from the sidebar tag menu, as proposed in PIN-CATEGORY.

- **Storage.** `pinnedCategories: [{ libraryId, name }]` in app-data settings with a backward-default empty list, so settings from older versions load unchanged and keep their bytes. Names are trimmed and lowercase, with no colon, at most 256 bytes. `set_category_pinned` and `rename_pinned_category` go through `BackendState::mutate`, so a failed write restores the pins and every write calls `note_mutation`. Removing a library drops its pins.
- **Sidebar.** Pinned groups lead the prefix-group list with a pin icon and "pinned" in the group's accessible name; each half stays alphabetical. Pin and Unpin are in the same menu as Rename (pointer, ContextMenu key, Shift+F10), from a group header or a tag in the group. A polite live region says where the group went. A pin whose category has no rows in the folder shows nothing.
- **Rename.** A prefix rename that wrote every sidecar moves the pin from `applyTagRename` as a second native write. `tag_rename.rs` is unchanged. If that write fails the rename stays done and the error says the pin could not be moved.
- **Verified.** 10 Rust tests (round trip, legacy settings bytes, idempotence, normalization and refusals, rollback, rename move and merge, library removal, other settings changes, `note_mutation`), 6 App tests, 6 hook tests and 1 bridge test; the existing menu tests now expect the extra item. All 25 mutations of the pin rules (name rules, per-library scope, rollback, persistence, ordering, the rename follow-up) were caught.
- **Not verified:** native WKWebView and WebView2 behaviour, focus return after the group moves, screen readers (PIN-01 to 08). GitNexus rated `remove_library_domain` CRITICAL (11 dependents) because it is shared by library removal; the change there is one `retain` line and has a test.

## iCloud online-only delete: no Finder fallback (2026-12-13)

On v0.14.0 the owner still saw Finder's "needs to be downloaded" alert while deleting four online-only files (`Body2.mtl`, `Body2.obj`, `Body22.mtl`, `Body22.obj`) from a library in iCloud-synced Documents, and the Delete dialog stayed on "Deleting…". That build already tried `trashItemAtURL` first (v0.10.0), so the direct call must have failed for those files and the fallback sent them to Finder.

- **Not reproduced.** Four new files with the same names in a disposable folder under Documents, made online-only with `evictUbiquitousItem` (flags show `dataless`), all moved to `~/Library/Mobile Documents/.Trash` through `trashItemAtURL` in 0.01 to 0.03 s with no alert. The owner's files were already gone from the library and the Trash, so the state that made the direct call fail is unknown.
- **Change.** `move_to_trash` now asks Finder only when the item is not online-only (`SF_DATALESS` in `st_flags`) or sits under `~/Library/CloudStorage` (OneDrive, Dropbox, Google Drive), where the direct call fails by design and Finder reaches the provider's recycle bin. Any other online-only item, which is iCloud's, reports the direct error plus "Finder was not asked because it can't move an online-only iCloud item without a download dialog", so the dialog ends with a message instead of hanging. The decision is read before the direct call.
- **Tests.** Seven tests in `asset_operations.rs` (the gate, the path rule, the flag, the order, the message) and 7 of 7 mutations caught.
- **Not verified.** The failing case itself, the packaged app by hand, and online-only items outside iCloud and `CloudStorage`. The message will show the real reason the next time it happens.

## PDF and Office previews (2026-12-14)

PDF, Word, Excel and PowerPoint files preview in the details panel and the Space window.

- **PDF.** `preview_pdf` returns the scanned file's bytes (<=32 MiB) through the same fresh-file checks as models. `pdfjs-dist` 6.5.438 (legacy build, Apache-2.0) draws one page at a time to a canvas in a lazily loaded chunk of about 500 kB (153 kB gzipped) plus a 1.3 MB bundled worker; the start-up bundle is unchanged. Scripting, WebAssembly, font and CMap fetches, the text layer and links are off. The page is fitted whole to the frame, so there is no scrolling inside a page.
- **Office.** `document_preview.rs` reads `.docx` (headings from style names and outline levels, paragraphs, table rows joined with " | ", deleted text and field codes skipped), `.pptx` (slide text in deck order) with `quick-xml`, and `.xlsx` and `.xls` with `calamine` 0.40.0 (MIT; it reuses the project's `zip` and `quick-xml`, and adds `cfb`, `codepage`, `encoding_rs`, `atoi_simd`, `fast-float2` and `zopfli`, all permissive). Limits: 32 MiB, 10,000 entries, 128 MiB declared unpacked, 100,000 characters, 5 sheets x 200 rows x 50 columns, 200 slides. Every DOCTYPE is refused, so no entity is defined or expanded. A password-protected file (an OLE container in place of a zip) is named. `.doc` and `.ppt` show a message to save as `.docx` or `.pptx`.
- **Real files.** `python-docx`, `openpyxl` and `python-pptx` output, an `xlwt` workbook and a `reportlab` PDF read in under 1 ms each in the release build (opt-in `sample_corpus` with `TAM_DOC_SAMPLES`). Dates come out as dates, the hidden sheet is skipped, and the table is read as rows.
- **CSP check.** The built viewers loaded in Chromium with the app's exact `Content-Security-Policy`: no violations, no console errors, the PDF worker started from the bundle and every page drew. The same run showed the policy blocking a fetch to `127.0.0.1`, so it was in force.
- **Bug found by a test.** `p:sldId` has both `id` and `r:id`; the first lookup took the plain `id`, so every deck fell back to file-name order. The lookup now requires the namespaced attribute.
- **Mutation check.** 40 of the rules above (limits, DOCTYPE and password refusals, deck order, headings, tables, sheet caps, date text, cancellation, the PDF-only extension, the fresh-file checks, the shared request and cache, page limits and bounds, routing, the bridge names) were broken one at a time: 38 were caught at once. One survivor was dead code (a counter for text inside deleted runs, which are never read as text), now removed. The other is the running unpack budget: the `zip` reader already stops at a part's declared size, so a header that understates it makes the file unreadable instead (tested), and the budget stays as a second line.
- **Not verified:** native WKWebView and WebView2 (the worker, canvas sizing and focus handling), real Word, Excel and PowerPoint exports, large or scanned PDFs, CJK PDFs without embedded fonts (no CMaps are bundled, so those may draw with fallback glyphs), and screen readers.

## Image and video previews (2026-12-14)

Images gain AVIF, BMP, ICO and SVG and a 32 MiB limit (from 8 MiB); videos play in the details panel and the Space window.

- **Images.** Still sent as data URLs through `preview_asset`, so nothing about how they load changed; `image_mime` has four more types and `IMAGE_PREVIEW_LIMIT` is 32 MiB. An SVG only ever reaches an `<img>`, where a browser runs no script and loads nothing external.
- **Video.** `prepare_video` checks the file with the shared resolver, registers it under a random token and returns it; the webview plays `tam-media://localhost/<token>` (`http://tam-media.localhost/<token>` on Windows) with a plain `<video>`. Native answers each request after checking again that the library is approved, the file is the same unlinked regular file (size and modification time as prepared), and the token was issued here; it sends one range of at most 4 MiB, so a 5 GB file is prepared and seeked instantly (tested with a sparse file). The only policy change is `media-src 'self' tam-media: http://tam-media.localhost`; the test that pins the policy now pins every directive.
- **Real-engine check.** Files made with ffmpeg were served through the app's own `respond` over HTTP and played in Playwright's browsers: MP4 with its index at the start and at the end, and MOV, played and seeked in WebKit; a 30 MB 1280x720 MP4 did the same using 9 requests of at most 4 MiB, never the whole file; WebM played and seeked in Chromium. WebM did not play in Playwright's WebKit, so WebM on macOS is documented as dependent on the system.
- **Tests.** 14 range, token and response tests in `media_stream_tests.rs`; command tests for preparation, ranges, freshness, replaced links, library removal and unknown tokens; frontend tests for the player, routing, hook sharing and the bridge.
- **Mutation check.** 39 rules (token shape and eviction, range clamping and refusals, short reads, HEAD, no-store, the playable list, the per-request approval, freshness and length checks, empty and unplayable files, the image limit and SVG type, the policy line and its scheme form, the player's no-autoplay, metadata-only loading, controls, release and error handling, the Space key, routing and the bridge) were broken one at a time: 35 were caught at once. The other four are second lines of defense behind another check: the token's shape (an unissued token fails lookup anyway), the fresh-target and regular-file checks (a replaced link or directory also fails the size and time check), and the size check (the file opener checks it again). A test now pins the size check with the time put back.
- **Not verified:** the `tam-media` scheme in the real macOS and Windows web views (that WKWebView and WebView2 forward the `Range` header to a custom scheme, and Windows' `http://tam-media.localhost` form), codecs on the real machines (HEVC, ProRes), and screen readers. If a web view doesn't forward `Range`, a request is treated as "from the start" and long videos would not seek.


## Card view (2026-12-14)

The catalog can be shown as cards with thumbnails. A List / Cards switch sits in the catalog toolbar (session-only, List by default), and Rescan moved next to the Last scan and refresh status.

- **Layout.** `src/cardGrid.ts` holds the pure grid math (columns from width, fixed card height, windowing, reveal, arrow-key moves); `CardGrid` draws only the cards near the viewport inside the existing scroll area, so scrolling state, `tableHeight` and the empty state are shared with the list. Cards are `role="option"` in a multi-select listbox with one card in the tab order. Selection, double click, context menu, Enter and Space reuse the list's handlers. Cards show tags read-only; tag editing stays in the details panel and bulk dialog. Sorting uses a sort menu and direction button (cards have no column headers); the column chooser is hidden.
- **Thumbnails.** Images, PDF first pages, video frames (MP4, M4V, MOV, WebM) and 3MF/STL/OBJ models; everything else, STEP included, keeps the icon. A folder shows a collage of up to four such files inside it. `ThumbnailStore` (`src/thumbnails.ts`) keeps data URLs in memory for the session (400 pictures, least recently shown first), reads three light jobs and one model job at a time, never starts a job every card has let go of, and remembers failures as "no thumbnail" for the session. Pictures are data URLs because the policy allows `data:` images and not `blob:`. Nothing is written to disk.
- **Native.** Two commands keep thumbnails from disturbing the previews: `preview_model_thumbnail` has no cancel counter and refuses STEP; `prepare_video_thumbnail` registers in a second list of 24 tokens, so a grid of videos can't push the playing video out of the registry's 8. No new dependency and no policy change.
- **Not tracked** as a usage event.
- **Checks.** Rust 531 + 2 tests (registry lists, thumbnail token lifetime), frontend 1464 tests, tsc, build, fmt and clippy clean. In Chromium with the app's CSP and a mocked native side: 33 items showed every thumbnail kind and collage; a 3,000-item folder kept 20 to 32 cards mounted and the JS heap near 54 MB while scrolling; End/ArrowUp moved focus across the virtual range.
- **Not verified:** native WKWebView and WebView2 (video frame capture through `tam-media` with `crossOrigin="anonymous"`, WebGL thumbnails, large photos decoded at 32 MiB), real library folders with thousands of PDFs, and screen readers. CARDS-01 to 06 in the manual test plan cover these.

- **Transparent images (fix).** Thumbnails were JPEG, which has no transparency, so a PNG with a clear background (a QR code, a logo) came out solid black. `hasTransparency` now checks the drawn pixels; such images, like SVGs, are fitted whole as PNG and the card background shows through. Opaque images stay JPEG and fill the frame.

## Faster scans and the saved catalog (2026-12-15)

A OneDrive library of a few thousand files was slow to scan on Rescan and at start-up.

- **Fewer lookups.** Each entry was resolved again with `canonicalize` after its folder had just been verified, and the manifest pass re-checked every folder component by component. Both were redundant; the per-folder check right before each read stays.
- **Folders in parallel.** Up to 8 folders are listed at once, and each folder's `.asset-tags.json` is read on the same pool. The calling thread still counts entries, reports progress and checks cancel, and issues are sorted before the catalog token, so results, progress and the token match the one-thread walk (a test scans the same tree six times and compares).
- **Measured** on a local SSD with 52,111 items: 1.05 s before, 0.35 s after. A cloud volume, where each listing and lookup can wait on the network, should gain more; not measured on OneDrive (SCAN-02).
- **Saved catalog.** Each committed scan's rows go to the app data `catalogs` folder, written after the backend lock is released and never out of commit order; removing the library deletes the file. At start-up and on a library switch the rows show at once while the scan runs, and Rescan keeps the rows on screen. They are read-only: no edit snapshot comes from the file, the UI is busy while scanning, thumbnails wait, and a failed or stopped scan clears them. Folders can be browsed meanwhile. The privacy policy names the new local file.
- **Tests.** 7 cache tests (round trip, other library or root, damaged file, write order, removal, file naming, failed write) and 8 backend tests (saved after a committed refresh, not editable after a restart, moved root, removal, unchanged refresh writes nothing, parallel determinism, cancel, unreadable root); 8 hook tests and 5 App tests.
- **Not verified:** OneDrive on macOS and Windows (SCAN-02 to 04), and how much parallel listing gains there.

## Missing-entry cleanup: file ID checks (2026-12-23)

Partial results for S1 in the [plan](design/missing-entry-cleanup-plan.md). Done before any app code. Tested on macOS (Apple Silicon) with six small files per service in a disposable `TAM-cleanup-check` folder, deleted afterwards.

| Action on this Mac | OneDrive | iCloud Drive |
|---|---|---|
| Wait 60 s after creating the file | Same ID | Same ID |
| Rename | Same ID | Same ID |
| Move to another folder | Same ID | Same ID |
| Remove the download | Same ID | Same ID |
| Move and rename while online-only | Same ID, still online-only | Same ID, still online-only |
| Download again | Same ID; modified time moved by less than 1 µs | Same ID; modified time moved by less than 1 µs |
| Another program saves by replacing the file | New ID, same path | New ID, same path |

- The small modified-time change supports comparing times to the whole second.
- **exFAT** (20 MB disk image): IDs stayed the same through a rename, a move and a remount, and a new file did not reuse a removed file's ID. This one small test does not prove that IDs last, so exFAT stays on the no-lasting-ID side.
- **Not tested:** any change made on another computer, Windows (the test PC was not reachable from this network), Dropbox and CloudMounter (not found on this Mac), and S2.

## Missing-entry cleanup: Wave 1, foundations (2026-12-23)

Tasks T1 to T4 of the [plan](design/missing-entry-cleanup-plan.md). Nothing uses the new parts yet, so the app behaves as before except that sidecar writers now wait for each other.

- **T1, write lock.** Tags, notes, bulk edit, reconnect, manual removal, rename apply and Delete take one sidecar write lock before the backend lock. Installing an update tries it too.
- **T2, file IDs.** `file_id.rs` reads the volume identity once per scan and judges each folder: lasting IDs only on local APFS or NTFS, on the library root's volume, and outside untested sync folders. On Windows, IDs come from one listing per folder.
- **T3, scan observations.** `scan_tree_observed` also returns file IDs, exact names, sidecar states and whether the scan was complete. `scan_tree_cancellable` is a wrapper with the same signature, rows, issues and token.
- **T4, sightings store.** One file per library in app data, with the rules for older scans, scans that overlap a write, copies and removed libraries. A file that exists but can't be read at that moment is an error instead of counting as empty, because replacing it would lose the saved copies.

**S3 baseline.** `refresh_library_scan_cost_benchmark`, release build, local SSD, 50,000 files in 500 folders without sidecars:

| Scan | Runs | Median |
|---|---|---|
| Before the scanner change (34aaac9) | 5 | 257.7 ms |
| After, plain scan | 10 | 254.6 ms |
| After, with observations | 10 | 254.4 ms |

The stop check in T8 repeats this with tagged items, `observe`, `plan` and the save. Its limit is 283 ms, 10% above the baseline.

**Checks.** Rust 582 + 2 tests, frontend 1481 tests, `tsc`, `pnpm build`, clippy and fmt clean. The T2 to T4 tests were written together with the code, not seen failing first. Instead, 19 rules were broken one at a time, and each break failed at least one test.

**Not verified:** Windows. `file_id.rs` and its tests type-check for Windows in a separate small crate, but the Windows lines in `backend.rs` have not been compiled and nothing has run there (T4b).

## Missing-entry cleanup: Wave 2, backend (2026-12-23)

Tasks T4b to T9 of the [plan](design/missing-entry-cleanup-plan.md). The backend is complete, but the frontend doesn't call `reconcile_missing` yet, so outside changes are remembered and planned but not written. Delete in the app does drop entries already.

- **T4b, Windows.** [Run 51285508780](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/51285508780) failed one test: Windows names a volume even for a folder that doesn't exist, so a missing root was trusted. After the fix, [run 51288563007](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/51288563007) at 7836c01 passed tests, Clippy and the installer build. T7 to T9 have not run on Windows.
- **T5 and T6, planner.** `reconcile.rs` holds the rules as pure functions.
- **T7, apply.** `reconcile_apply.rs` reads every fact again from disk before each unit's write. It is a file of its own instead of a part of `reconcile.rs`, which stays free of disk access.
- **T8, scans.** `scan_library` and `refresh_library` record each finished scan and return `reconcileInMs`. `scan_library` returns a small wrapper around `ScanResult` with the same JSON the plan describes, so `ScanResult` itself (rated CRITICAL) did not change.
- **T9, Delete.** Entries of trashed items are dropped with one write per sidecar and a saved copy. `metadataLeft` names items whose entry is still there.

**Refinements to the design:**

- `first_seen` tracks tagged paths too, as old ones.
- A new file that takes the first name of a renumbered row doesn't stop the group, if the whole group can be followed.
- When several copies share one old path, the ID decides, then the look, then the latest removal. A claim by path yields to a claim by ID or look.
- An expired copy stays while its old folder or sidecar can't be read, unless the listing shows that the item is absent.
- A name that isn't valid Unicode makes a scan incomplete.
- Path hashes use FNV-1a, because hashing every path with SHA-256 took about 9 ms per scan.

**S3 stop check.** 50,000 files, release build, 5,000 of them tagged, limit 283 ms:

| Version | Median with `observe`, `plan` and save |
|---|---|
| First version | about 380 ms, over the limit |
| After the lookup tables were built once and unchanged records left alone | 275 ms (20 runs) |

That is about 15 to 20 ms on top of the same scan without cleanup. Untagged scans measured 244 ms in the last session, faster than the 257.7 ms baseline, so against that figure the increase is 13%. Most of the rest is reading 500 sidecars, which scans did before. The first scan of a library also writes the file and took about 300 ms. Not repeated on Windows.

**Checks.** Rust 733 + 2 tests, frontend 1481 tests, `tsc`, `pnpm build`, Clippy and fmt clean. Tests were mostly written with the code, not seen failing first. Instead, single rules were broken on purpose:

- Planner: 70 breaks of the first version, 65 caught. After the speed work the 63 that still matched were repeated and 58 were caught; 26 new or adjusted ones were added and 22 caught.
- Apply, scans and Delete: 44 breaks, 40 caught.
- Each one that was not caught has a second check behind it or can't change a result.

**Not verified:** changes made on another computer, Dropbox, CloudMounter, Windows sync folders, S2, and the real Trash with this Delete (tests use a stand-in folder).

## Missing-entry cleanup: Wave 3, frontend (2026-12-23)

Tasks T10 to T12b of the [plan](design/missing-entry-cleanup-plan.md). Cleanup now runs after scans and background refreshes, and its result shows below the summary line. No real app has run it yet.

- **Windows, Wave 2.** [Run 51300297899](https://github.com/minhtrancmvn/tag-based-asset-manager/actions/runs/51300297899) at 7807ea1 passed tests, Clippy and the installer build, so T7 to T9 pass there. Wave 3 has not run on Windows.
- **T10 to T11c.** The scheduler has one timer for cleanup. The hook runs it under the rules of a background refresh, refreshes once after a change and then shows the message. Reconnect and Remove missing entry refresh once when the entry changed.
- **T12a.** The status text has its own line with one line of reserved height. Focus moves to the nearest row or card when its item goes away.
- **T12b.** Dialog texts as in the design.

**Choices the design left open:**

- Several removals or restores read "Removed the entries for 3 items, including c.stl." and "Restored tags for 3 items, including d.stl."
- Failures come before successes in the two outcomes shown. The rest reads "1 more change." or "3 more changes."
- A failure cleared by an edit or a manual scan doesn't come back while it is unchanged.
- When several folders can't be written, only the first is named.
- A partly failed Delete says "moved to Trash / Recycle Bin" once.
- A long failure message can take two or three lines and then moves the list down.

**Checks.** Rust 734 + 2 tests, frontend 1588 tests, `tsc`, `pnpm build`, Clippy and fmt clean. T11c fails when one ending is changed. Of 12 rules broken on purpose in the frontend, 9 were caught at first. Two showed missing tests, which were added and now catch them. The last one has a second check behind it.

The status line was measured in WebKit with made-up data, at 820 and 1440 pixels wide, at normal size and at half those widths with double pixel density to stand in for 200% zoom, in Workshop and Midnight. Rescan never moved, one-line texts did not move the list, and failure texts were not cut off. That check also showed the line using only 413 pixels in a wide window, which is fixed. Below 720 pixels the page scrolls sideways, as before.

**Not verified:** the real app window on macOS and Windows, and screen readers.

## Missing-entry cleanup: documentation (T13, 2026-12-23)

Updated `metadata-format.md` (automatic cleanup rules), `privacy-policy.md` (the local file and its fields, 30-day copies, automatic writes; effective date not changed, the owner sets it), `README.md`, `product-backlog.md`, `manual-test-plan.md` (CLEANUP rows, none run; TRASH-02, TRASH-04, M3-09 and M5-12a adjusted), `CLAUDE.md` and `AGENTS.md`.

Where the code is more precise than the design, the documents follow the code: an expired copy is kept, and can still be restored, while an item at its old path can take it or that folder or sidecar can't be read; if only a sidecar disappears and the file stays, the remembered details are kept for 30 days but never written back; the local file holds a path hash for every file and folder outside dot paths, tagged ones included.

No app code changed and no app tests were run for this task. The feature has still not run in the real app.

## Missing-entry cleanup: reviews (T14, 2026-12-23)

Three read-only reviews of 71ebd22 (concurrency, silent failures, production readiness) found no critical or high defect, no deadlock and no lock-order violation. Each finding was checked against the code before a fix.

**Fixed, with a test that failed first unless noted:**

- **A copied folder was taken for an interrupted move.** On drives without lasting IDs, renaming a file whose folder had been duplicated moved its tags to the duplicate at once, and nothing could bring them back. The app now notes a move before writing it, and without the file's ID it finishes only a noted move.
- **Remove missing entry could be undone** by a copy from a failed cleanup write, or by the record if the folder went away before the next scan. It now drops both.
- **A changed drive identity could turn "unsure" into a removal** after 7 days, because a missing file's ID can't be learned again. Such an entry now stays Missing until its file is seen.
- **Removed libraries could leave data behind** if the file could not be deleted, or after a crash while saving. The app deletes such leftovers at its next start, unless its settings can't be read. The sweep is tested; its call at start is not.
- **Moving many files between two folders** wrote both sidecars once per file. Now each is written once.
- **An online-only sidecar on macOS 13 and older** counted as absent, so a restore could have created a second one.
- **Mirrored Google Drive folders** named `My Drive` or `Google Drive` now count as untested, so removal waits 7 days. Other unrecognized sync folders on a local disk are still treated as local.
- **NAS recycle folders** (`#recycle`, `@Recycle`) are no longer a target.
- **Time under another file's name** no longer counts as time missing.
- **A scan whose result can't be saved** keeps a failure message that is still true and asks again after 5 minutes.
- **Cleanup no longer starts while the window is hidden.**
- **Windows:** if a folder's file IDs can't be listed, an ID that was not found counts as unknown. The planner rule and a missing folder are tested, a listing that stops halfway is not.
- **Saving the local file:** a file over 256 MiB is refused instead of written and then ignored. The replacement is flushed like a sidecar's, which has no test.

**Not a defect:** Delete on an entry whose UUID exists twice would lose its copy, but the app does not offer Delete for such rows.

**Checks.** Rust 747 + 2 tests, frontend 1589 tests, `tsc`, `pnpm build`, Clippy and fmt clean on macOS. The Windows code was not compiled here; "Windows checks" does that.

## Missing-entry cleanup: app test on macOS (T15, 2026-12-23)

"Windows checks" run 51312029049 passed at 7995c73: 725 + 2 Rust tests and the unsigned installer build. The app itself has not been run on Windows.

The app built from 7995c73 ran on one Mac with disposable libraries on local APFS, exFAT, OneDrive and iCloud Drive. Results per row, and the rows not run, are in the [manual test plan](manual-test-plan.md#missing-entry-cleanup-acceptance). No tags, notes or asset contents were lost in any run. No app code changed.

- **OneDrive can break a fast swap.** When two names are swapped at once, OneDrive renames one of the files to a conflict name, with or without the app. The app then writes nothing until the name is corrected.
- **Delete within about a second of a restore leaves the entry behind.** The app's list does not show the restored tags yet, so Delete treats the item as untagged. Automatic cleanup removes the entry later and keeps a copy. Left as it is, because no tags are lost.
- **Leftover files in app data were deleted at start.** Files of libraries no longer in the test app's settings were gone after the next start, which covers the call that T14 listed as untested.

## Three bugs from the macOS preview and pin tests (2026-12-23)

The v0.20.0 tests of PREVIEW-11 to 16 and PIN-01 to 08 on one Mac found three bugs. Each fix has a test that failed first, and each passed again in the real app on macOS.

- **Blank page for CJK PDFs without embedded fonts.** pdf.js needs Adobe's character maps for these, and none were bundled. All of them are now in the app, each as its own small script chunk loaded on first use, because the content security policy blocks the app from fetching its own files. The policy is unchanged. The letters are drawn with the computer's own fonts, so their style can differ from the original.
- **Escape after a video has played.** WebKit's player controls keep the key press, so the preview window never saw it. The window now catches Escape before the player does.
- **No message when a renamed category's pin could not be moved.** The message went to the catalog's error panel, which is hidden while the rename dialog is open and cleared when it closes. The dialog now shows it with the result.

**Not run:** Windows, where CJK text needs fonts that are installed on that computer.

## Metadata backup import (2026-12-23 and 24)

Built on `feature/backup-import` after the owner approved the [design](design/backup-import.md) and [plan](design/backup-import-plan.md). The rules are in the [metadata format](metadata-format.md#importing-a-backup).

**Proof that the tests catch the rules.** Nineteen rules in the native module were broken one at a time in a copy of the code. Three breaks went unnoticed at first: the check for any change since the preview, using a refused preview again, and a sidecar changed between the scan and the preview's own read. Each now has a test, and all nineteen are caught.

**Review.** Three review agents read the whole change: silent failures, concurrency and production readiness. None found a critical or high problem, and the concurrency review found nothing. Fixed, each with a test unless noted:

- **Items in a folder that can't be read** were listed as not in the library. They now have their own reason, and the preview names every folder it could not read completely.
- **Importing into many folders read the parent's sidecar once per folder** while the app was locked. Measured in a debug build with 1,500 folders: 27 s before, 9.6 s after, which is mostly one flushed write per sidecar. The measurement is not kept as a test.
- **A file renamed only in upper or lower case after the preview** got its entry under the old name on drives where case doesn't matter. The import now refuses and asks for a new preview.
- **Unknown fields of a lost sidecar itself**, not of its entries, were not restored.
- **Three texts:** a cut-off backup was called a file of another kind, one line did not say that a whole metadata file is skipped, and a change to other fields was called an added tag.

**Left as it is.** After all sidecars are lost, a folder that was copied outside the app can't be restored, in either copy, because both have the same UUIDs. This follows the approved rule for duplicates; the entries are listed.

**Checks at e1fa4c0.** Rust 815 + 2 tests, frontend 1649 tests, `tsc`, `pnpm build`, Clippy and fmt clean on macOS. The Windows code was not compiled here; "Windows checks" does that.

**App test on macOS.** IMPORT-01 to 10 pass with disposable libraries, apart from the parts listed as not run in the [manual test plan](manual-test-plan.md#backup-import-acceptance). Asset hashes were equal at the end of the runs that compared them. No app code changed after the test.

## More previews and remembered layout (2026-12-24)

Built on `feature/preview-and-layout` after the owner approved the [design](design/preview-extensions.md). Each part is its own commit.

**Checks outside the test suites.**

- The PDF viewer ran in a macOS web view and in Chrome under the app's own security policy: search, selection, links and passwords worked.
- MKV samples made with FFmpeg (H.264 with AAC and MP3, H.265 with AC-3, one without sound) were indexed. FFmpeg decoded the same pictures, bit for bit, from the MKV and from the index plus file, and the sound packets were identical. All four played, sought and showed added subtitles in a macOS web view.
- That run found that macOS plays no MP3 sound from an MP4 with the usual label, which the index now avoids.

**App test on macOS.** Most of PREVIEW-17 to 24 and LAYOUT-01 to 03 pass in a debug build with a disposable library; the [manual test plan](manual-test-plan.md#more-previews-acceptance) lists what was not run. One problem was found and fixed, with a test that failed first: after a refused PDF password the field had lost focus.

**Not run.** Windows, and a real `.ppt` file.

## Accented names on exFAT and FAT drives (2026-12-24)

On macOS, an item with an accented name on an exFAT or FAT drive could not be tagged ("Path component changed or escaped approved library"), a folder with such a name was not scanned ("Directory path changed; not scanned"), and tags saved under that name elsewhere did not match.

- Cause: macOS lists these names decomposed but resolves a path to the stored form, and the path check compares the two exactly.
- Fix: the scan and the backup import's last check take the stored form when a listed name is decomposed (`stored_name`). The path check itself is unchanged.
- Checked on exFAT and FAT32 disk images with two tests that failed without the fix. They need such a drive, so they are ignored by default: `TAM_OTHER_VOLUME=/Volumes/X cargo test --lib exfat_drive -- --ignored`. In the app on exFAT, tagging an accented file, a folder and a file inside it works.
- Found here and fixed separately: exporting a metadata backup onto an exFAT or FAT drive failed with "Could not publish new backup: Operation not supported", because the last step used a hard link, which these drives don't have. It now uses the same never-replace rename as Rename and move.

## Rename and move files (2026-12-24)

Design and plan: `docs/design/rename-move.md`, `docs/design/rename-move-plan.md`.

- Rename (menu and F2) and Move to… (menu and selection bar) for files and folders inside one library. Tags and notes go with the item and nothing is ever replaced.
- Missing-entry cleanup can now finish a noted move of a folder or an empty file; before, such a half-finished move could not be repaired.
- The Move dialog shows the folders as a tree under one search field, marks the chosen folder and names it beside the buttons.
- Three reviews (silent failures, concurrency, senior) found no critical and two high problems. All findings were fixed with tests, except that items hidden after a move stay selected (as designed) and that the fallback for drives without a never-replace rename is covered only by a test that is ignored by default.
- Automated: 893 + 2 Rust tests, 1,813 frontend tests, clippy, rustfmt and the type check pass.
- In the real app on macOS: MOVE-01 to MOVE-13, see `docs/manual-test-plan.md`. On Windows (2026-12-25): MOVE-01 to MOVE-11 and MOVE-14.

## Plain folder paths on Windows (2026-12-25)

On Windows the app showed library folders as `\\?\C:\…`, and **Copy full path** copied that form.

- Cause: the system returns this form when the app resolves a folder, and the app stores and compares it.
- Fix: the prefix is dropped where a path is sent to the interface or copied (`shown_path.rs`), for drives and for network shares (`\\server\share`). Stored settings and every path check keep the old form, so existing libraries need no change.
- Three tests failed without the fix. Not yet run in the app on Windows.

## Four small bugs (2026-12-25)

- **Accented names in search.** The search compared a typed `é` with the two-character form that macOS can store, so it missed such names. Both sides are now compared in one form.
- **Mac helper files.** macOS writes a file such as `._photo.jpg` beside an item on drives that can't hold its extra attributes (exFAT, FAT). The scan now leaves these files out, on every drive and also on Windows. Folders with such a name are still listed. A tag that was put on one stays in its `.asset-tags.json`.
- **Damaged saved search.** One that could not be read, or that came from a newer version, made the app refuse the whole settings file. Now only that search is not shown. Later saves write it back unchanged, and removing its library removes it. The app does not say that a search is hidden.
- **Delete.** When nothing moved, the dialog now says so. It keeps saying that items may be in the Trash when some moved or when the app can't be sure (`TrashResult.maybeMoved`).

Automated tests only; not run in the app.

## New folder and dragging (2026-12-25)

Design: `docs/design/new-folder-and-drag.md`. Built on `feature/new-folder-drag`.

- **New folder.** A button above the list and the native command `create_folder`. It takes the parent's row ID and one name, writes no sidecar and never replaces anything. The new row is selected and focused.
- **Dragging.** Rows, cards or a selection can be dropped on a folder, a part of the folder path or the Up button. The drop opens the Move dialog with the folder chosen, because a move has no undo. It uses pointer events, so the configuration, the CSP and the capabilities are unchanged.

Checks: Rust 906 + 2 and frontend 1,867 tests, clippy, format and type check pass. A script drove the page with a real mouse in WebKit and Chromium against a made-up library. MOVE-15 to MOVE-20 pass in the real app on one Mac; not run on Windows.

## Undo for rename and move (2026-12-25)

Design: `docs/design/undo-move.md`. Built on `feature/undo-move`; no native change.

- The line below the list names the latest rename or move and has an Undo button. Cmd+Z or Ctrl+Z does the same while the line is shown. Undo runs the existing move or rename the other way, after the page checked that the same items are still there.
- Not offered when tags stayed behind or when the items came from several folders. Not kept after the app closes.

Checks: Rust 906 + 2 and frontend 1,892 tests, format and type check pass. MOVE-21 to MOVE-25 were run in the real app on one Mac, except the library switch, which only an automated test covers; not run on Windows.

## Subtitles that go along with their video (2026-12-25)

Design: `docs/design/move-subtitles.md`. Built on `feature/move-subtitles`.

- Renaming or moving a video takes along the `.srt` and `.vtt` files that the player finds for it. Both dialogs name them beside a checkbox, which is on at first. Undo takes them back together with the video.
- `rename_asset` takes the subtitles' row IDs and checks each against the player's name rule. A move uses the existing command.
- A file that another video in the folder uses stays. The page's old warning used a looser name rule than the player; both now share one, pinned by `fixtures/subtitle-names.json`.

Checks: Rust 911 + 2 and frontend 1,905 tests, clippy, format and type check pass. MOVE-26 to MOVE-28 pass in the real app on one Mac; not run on Windows.

## Undo for tag edits (2026-12-25)

Design: `docs/design/undo-tags.md`. Built on `feature/undo-tags`.

- The line below the list now also names the latest tag edit, on one item or in bulk, and Undo takes it back. Each item gets back only what the edit changed on it, so a tag it had before, or one that arrived from another computer since, stays.
- There is one offer for renames, moves and tag edits: the latest action counts. A tag rename ends the offer for a tag edit.
- The new native command `change_tags` takes separate lists of tags for each item and shares its code with the bulk edit: everything is checked before the first write, and each sidecar is written once.

Checks: Rust 915 + 2 and frontend 1,927 tests, clippy, format and type check pass. MOVE-29 to MOVE-32 pass in the real app on one Mac; not run on Windows.

## Rename several items at once (2026-12-26)

Design: `docs/design/batch-rename.md`. Built on `feature/batch-rename`.

- A selection can be renamed in one step by one rule: replace text, add text, or number. The dialog lists every old and new name, and a problem with one of them keeps the button off.
- The native command `rename_assets` replaces `rename_asset`. It checks every item before the first rename, looks names up instead of comparing every pair, and writes the sidecar once. 2,000 tagged files take about a second in a debug build on one Mac's internal disk.
- Undo remembers the old name of each item, subtitles included.

Checks: Rust 919 + 2 and frontend 1,948 tests, clippy, format and type check pass. MOVE-33 to MOVE-36 pass in the real app on one Mac; not run on Windows.

## New folder inside the Move dialog (2026-12-26)

Design: `docs/design/move-new-folder.md`. Built on `feature/move-new-folder`.

- **New folder** beside "Find a folder" makes a folder where the items are now or in the folder chosen in the list, and chooses it. The move stays a second step, and the selection behind the dialog is kept.
- It uses the existing `create_folder`; native code is unchanged.

Checks: frontend 1,962 and Rust 919 + 2 tests, clippy, format and type check pass. MOVE-37 and MOVE-38 pass in the real app on one Mac; not run on Windows.

## Undo for Delete (2026-12-26)

Design: `docs/design/undo-delete.md`. Built on `feature/undo-delete`.

- The line below the list now also names the latest Delete, and Undo brings the items back from the Trash with their tags, notes and unknown fields. Nothing is replaced, and nothing changes if one item can't go back.
- The app makes the system's Trash call itself, because the `trash` crate doesn't say where an item landed. When Finder has to do it, the place is unknown and Undo isn't offered.
- One automated test sends a throwaway file and folder through the real Trash and back. The same test covers the Recycle Bin and passes on GitHub's Windows computer.

Checks: Rust 932 + 2 and frontend 1,972 tests, clippy, format and type check pass. MOVE-39 to MOVE-44 pass in the real app on one Mac; not run on Windows.

## Undo for tag rename (2026-12-26)

Design: `docs/design/undo-rename-tag.md`. Built on `feature/undo-rename`.

- The line below the list now also names the latest tag rename, and Undo gives each item back exactly what the rename changed on it. Items that had the new name before keep it. Saved searches, the current filter and the pin follow, unless they were changed since.
- Items that are gone, Missing, blocked or replaced are left out and listed. A rename that stopped halfway can be undone, too, and its notice goes away.
- No new native command. The shared tag writer now reads each sidecar once per run instead of once per item: undoing a rename on 4,000 items in one folder took 0.3 s on disk in a debug build. Before, the same number of changes took 21 s in an optimized build.

Checks: Rust 934 + 2 and frontend 2,006 tests, clippy, format and type check pass. MOVE-45 to MOVE-49 pass in the real app on one Mac; not run on Windows.

## Undo for notes edits (2026-12-26)

Design: `docs/design/undo-notes.md`. Built on `feature/undo-notes`.

- The line below the list now also names the latest saved notes edit, and Undo brings the old text back exactly. If the notes were changed again since, it refuses. No native change: it uses the existing `edit_notes`.
- Fixed: typed, unsaved notes were discarded without a message when the tags of the same item changed. They now stay, and the notes field says so when the saved notes changed, too.

Checks: Rust 934 + 2 and frontend 2,026 tests, clippy, format and type check pass. MOVE-50 to MOVE-53 pass in the real app on one Mac; not run on Windows.

## Undo for backup import (2026-12-26)

Design: `docs/design/undo-import.md`. Built on `feature/undo-import`.

- The line below the list now also names the latest backup import, and Undo gives each item back exactly the entry it had, unknown fields included. Entries the import added are removed again, and cleanup doesn't bring them back.
- An entry that changed since the import is left as it is and listed. After a failed write Undo can be tried again for the rest.
- New native command `undo_backup_import`. The old entries stay in the app's memory only.

Checks: Rust 943 + 2 and frontend 2,039 tests, clippy, format and type check pass. MOVE-54 to MOVE-58 pass in the real app on one Mac; not run on Windows.

## Saved searches and pinned categories in the backup (2026-12-26)

Design: `docs/design/backup-settings.md`. Built on `feature/backup-settings`.

- The JSON backup now also holds the saved searches and pinned categories of the exported library. The backup version stays 1; older versions of the app ignore the new fields.
- The import adds missing ones and never deletes any. A saved search with the same name keeps its filters with Keep and add and gets those in the backup with Replace. The preview lists all of it, and an import may consist of these alone.
- They are saved in one settings write after all metadata files. If either part fails, the result says that they are missing, and importing again finishes the job.
- Undo takes them back too, except a search that was changed since the import.
- The privacy policy now says what a backup contains.

Checks: Rust 956 + 2 and frontend 2,049 tests, clippy, format and type check pass. MOVE-59 to MOVE-63 pass in the real app on one Mac; not run on Windows.

## Restoring selected items from a backup (2026-12-26)

Design: `docs/design/restore-selected.md`. Built on `feature/restore-selected`.

- The row menu has "Restore from backup…" for one item or the whole selection. It opens the import dialog limited to these items; a folder includes everything in it.
- Replace is preselected here. Items the backup doesn't know are listed and stay as they are. Saved searches and pinned categories are never touched.
- Items are matched as in an import, so a file renamed since the backup gets its old tags under its new name. Undo works as after an import.
- No new command: the preview takes the chosen row IDs, and writing and Undo are unchanged.

Checks: Rust 968 + 2 and frontend 2,057 tests, clippy, format and type check pass. MOVE-64 to MOVE-68 pass in the real app on one Mac; not run on Windows.

## App test on Windows (2026-12-26)

The features from v0.25.0 to restoring selected items were run in the app on one Windows 11 PC: new folder, dragging, Undo for all edits, subtitles, batch rename, New folder in the Move dialog, backup import and restore. Everything that was run passes; the [manual test plan](manual-test-plan.md#rename-and-move-acceptance) lists the cases and what was not tried.

One fault found and fixed: Undo right after a file was deleted outside the app showed a technical message, and trying again didn't help until the list was refreshed. Nothing was lost. The code is shared, so a native test shows the same on macOS. `prepare_tag_target_with` now answers "Asset changed since scan; rescan before editing" for an item that is gone, which is on the list of messages that make the page read the list again. Rust 969 + 2 tests, frontend 2,058 tests, clippy, format and type checks pass. In the running app on macOS, Undo for a tag edit on a file that was just deleted says so and updates the list. Delete had the same fault and got the same answer afterwards (`validate_delete_target`), for an item that is gone before the run starts and for one that disappears during it; a native test covers both, and the first case passes in the running app on macOS.

## Thumbnails for MKV videos (2026-12-26)

Design: `docs/design/mkv-thumbnails.md`. Built on `feature/mkv-thumbnails`.

- MKV cards show a frame like other videos. On macOS the app builds an MP4 index of only the first two seconds of the picture, so a 1.17 GB film needed a read of 2.4 MB in the prototype. On Windows the web view gets the file as it is.
- Sound is left out of that index, so a film whose sound can't be played, such as DTS, still gets a picture.
- The index for playing is unchanged.

Checks: Rust 974 + 2 and frontend 2,058 tests, clippy, format and type check pass. CARDS-07 passes in the real app on one Mac and, on 2026-12-27, on one Windows 11 PC.

## Thumbnails for films that start black (2026-12-27)

Design: `docs/design/dark-thumbnails.md`. Built on `feature/dark-thumbnails`.

- When the frame at one second is dark, the card shows a frame from 10%, 25% or 50% of the video, whichever is the first that isn't dark, or else the brightest of the four. White titles on black count as dark. Other videos keep the picture they had.
- On macOS the short index of an MKV also gets one key frame for each of these places, found through the file's own table of key frames. A 1.2 GB film needed a read of 1.1 MB in the prototype. Without that table the card may stay black.
- A video that doesn't state its length keeps the card it had.

Checks: Rust 979 + 2 and frontend 2,063 tests, clippy, format and type check pass. CARDS-08 passes in the real app on one Mac and one Windows 11 PC, with made-up videos.

## Subtitles stored inside MKV files (2026-12-27)

Design: `docs/design/mkv-subtitles.md`. Built on `feature/mkv-subtitles`.

- The player's Subtitles list also shows the SubRip, ASS, SSA and WebVTT subtitles inside an MKV, named by language and title. A track is read only when it is chosen, through the file's table of positions or else by one pass over the file, which above 1 GiB waits for a button.
- Subtitles stored as pictures and encrypted ones are only counted. Colours, fonts and positions are left out.
- Nothing in the content security policy changed, and nothing is written to disk.

Checks: Rust 991 + 2 and frontend 2,074 tests, clippy, format and type check pass. PREVIEW-26 passes in the real app on one Mac and one Windows 11 PC, with made-up films. The Windows run found that WebView2 keeps the times in the file, so the subtitles are moved to the film's first picture or sound only on macOS.

## Choosing the sound track of a video (2026-12-27)

Design: `docs/design/sound-tracks.md`. Built on `feature/sound-tracks`.

- A video with two or more sound tracks gets a Sound list under the player, named by title and language. It starts with the track the file marks as default, on macOS and Windows alike.
- The app changes a few bytes on the way to the player, so that the player finds only the chosen track. The file on disk is never changed. A switch loads the video again at the same moment, speed and volume, with its subtitles.
- On macOS the index of an MKV now holds every sound track that plays, so a switch doesn't read the film again.
- Tracks this computer can't play, such as DTS, are named and left out.

Checks: Rust 1,002 + 2 and frontend 2,080 tests, clippy, format and type check pass. PREVIEW-27 passes in the real app on one Mac and one Windows 11 PC, with made-up films.

## Keeping thumbnails after the app is closed (2026-12-27)

Design: `docs/design/keep-thumbnails.md`. Built on `feature/keep-thumbnails`.

- The pictures on the cards are kept in the app's cache folder and are there at once after the next start, also while the first scan runs. Nothing is written into a library.
- A picture is found only for the same file with the same size and time. A complete scan removes the pictures of files that were deleted, moved, renamed or changed, and removing a library removes all of its pictures. All together they take at most about 500 MB.
- The privacy policy says that these pictures are stored.

Checks: Rust 1,016 + 2 and frontend 2,090 tests, clippy, format and type check pass. CARDS-09 passes in the real app on one Mac and one Windows 11 PC, with made-up files.

## Deleting a video's subtitles with it (2026-12-28)

Design: `docs/design/delete-subtitles.md`. Built on `feature/delete-subtitles`.

- The Delete dialog of a video lists its subtitle files and takes them along, unless the checkbox is turned off. They are the same files as for Rename and Move; one that another video uses stays.
- Undo brings the video and its subtitles back in one step.
- Only the page changed. The native Delete already takes several items.

Checks: Rust 1,017 + 2 and frontend 2,108 tests, clippy, format and type check pass. MOVE-69 to MOVE-71 pass in the real app on one Mac. The app was not tried on Windows.

## Remembering the sound and subtitle language (2026-12-28)

Design: `docs/design/remember-language.md`. Built on `feature/remember-language`.

- The language last chosen in the Sound and Subtitles lists is used for the next videos, in every library and after a restart. Off, or the film's own default sound, ends it.
- It is kept in `player.json` in the app's data folder. `app_data_file.rs` now holds the reading and writing that `layout_prefs.rs` had for itself.
- Remembered subtitles inside an MKV are read only when the video is first played.

Checks: Rust 1,020 + 2 and frontend 2,153 tests, clippy, format and type check pass. PREVIEW-28 passes in the real app on one Mac. The app was not tried on Windows.

## Continuing a film where it stopped (2026-12-28)

Design: `docs/design/continue-film.md`. Built on `feature/continue-film`.

- A video of 5 minutes or longer opens 5 seconds before the place where it stopped, paused, with a button to start from the beginning. This also works after a restart, a rename or a move.
- The places of the last 200 films are kept in `watch-places.json` in the app's data folder, without names or paths.
- The preview window pauses the details panel when it opens, and the panel follows when it closes.
- Found and not fixed: on macOS a WebM over 4 MiB stops early, because WebKit takes the first part it gets for the whole file.

Checks: Rust 1,027 + 2 and frontend 2,173 tests, clippy, format and type check pass. PREVIEW-29 passes in the real app on one Mac, apart from the older WebM bug. The app was not tried on Windows.

## WebM videos that stopped early on macOS (2026-12-28)

Built on `fix/webm-stops-early`.

- Cause: for a WebM, WebKit sends its last request without a range and takes the answer for the whole file. The app sent the first 4 MiB, so the video ended there.
- A WebM being played is now sent whole for that request, on macOS only and up to 256 MB. Playing one takes four to five times its size in memory for a moment.
- A larger one still plays its beginning, and the player says so.
- On macOS, selecting a WebM now reads the whole file. In a cloud folder that downloads it, as for an MKV.

Checks: Rust 1,029 + 2 and frontend 2,174 tests, clippy, format and type check pass. PREVIEW-30 passes in the real app on one Mac. The app was not tried on Windows.

## Subtitles stored inside MP4 and MOV files (2026-12-28)

Design: `docs/design/mp4-subtitles.md`. Built on `feature/mp4-subtitles`.

- The player's Subtitles list also shows the text subtitles inside an MP4, M4V or MOV, named by language and title. The remembered language works for them.
- Only the track's tables and lines are read, never the whole film, so there is no question about large files.
- On macOS the listed tracks are hidden from the player on the way, because its own menu would show them a second time. The file on disk stays as it is.

Checks: Rust 1,042 + 2 and frontend 2,174 tests, clippy, format and type check pass. PREVIEW-31 passes in the real app on one Mac. The app was not tried on Windows.

## `.ass` and `.ssa` subtitle files beside a video (2026-12-28)

Design: `docs/design/ass-subtitles.md`. Built on `feature/ass-subtitles`.

- The player's Subtitles list also offers `.ass` and `.ssa` files under the video's name, with bold, italic and underline. Two files that would have the same name in the list also say their format.
- Rename, Move and Delete take these files along with the video.
- `.srt` and `.vtt` files stay first for the same language, so a remembered language starts with the same file as before.

Checks: Rust 1,047 + 2 and frontend 2,176 tests, clippy, format and type check pass. PREVIEW-32 passes in the real app on one Mac. The app was not tried on Windows.

## How far a film was watched, on the cards (2026-12-28)

Design: `docs/design/card-progress.md`. Built on `feature/card-progress`, without native changes.

- A film that was stopped somewhere has a bar along the bottom of its card's picture, a tooltip with the time, and a text for screen readers. The bar follows the player.
- **Forget where it stopped** in the right-click menu removes the place of one film or of all selected ones. A paused player that shows the film goes to the beginning.
- The bar uses the accent colour mixed half with white, because the pure accent of the light themes could hardly be seen over light pictures.

Checks: Rust 1,047 + 2 and frontend 2,196 tests, clippy, format and type check pass. PREVIEW-33 passes in the real app on one Mac. The app was not tried on Windows.

## Searching the whole library (2026-12-28)

Design: `docs/design/library-search.md`. Built on `feature/library-search`, without a new native command; `layout.json` got one more field.

- A search, a tag, Untagged, Needs attention and a kind now cover the open folder and everything below it, and so do the tags in the sidebar, their counts and the scan issues. The switch **Subfolders too** / **This folder only** beside the search box is remembered.
- Results say which folder they are in, and **Show in its folder** opens it.
- A folder that holds some of the chosen items already can now be chosen in the Move dialog; the others move. Rename, Move and Delete say why they are off for results from several folders or for a folder together with its contents.
- Sorting uses one reused comparer and happens before filtering, so typing never sorts again.

Checks: Rust 1,048 + 2 and frontend 2,215 tests, clippy, format and type check pass. SEARCH-01 to SEARCH-03 pass in the real app on one Mac for what was run; the test plan names what was only checked by automated tests. The app was not tried on Windows.

## Finding duplicates (2026-12-28)

Design: `docs/design/find-duplicates.md`. Built on `feature/find-duplicates`, with the new native command `find_duplicates`; no new package and no change to the tag files.

- **Find duplicates** in the sidebar compares the contents of files that share a size, in the whole library or in the open folder and below, with progress and Stop. The beginnings are compared first, then the whole files.
- Nothing is chosen ahead. **Choose all but one** keeps a copy with tags or notes, then the oldest, then the one with the shortest path. One copy of every group always stays.
- `delete_assets` takes the staying copies too and refuses the whole Delete when one of them is gone or changed.
- Sizes from 1 GB on are now shown in GB everywhere in the app.
- Files only in the cloud are never read; the test for them now also works on Windows.

Checks: Rust 1,063 + 2 and frontend 2,245 tests, clippy, format and type check pass. DUPLICATES-01 to DUPLICATES-03 pass in the real app on one Mac for what was run. The app was not tried on Windows.

## Keeping tags when deleting duplicates (2026-12-28)

Design: `docs/design/keep-duplicate-tags.md`. Built on `feature/keep-duplicate-tags`, without native code.

- In **Find duplicates**, tags that only the deleted copies have are added to the copy that stays. Each group has a checkbox for it, checked at the start.
- The tags are written before the Delete. If that fails, nothing is deleted.
- One Undo brings the files back and then removes the added tags. They stay while a file is still in the Trash or came back without its own tags.

Checks: Rust 1,063 + 2 and frontend 2,268 tests, clippy, format and type check pass. DUPLICATES-04 passes in the real app on one Mac. The app was not tried on Windows.

## Card pictures for STEP files (2026-12-28)

Design: `docs/design/step-thumbnails.md`. Built on `feature/step-thumbnails`, without a new command or package.

- STEP files show their model on the cards, also in a folder's small pictures. The pictures are kept like all others.
- They are read by the existing helper process, one at a time and in a queue of their own, so a slow file holds up no other kind of card. A card gives up after 15 seconds and skips files over 64 MiB; the details panel keeps its limits.
- Measured before building: 205 files from the FreeCAD parts library, 90% within 0.3 seconds, the slowest 8.4 seconds, at most 813 MB of memory for a file of 52 MB.

Checks: Rust 1,065 + 2 and frontend 2,271 tests, clippy, format and type check pass. CARDS-10 passes in the real app on one Mac. The app was not tried on Windows.

## Tags in card view (2026-12-28)

Asked for by the owner. Built on `feature/card-tags`, without native code.

- Tags could only be edited in the list. Each card now has **Add tag**, or a plus sign beside its tags, which opens a small box with the list's tag editor.
- **Edit tags…** is in the right-click menu of the list and the cards. For several selected items it opens the bulk dialog.
- **Edit tags** in the details panel opens the same box and is the way in with the keyboard.

Checks: frontend 2,286 tests and the type check pass; no Rust file changed. CARDS-11 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Searching in notes (2026-12-28)

Design: `docs/design/notes-search.md`. Built on `feature/notes-search`, without native code.

- The search box looks in names and notes, and each word may be in either. Saved searches with text do the same.
- An item found through its notes shows that place, after the name in the list and in place of the type and size on a card.
- The offer to shorten saved searches with folder paths appears only when their text is found nowhere in the library, because notes can hold a slash.

Checks: frontend 2,296 tests and the type check pass; no Rust file changed. SEARCH-04 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Finding copies of one file (2026-12-29)

Design: `docs/design/find-copies.md`. Built on `feature/find-copies` with the command and dialog of Find duplicates.

- **Find copies…** in the right-click menu of a file searches the whole library for files with the same contents. Only files of the same size are read, and each is compared with the chosen file only.
- The chosen file comes first, and **Choose all others** keeps it. Delete, keeping tags and Undo work as in Find duplicates.
- When the chosen file itself can't be compared, the dialog says why instead of "No copies".

Checks: Rust 1,071 + 2 and frontend 2,310 tests, clippy, format and type check pass. DUPLICATES-05 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Adding notes to several items (2026-12-29)

Design: `docs/design/bulk-notes.md`. Built on `feature/bulk-notes`.

- **Add notes to N items…** in the right-click menu of a selection and **Add notes…** in the bar above the list add one text below the notes of every selected item. Items that never had metadata get it, and items that already have the text are skipped.
- The new command `change_notes` shares its checks and its single write for each sidecar with the bulk tag edit. After a stop halfway the dialog stays open and a second try finishes the rest.
- One Undo takes back everything the dialog saved.
- The bar above the list wraps in a narrow window. With the new button, **Delete selected** would otherwise have been cut off.

Checks: Rust 1,075 + 2 and frontend 2,329 tests, clippy, format and type check pass. NOTES-01 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Opening files with a chosen program (2026-12-29)

Design: `docs/design/open-with.md`. Built on `feature/open-with`.

- **Open with** in the right-click menu of a file, in List and Cards, unfolds the programs the system knows for the file type. Several files go to one program at once, and then only programs that fit all of them are listed.
- **Choose another program…** opens the system's file window. The last five programs of each file type are kept in `programs.json` in the app's data folder and come first.
- The page works with row IDs and random program IDs only. Programs inside a library are neither listed nor started.

Checks: Rust 1,089 + 2 and frontend 2,338 tests, clippy, format and type check pass. The Windows part was type-checked on the Mac against the `windows` package; its own tests run only in the Windows checks. OPEN-WITH-01 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Notes for an item without a tag (2026-12-29)

Design: `docs/design/notes-without-tag.md`. Built on `feature/notes-without-tag`.

- The details panel offers **Add notes** for every file and folder that can be edited, also without a tag. The first notes create the entry, as a first tag does. Saving an empty text there writes nothing.
- `edit_notes` no longer refuses an item without an entry. No other native change.
- Typed notes stay when the item gets its first tag, and are dropped when another item takes its place.

Checks: Rust 1,091 + 2 and frontend 2,343 tests, clippy, format and type check pass. NOTES-02 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Moving items to another library (2026-12-30)

Design: `docs/design/move-library.md`. Built on `feature/move-library`.

- **Move to…** has a **Library** field when the app has more than one library. The other library's folders are read when it is chosen.
- On the same drive the items are renamed. On another drive they are copied, compared byte by byte, and the originals go to the Trash. Copying shows progress and can be stopped.
- The tags are written in the destination first, so no step leaves an item without its tags. Undo works for both cases.

Checks: Rust 1,111 + 2 and frontend 2,368 tests, clippy, format and type check pass. The native test against a real second drive passes on APFS, exFAT and FAT disk images. The Windows code was type-checked on the Mac; its tests run only in the Windows checks. MOVE-LIBRARY-01 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Pictures in Find duplicates (2026-12-30)

Design: `docs/design/duplicate-pictures.md`. Built on `feature/duplicate-pictures`.

- Each group in **Find duplicates** has one picture, because its copies are identical. **Find copies…** has the same picture above its list. Files without one show their type icon.
- The pictures come from the cards: kept ones first, with the same limits, and only for the groups on the page. No native change.

Checks: Rust 1,111 + 2 tests pass (13 ignored), frontend 2,372 tests pass, clippy, format check and type check clean. DUPLICATES-06 passes in the real app on one Mac for what was run. The app was not tried on Windows.

## Dragging files out of the app (2026-12-30)

Design: `docs/design/drag-out.md`. Built on `feature/drag-out`.

- A drag of rows or cards becomes a drag of the system once the pointer leaves the window. Other programs get the files as if they came from Finder.
- Only copying is allowed, so nothing changes in the library. The page sends row IDs only, and one missing or changed item stops the whole drag.
- The trial on macOS found that the web view missed the release of the button after a drop, so the next press marked text. The app now passes it on.
- Dragging out is off on Windows until a real drag was tried there: `SYSTEM_DRAGS` in `drag_out.rs` and `systemDrags` in `src/systemDrag.ts`. Dragging onto a folder in the app stays as it was on both systems.

Checks: Rust 1,115 + 2 and frontend 2,375 tests, clippy, format and type check pass; one page test ran into its time limit while the Mac was very busy and passed when run again. The Windows code was type-checked on the Mac; it has not run on Windows. DRAG-OUT-01 passes in the real app on one Mac for what was run.

## Dragging files into the app (2026-12-30)

Design: `docs/design/drag-in.md`. Built on `feature/drag-in`.

- Files and folders dragged from Finder can be dropped on a folder, a card, the folder path or anywhere in the list. **Add to library** shows what will be added, new names and what can't be, and copies only after a confirmation.
- The copies are made in a hidden folder, compared byte by byte, and put in place without replacing anything. A long copy shows progress and can be stopped. The originals are only read.
- The new items are selected afterwards. Undo puts them in the Trash, unless one was changed since.
- It is off on Windows until it was tried there. Files dragged out of the app and dropped back on it are ignored.
- A drop brings the app's window to the front. Before, the first click in the dialog did nothing, which the test together with dragging out found.

Checks, with dragging out merged in: Rust 1,134 + 2 tests pass (13 ignored), frontend 2,415 tests pass, clippy, format check and type check clean. The Windows code was type-checked on the Mac. DRAG-IN-01 passes in the real app on one Mac for what was run. Nothing was tried on Windows.

## Add files button (2026-12-31)

Design: `docs/design/add-files.md`. Built on `feature/add-files`.

- **Add…** above the list opens a menu with **Files…** and **Folders…**. The chosen items go through the same **Add to library** dialog as dropped ones, into the open folder.
- It is on for Windows too, because it needs no drag. The system's window belongs to the native side, so the page still gets no path.
- Up to four sets of chosen or dropped items wait at once, so a drag across the window no longer takes away what an open dialog is about to add.

Checks: Rust 1,137 + 2 tests pass (13 ignored), frontend 2,421 tests pass, clippy, format check and type check clean. The Windows code was type-checked on the Mac. ADD-FILES-01 passes in the real app on one Mac for what was run. Nothing was tried on Windows.

## Copying files with Cmd/Ctrl+C (2026-12-31)

Design: `docs/design/copy-files.md`. Built on `feature/copy-files`.

- Cmd/Ctrl+C, or **Copy** in the row menu, puts the selected files and folders on the system's clipboard, to paste them in Finder, File Explorer or another program. Text in fields and marked text are copied as before.
- Always a copy, never a cut. One missing or changed item stops the whole copy, and the clipboard then stays as it was.
- It is on for Windows too. A test in the Windows checks puts files on the real clipboard and reads them back.

Checks: Rust 1,141 + 2 tests pass (13 ignored), frontend 2,430 tests pass, clippy, format check and type check clean. The Windows code was type-checked on the Mac. COPY-FILES-01 passes in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Pasting files with Cmd/Ctrl+V (2026-12-31)

Design: `docs/design/paste-files.md`. Built on `feature/paste-files`.

- Cmd/Ctrl+V, or **Paste** in the **Add…** menu, takes files and folders copied in Finder, File Explorer or another program and opens the **Add to library** dialog for the open folder. Text fields get text as before.
- Always a copy, also of cut files. Files already in a library of the app are refused with the hint to use **Move to…**.
- It is on for Windows too. A test in the Windows checks reads files back from the real clipboard.
- Fixed on the way: closing the **Add to library** dialog gives the focus back to where it was.

Checks: Rust 1,146 + 2 tests pass (13 ignored), frontend 2,437 tests pass, clippy, format check and type check clean. The Windows code was type-checked on the Mac. PASTE-FILES-01 passes in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Unpacking ZIP files when adding them (2027-01-01)

Design: `docs/design/unpack-zip.md`. Built on `feature/unpack-zip`.

- The **Add to library** dialog has a checkbox **Unpack ZIP files** when a ZIP is among the items. It is on, and the list shows what each ZIP becomes.
- One folder or file in a ZIP keeps its name; several items go into a folder named like the ZIP. Helper files of macOS and Windows stay out.
- A ZIP that is protected with a password, damaged or unsafe to unpack is added as a file, with the reason.
- Files are unpacked into the hidden working folder and get their names at the end. Each one is read again and compared with its checksum. Files from the internet stay marked as such.
- Writing many small files was slow at first (3,000 files in 11 seconds), because each one waited for the drive to empty its own memory. On macOS it now takes 1.3 seconds.

Checks: Rust 1,162 + 2 tests pass (13 ignored), frontend 2,441 tests pass, clippy, format check and type check clean. The Windows code was type-checked on the Mac. UNPACK-ZIP-01 passes in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Unpacking ZIP files that are already in the library (2027-01-01)

Design: `docs/design/unpack-in-library.md`. Built on `feature/unpack-in-library`.

- **Unpack…** in the row menu unpacks one or several ZIP files of one folder beside themselves. The ZIP files stay.
- The unpacked item gets the tags and notes of its ZIP, unless that is turned off. Tags and notes it brings along stay.
- It uses the dialog, the checks and the Undo of adding files.

Checks: Rust 1,165 + 2 tests pass (13 ignored), frontend 2,457 tests pass, clippy, format check and type check clean. The Windows code was type-checked on the Mac. UNPACK-IN-LIBRARY-01 passes in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Tags while adding items (2027-01-01)

Design: `docs/design/add-with-tags.md`. Built on `feature/add-with-tags`. Only the page changed.

- The dialogs **Add to library** and **Unpack ZIP files** have a box **Tags for the new items**, with the suggestions of the other tag boxes.
- Every new item gets the tags. They join those an item brings along or gets from its ZIP, in one write.
- If they can't be saved, the items stay and the dialog says why.

Checks: Rust 1,165 + 2 tests pass (13 ignored), frontend 2,465 tests pass, clippy, format check and type check clean. ADD-WITH-TAGS-01 passes in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## New folder in another library (2027-01-01)

Design: `docs/design/new-folder-other-library.md`. Built on `feature/new-folder-other-library`.

- **New folder** in the Move dialog also works when another library is chosen. The folder is made in the one chosen in the list or in the library folder, and is then the chosen destination.
- The new command `create_move_folder` adds the folder to the list that is already read, so the other library is not scanned again. It shares its checks with `create_folder`.
- A refusal keeps the typed name and offers **Read again**.
- The README no longer says that items can't be moved to another library.

Checks: Rust 1,168 + 2 tests pass (13 ignored), frontend 2,475 tests pass, clippy, format check and type check clean. MOVE-LIBRARY-02 passes in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Everyday use: keys, folders and the preview window (2027-01-01)

Design: `docs/design/quality-of-life.md`. Built on `feature/quality-of-life`. The owner asked for improvements of everyday use and left the choice open.

- The preview window goes to the previous and next file with the arrow keys or two buttons.
- Back and Forward, also with keys. Going up selects the folder that was left.
- Keys in the list and on the cards: selecting several, a page at a time, jumping to a typed name, select all, open, delete, clear the selection.
- F5 and Cmd/Ctrl+R rescan. Before, they made the web view load the page again on Windows.
- An overview of all shortcuts, opened with `?` or from the top bar.
- The size of a selection and of a folder.
- Each library opens in the folder it was left in, and the window keeps its size and place (`folders.json` and `window.json` in the app's data folder).

Checks: Rust 1,175 + 2 tests pass (13 ignored), frontend 2,507 tests pass, clippy, format check and type check clean. QOL-01 to QOL-05 pass in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Looking inside ZIP files, favorite folders and copied folders (2027-01-02)

Designs: `docs/design/look-in-zip.md`, `favorite-folders.md`, `trash-zip-after-unpacking.md` and `copied-folders.md`. Built on `feature/zip-and-folders`. The owner gave time for the backlog and left the choice open.

- The details panel and the preview window list what is in a ZIP file, without unpacking it.
- Favorite folders in the sidebar (`favorites.json` in the app's data folder).
- **Unpack…** can move the ZIP file to the Trash afterwards, with Undo.
- **Find duplicates** names folders that are copies as a whole.

Checks: Rust 1,182 + 2 tests pass (13 ignored), frontend 2,529 tests pass, clippy, format check and type check clean. ZIP-FOLDERS-01 to ZIP-FOLDERS-04 pass in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Tagging with fewer steps (2027-01-02)

Design: `docs/design/tagging.md`. Built on `feature/tagging-improvements`. The owner gave time for improvements that stay with what the app is for and left the choice open.

- Suggestions from the whole library, with recent and frequent tags before anything is typed; until now only tags of the open folder were suggested.
- Cmd/Ctrl+T, and the next item is selected once a tagged one has left the list.
- The dialog for several items shows their tags, starts in the box to add one, and no longer drops text that was typed without Enter.
- Dropping items on a sidebar tag, removing a tag from the whole library, filtering by a whole group or its absence, and a box to find a tag.
- The numbers beside tags follow the active filter.

Checks: Rust 1,182 + 2 tests pass (13 ignored), frontend 2,552 tests pass, clippy, format check and type check clean. TAGGING-01 to TAGGING-03, TAGGING-05 and TAGGING-06 pass in the real app on one Mac for what was run; dropping on a tag was not tried there. Nothing was tried in the app on Windows.

## Tags from file names (2027-01-02)

Design: `docs/design/tags-from-names.md`, approved by the owner. Built on `feature/tags-from-names`.

- **Tags from names…** in the row menu and in the bar above the list finds tags of the library in the names of the selected items.
- Every match is shown before anything is saved; unclear ones start unticked with the reason. One Undo takes everything back.

Checks: Rust 1,182 + 2 tests pass (13 ignored), frontend 2,603 tests pass, clippy, format check and type check clean. NAME-TAGS-01 and NAME-TAGS-02 pass in the real app on one Mac for what was run. Nothing was tried in the app on Windows.

## Tag colors and removing a whole group (2027-01-02)

Design: `docs/design/tag-colors.md`, and `docs/design/tagging.md` for removing a group. Built on `feature/tag-colors`. The owner gave time for the backlog and left the choice open.

- A tag or a tag group can have one of nine colors, kept in `tag-colors.json` in the app's data folder.
- **Remove all … tags from all items…** for a tag group, with Undo.

Checks on 2027-01-02: type check, 2,620 page tests (646 of App, 1,974 others), 1,187 Rust tests, clippy and format check pass. In the test app on this Mac with a throwaway library: colors in the sidebar, the list and the cards, with Workshop and Midnight and on a selected row, a color chosen in the menu and still there after a restart, and removing a group with Undo, compared in the tag file. It showed that the tags in the details panel had no color, which is fixed. Not tried: renaming a colored tag in the app, Windows.

## Find a ZIP file by what is in it (2027-01-02)

Design: `docs/design/search-in-zips.md`. Built on `feature/tag-colors` in the same free time. During a text search the app offers to look into the ZIP files in reach; from then on they are also found by the paths in them, until the app is closed.

Checks on 2027-01-02: type check, 2,626 page tests (650 of App, 1,976 others), 1,188 Rust tests, clippy and format check pass. In the test app on this Mac with a throwaway library: four ZIP files, one of them damaged, found by a path inside in the list and as a card. Not tried: many ZIP files on a network drive, files only in the cloud, Windows.

## Take one file or folder out of a ZIP file (2027-01-02)

Design: `docs/design/unpack-part.md`. Built on `feature/tag-colors` in the same free time. The list of a ZIP's contents has a button on each item that unpacks only that one beside the ZIP, through the same checks and the same dialog as the whole ZIP.

Checks on 2027-01-02: type check, 2,630 page tests (652 of App, 1,978 others), 1,190 Rust tests, clippy and format check pass. In the test app on this Mac with a throwaway library: one file taken out from the details panel, and Undo. The button was visible only under the pointer and left a gap; now it is always there. Not tried in the app: a folder, the preview window, a taken name (all three have tests), Windows.

## Copy the tags of one item onto others (2027-01-02)

Design: `docs/design/tagging.md`. Built on `feature/tag-colors` in the same free time. **Copy tags** and **Paste tags** in the right-click menu and with Shift+Cmd+C and V. Pasting only adds, has Undo, and doesn't touch the system's clipboard.

Checks: type check, 654 App tests and 1,978 other page tests, 1,190 Rust tests, clippy and formatting pass. Tried in the app on one Mac with the keys, the row menu and Undo; see COPY-TAGS-01. Not run on Windows.

## Tag colors and favorite folders in the backup (2027-01-02)

Design: `docs/design/backup-looks.md`. Built on `feature/tag-colors` in the same free time. **Export JSON backup** also holds the tag colors and favorite folders of the library, and an import brings them back, with preview and Undo. Until now they were lost on a new computer.

Checks: type check, 656 App tests and 1,987 other page tests, 1,193 Rust tests, clippy and formatting pass. In the app on one Mac: export, import with both modes, and Undo of each; the tag file stayed the same. Not run on Windows.

## Tags that match the typed search (2027-01-02)

Design: `docs/design/tagging.md`. Built on `feature/tag-colors` in the same free time. Text in the search box finds only names and notes, so typing a tag there found nothing. Matching tags are now offered above the list.

Checks: type check, 657 App tests and 1,989 other page tests, 1,193 Rust tests, clippy and formatting pass. Tried in the app on one Mac; see SEARCH-TAGS-01. Not run on Windows.

## Find similar tags (2027-01-02)

Design: `docs/design/similar-tags.md`. Built on `feature/tag-colors` in the same free time. Lists tags that may be the same one written in two ways and merges two of them through the existing rename.

Checks: TypeScript, 658 App tests and 1,992 other page tests, 1,193 Rust tests, clippy and the format check pass. Tried in the app on one Mac: a merge, its Undo, a pair called not the same, and coming back to the list. That showed that Esc did nothing after a cancelled rename, because the button behind the dialog had taken the focus; fixed with a test. Not tried on Windows.

## A picture or 3D model in a ZIP file (2027-01-02)

Design: `docs/design/preview-in-zip.md`. Built on `feature/tag-colors` in the same free time. A click on a picture, text file or 3D model in the list of a ZIP's contents shows it, without unpacking anything to the drive.

Checks: TypeScript, 659 App tests and 1,994 other page tests, 1,197 Rust tests, clippy and the format check pass. Tried in the app on one Mac; see PREVIEW-IN-ZIP-01. Seeing it there changed the layout: the list now stays where it is from one file to the next. Not run on Windows.

## Second look at this branch (2027-01-02)

Read all changes of `feature/tag-colors` again and tried in the app what the notes above listed as not tried. **Find similar tags** moved from the buttons at the bottom of the sidebar to the heading **Tags**, because in a low window one more button there pushed the tags out of sight. Nothing else had to change.

Checks: TypeScript, 659 App tests and 1,994 other page tests pass; the Rust code is unchanged since the entry above.

## Pictures on the cards of ZIP files (2027-01-02)

Design: `docs/design/zip-card-pictures.md`. Built on `feature/tag-colors` in the same free time. The card of a ZIP file shows a picture from inside it, or its first 3D model.

Checks: TypeScript, 659 App tests and 1,996 other page tests, 1,197 Rust tests, clippy and the format check pass. Tried in the app on one Mac; see ZIP-CARDS-01. Seeing it there took the ZIP mark out of the small pictures in **Find duplicates**, where it covered the model. Not run on Windows.

## Only one tag of a group per item (2027-01-02)

Design: `docs/design/single-groups.md`. Built on `feature/tag-colors` in the same free time. A group such as `status` can allow one tag per item; adding another then replaces it in one step.

Checks: TypeScript, 660 App tests and 2,001 other page tests, 1,200 Rust tests, clippy and the format check pass. Tried in the app on one Mac; see SINGLE-GROUPS-01. Not run on Windows.

The JSON backup holds the option too, as it holds tag colors and favorite folders. The same checks pass with it.

## This branch with a large library (2027-01-02)

A made-up library with 20,000 files in 100 folders, four tags on 19,700 of them, 608 different tags and 300 ZIP files, in the debug build on one Mac (macOS 27.2.1), local drive. Searching inside all ZIP files took about one second, and their cards filled at once. Adding `status:printed` to 6,572 selected items, with the option for one tag per item on, took 3.3 seconds and its Undo 2.6; the tag files were checked before and after, and each item had exactly one `status:` tag. Not tried: a network drive.

## Library tools (2027-01-02)

Built on `feature/library-tools` in six hours that the user gave for free work, one commit per feature. The choices in the design documents were not reviewed by the user beforehand.

| Feature | Design | Results |
|---|---|---|
| Filter by file type | `docs/design/file-types.md` | FILE-TYPES-01 |
| Web addresses in notes | `docs/design/note-links.md` | NOTE-LINKS-01 |
| Where a file came from | `docs/design/downloaded-from.md` | DOWNLOADED-FROM-01 |
| Print files | `docs/design/print-files.md` | PRINT-FILES-01 |
| Number keys for tags | `docs/design/tag-keys.md` | TAG-KEYS-01 |
| Numbers beside saved searches | `docs/design/saved-search-counts.md` | SEARCH-COUNTS-01 |
| What model files say about themselves | `docs/design/model-facts.md` | MODEL-FACTS-01 |
| PLY and GLB models | `docs/design/ply-glb.md` | PLY-GLB-01 |
| What a folder holds | `docs/design/folder-summary.md` | FOLDER-CONTENTS-01 |
| A tag group as a column | `docs/design/group-columns.md` | GROUP-COLUMNS-01 |
| Several steps of Undo | `docs/design/undo-steps.md` | UNDO-STEPS-01 |
| Go to | `docs/design/go-to.md` | GO-TO-01 |
| Commands in Go to | `docs/design/go-to.md` | GO-TO-02 |
| Tags of a selection | `docs/design/selection-tags.md` | SELECTION-TAGS-01 |
| Files that belong together | `docs/design/related-files.md` | RELATED-FILES-01 |
| Found files in a ZIP | `docs/design/zip-found.md` | ZIP-FOUND-01 |
| Pictures in the list | `docs/design/list-pictures.md` | LIST-PICTURES-01 |
| Move to a new folder | `docs/design/move-to-new-folder.md` | MOVE-TOGETHER-01 |
| Tags in the preview window | `docs/design/preview-tags.md` | PREVIEW-TAGS-01 |
| Pictures of folders | `docs/design/folder-pictures.md` | FOLDER-PICTURES-01 |
| Card sizes | `docs/design/card-size.md` | CARD-SIZE-01 |
| Suggested tags | `docs/design/suggested-tags.md` | SUGGESTED-TAGS-01 |
| Models in their colors | `docs/design/model-colors.md` | MODEL-COLORS-01 |
| Folder tree | `docs/design/folder-tree.md` | FOLDER-TREE-01 |
| Sides, turning and measuring | `docs/design/model-view.md` | MODEL-VIEW-01 |
| Compare two files | `docs/design/compare.md` | COMPARE-01 |
| Plates of a project | `docs/design/plates.md` | PLATES-01 |
| Find empty folders | `docs/design/empty-folders.md` | EMPTY-FOLDERS-01 |
| Notes in the preview window | `docs/design/preview-notes.md` | PREVIEW-NOTES-01 |
| The open folder in the details panel | `docs/design/open-folder-panel.md` | OPEN-FOLDER-01 |
| Volume of a model | `docs/design/model-volume.md` | MODEL-VOLUME-01 |
| Sort into folders by tag | `docs/design/sort-into-folders.md` | SORT-TO-FOLDERS-01 |
| Tag files by folder name | `docs/design/tags-from-folders.md` | TAGS-FROM-FOLDERS-01 |
| View of a model on its card | `docs/design/card-view.md` | CARD-VIEW-01 |

Smaller changes without a design of their own: the row menu is grouped, shows its shortcuts and scrolls in a low window; the buttons at the bottom of the sidebar become one row of icons there; Shift+F10 opens the menu of a row on macOS; OpenSCAD files are shown as text. The web view's own menu no longer opens on empty places, because its **Reload** dropped typed text. The 3D view shows the whole model; before, a corner could be cut off.

Checks: TypeScript, 688 App tests and 2,134 other page tests, 1,241 Rust tests, clippy and the format check pass. A made-up library with 20,000 files in 420 folders and 372 tags, in the debug build on one Mac: seven letters typed in the search box took 0.7 seconds of work in all, opening a folder through **Go to** and selecting stayed at once. Not run on Windows.

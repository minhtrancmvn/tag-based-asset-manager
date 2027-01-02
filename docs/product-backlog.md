# Product backlog

Items below track feature status and planned work; each item states whether it is implemented or remains proposed. Release acceptance gates stay in [release readiness](release-readiness.md); build artifacts stay in [REALEASE.md](../REALEASE.md).

## THEME-REVAMP — Gradient palettes and swatch-grid picker

**Status:** Implemented, validated on feature source and published in unsigned prerelease v0.2.0 on 2026-10-12. Exact merged source: [`f63186fd9db9502266c98320905dd71645c5bd20`](https://github.com/minhtrancmvn/tag-based-asset-manager/commit/f63186fd9db9502266c98320905dd71645c5bd20). Automated checks and isolated macOS native acceptance passed for feature source. Windows native UI, exact Tab focus handoff and signed distribution remain open; no stable/all-platform acceptance implied.

### User request

Revamp theme styling/color theming to follow supplied gradient reference. Replace current native dropdown list of theme names with a grid of gradient swatches that users can select.

### Visual direction

Reference is a four-row, five-column set of rounded gradient tiles: vivid coral/magenta, violet/blue, deep navy/teal, mint/aqua, orange/pink, pastel gray/blush, sky/cyan, indigo, burgundy/red and multicolor variants. Swatches use soft blended color transitions rather than flat single-color chips. Reference suggests visual direction, not a requirement to ship exactly twenty themes or reproduce an operating-system menu.

### Proposed acceptance criteria

- Theme control opens an in-app grid of rounded gradient swatches instead of the current native name-list dropdown.
- Each swatch represents a real theme and applies coordinated semantic colors across sidebar, toolbar, catalog, inspector, menus, dialogs, inputs and states—not just a decorative picker preview.
- Swatches show accessible theme names and a clear selected indicator that does not rely on color alone. Keyboard navigation, activation, Escape/dismissal and focus restoration are supported.
- Gradients follow supplied blended styles; dense catalog rows and text remain readable. Use gradients selectively for accent/surface areas, not saturated gradients behind every row.
- Verify text contrast, selected rows, focus indicators, tags, disabled controls and error/success states for every palette. Support readable light/dark treatments as designed.
- Grid fits available window space without clipping or covering inaccessible controls; portal menus inherit applied tokens.
- Selection persists through existing app-local native settings path, with committed-state application, saving/error feedback and rollback on persistence failure. No browser storage fallback.
- Theme changes preserve current folder, filters, selection, sort/layout and catalog; no rescan or asset/sidecar writes.
- Existing stored preset IDs remain valid or receive an explicitly tested backward-compatible migration. Do not silently break legacy settings.

### Resolved design decisions

Approved on 2026-10-09: twenty full themes (all original eight visually redesigned plus twelve new IDs), fourteen light and six dark treatments, responsive five-by-four toolbar popover. Existing IDs and Workshop default retained. Palette/primary-gradient contrast tests and isolated macOS native acceptance passed. Older eight-theme builds cannot read new IDs; downgrade requires selecting an original ID or restoring compatible settings backup.

### Verification status and remaining acceptance

Frontend full suite: **248 tests / 15 files** pass; typecheck/production build pass. Rust: **88 pass / 1 ignored** on macOS; **76 pass / 1 ignored** on Windows CI. Formatting and strict Clippy passed. Palette tests cover twenty themes, semantic text/focus states and sampled primary/sidebar gradients. Signature gradients drive primary actions; disabled primary actions revert to readable solid disabled colors. Sidebar/search disabled text remains on existing parent surface.

Isolated macOS native matrix report records commits for all twenty themes; native settings record final `aurora` and per-theme results report catalog/settings/asset/sidecar preservation. At minimum 820×600 all twenty swatches fit. Validation report records Right Arrow focus-only, Return commit and Escape trigger-focus restoration; the archived task plan remains stale/unchecked despite later results, and raw keyboard snapshots do not independently establish each event. A later Tab event dismissed the popover, but exact focus destination was not captured. Synthetic library/app-data only; Windows native UI/installer acceptance remains unverified. These are isolated-source checks, not package runtime acceptance. v0.2.0 was published as an unsigned prerelease from exact merged source `f63186fd9db9502266c98320905dd71645c5bd20`; downloaded public assets match preserved local manifest. Older eight-theme builds cannot load new IDs; downgrade requires original preset or compatible settings backup.

## NOTES-EDIT — Single-item notes editor

**Status:** Implemented and merged to `main` via PR #6 on 2026-10-20 (`fce1bf2129a0084513281c343bc64836b77c5a71`).

Inspector supports explicit Save/Cancel for one valid existing metadata entry. Native edit requires library/row IDs and expected revision, revalidates the owning sidecar, and preserves UUID, tags, unknown fields, stale entries and asset bytes. Empty input clears optional notes; unchanged input is a no-op. Missing/blocked/untracked entries remain read-only. Notes are bounded to 64 KiB UTF-8. Validation at merge: frontend 259 tests; Rust 95 passed / 1 ignored; TypeScript, production build, formatting and strict Clippy passed; Windows CI passed. No bulk notes, import, rename or moves.

## MODEL-PREVIEW — 3MF preview and Space shortcut

**Status:** Implemented on 2026-12-12 on a fresh design, replacing the October 2026 revisions (archived outside the repository). The owner chose: 3MF, STL and OBJ drawn as interactive 3D; the details panel shows a model on selection like an image; Space opens a larger preview window for every file the details panel previews; no risk warning or Disable switch; limits 128 MiB per file and 3,000,000 triangles. Parsing is in Rust (`model_mesh.rs`), drawing in three.js. Native Quick Look/Peek remains out of scope. STEP (`.step`, `.stp`) followed on 2026-12-12 with monstertruck 0.4.3 (pure Rust, Apache-2.0), run in a helper process the app stops after 30 seconds; native acceptance is PREVIEW-09 and 10. Native WKWebView and WebView2 acceptance (PREVIEW-04 to 08) is pending.

### User request

Allow previews of `.3mf` files. Press Space on a selected catalog file to preview on macOS, and on Windows when Peek is installed.

### Proposed acceptance criteria

- A valid, locally available `.3mf` file has a real model preview rather than the current unsupported-format message. Current effective design (2026-10-14) selects bounded in-app 3MF geometry preview; native Quick Look/Peek provider integration is deferred. Do not assume macOS Quick Look or Windows Peek supports 3MF.
- With catalog focus and one existing file selected, Space requests its preview on macOS and Windows; native Peek integration is not part of this increment and no OS-provider compatibility claim is made.
- Space continues normal behavior in text inputs, tag editing, dialogs, theme swatches and other controls. Preview dismissal restores catalog focus without changing selection, filters or browsing state.
- Missing/blocked files, unsupported or malformed models, and unavailable preview capability produce a clear unavailable/error state. Do not fall back to a native provider, silently open an editor, install software or modify file associations.
- Preview stays read-only, resolves approved library/asset IDs in Rust and preserves asset/sidecar bytes. Any 3MF archive parsing needs explicit compressed/uncompressed size and model-complexity limits, traversal checks and no embedded script execution or network fetches.
- Verify built-in 3MF preview separately on macOS and Windows, including rejection states, dismissal, keyboard/focus restoration and renderer failures. Native Quick Look/Peek provider integration remains deferred; neither installation nor OS-provider compatibility is required or claimed for this increment.

## DOC-PREVIEW — PDF, Office, image and video previews

**Status:** Implemented on 2026-12-14; automated tests, a browser check of the real PDF engine under the app's CSP, and a real-browser check of the video range server only. PREVIEW-11 to 16 ran on one Mac on 2026-12-23 and found two bugs, both fixed (Escape after playback, blank page for CJK text without an embedded font); see the [manual test plan](manual-test-plan.md). Not run on Windows.

### User request

Add preview support for pdf, doc, docx, xls, xlsx, ppt and pptx files. Then: add support for images and videos preview as well.

### Decisions (owner, 2026-12-14)

- The same on every platform and no Office installation needed: PDF pages are drawn with pdf.js (first 50 pages, Previous and Next); Word, Excel and PowerPoint files are shown as text, not as laid-out pages. Fonts, images, colours and formatting are not shown; a PDF page has no selectable text.
- `.doc` and `.ppt` (the old binary formats) show a message to save as `.docx` or `.pptx` (changed by PREVIEW-EXT, which reads them). `.xls` works because `calamine` reads it.
- Limits: files up to 32 MiB; text up to 100,000 characters; up to 5 sheets of 200 rows and 50 columns; up to 200 slides.
- Shown in the details panel on selection and larger in the Space window, with no warning screen, like models.
- Images (owner, 2026-12-14): BMP, ICO, AVIF and SVG added to PNG, JPEG, GIF and WebP; limit raised from 8 MiB to 32 MiB; SVG only as a picture. HEIC and TIFF were left out because they would behave differently per platform.
- Video (owner, 2026-12-14): streamed in byte ranges from the app's own `tam-media` address, so size doesn't matter; MP4, M4V, MOV and WebM are offered to the web view's own player and every other video type says it can't be played here. This needed one security-policy line, `media-src 'self' tam-media: http://tam-media.localhost`, and nothing else in the policy changed.

### Not done

- Real page rendering of Office files (macOS Quick Look would give it there; Windows has no equivalent without Office).
- Playing AVI and other older video formats, which would need conversion. The rest of the original list was built later, see PREVIEW-EXT.

## APP-VERSION — Display app build version number

**Status:** Implemented on 2026-10-29; UI/helper tests, full frontend suite and build passed. User manually verified packaged v0.4.0 topbar version on 2026-10-30.

### User request

Display the app's build version number.

### Current state

The version is declared in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`; the Release workflow bumps all four together. The topbar shows the runtime native app version; browser preview and native metadata lookup failure show an explicit development/unknown fallback. Display is local-only and requires no settings, library, sidecar or network access.

### Proposed acceptance criteria

- The UI shows its version in an unobtrusive, always-reachable place, selectable as text so it can be copied into bug reports. Implemented in the persistent topbar, including when the sidebar is collapsed. Packaged v0.4.0 display manually verified by user on 2026-10-30.
- The value comes from the built application at runtime via Tauri app metadata, not a hand-typed string, so it cannot drift from the packaged build. `core:app:default` grants the read-only metadata command.
- Development/browser mode and unavailable native metadata show `Development build · version unavailable`. Prerelease and unsigned labels remain deferred because runtime build provenance is not currently embedded.
- Browser-only development mode shows a clear development/unknown value instead of a fake version.
- No settings, library, sidecar or network access is needed to show it.
- Tests cover the displayed value and the development fallback.

### Added later

- Source commit (short SHA) alongside the semantic version, on 2026-12-24 in release and Store builds.

## APP-UPDATES — New-release notification and click-to-install updates

**Status:** Shipped in v0.5.0 (PR #13, 2026-11-06) as a signed updater preview on the `update-preview` feed; the Microsoft Store package uses Store-managed updates instead (v0.6.0). Platform acceptance results are in the [progress log](progress-log.md) and [manual test plan](manual-test-plan.md), not repeated here.

Earlier status: Source implementation and local automated verification completed on 2026-10-30; changes remain uncommitted on `feat/app-updates`. Frontend: 355 tests across 21 files plus TypeScript/production build passed. Rust: 110 passed / 1 intentionally ignored benchmark, format check and strict locked all-target Clippy passed on macOS. Release/workflow scripts: 72 tests and actionlint across all three workflows passed; independent native/release/signing-check reviews found no confirmed defects. Standalone non-publishing signing check was committed only to `ci/updater-signing-check` and passed GitHub run 41043606325. Owner uploaded signing configuration: all three repository entries exist and the public key matches the local public file. Public-key-enabled locked/offline native checks and macOS Apple Silicon `.app` build passed; bundle version, identifier, architecture and embedded key were inspected without launching it. Owner-signed local macOS archive passed payload, exact-version and tamper-rejection verification against the repository public key. GitHub signing key/passphrase match configured public key verified by non-publishing Linux CI run 41043606325 on 2026-10-30. Canonical preview feed currently returns HTTP 404; latest v0.4.0 release has no signed updater archive or signature, so newer-version macOS/Windows packaged upgrades cannot yet run. Windows OS artifact signing and live release/feed publication remain unverified gates. SignPath application rejected; Windows OS signing remains unavailable.

### User request

Notify users in the app when a new build is available, with an action that downloads and installs the new version automatically after they click.

### Proposed acceptance criteria

- Check for a newer published release without blocking catalog use, and provide a manual **Check for updates** action. Selected preview channel follows published prereleases, not every CI build or GitHub's stable-only latest endpoint.
- Show the available version and release notes with **Download and install** and **Later** actions. No forced download, installation or restart.
- Show download/install progress and clear offline, download, signature and installation failures with a retry path. Failed checks must not prevent normal library use; invalid signatures must prevent installation.
- Select the correct package for the running OS/architecture, compare semantic versions and reject downgrades by default. Each offered update needs a newer version, not merely a rebuilt binary with the same version.
- Explain required app exit/restart before installation. Finish pending metadata/settings writes, handle unsaved drafts explicitly and stop scans safely before exiting; Windows updater installation automatically exits the app.
- Preserve registered libraries, app settings, assets and sidecars across upgrades. Updates must not scan or modify libraries as part of installation, or send library paths, tags or notes to the update service.
- Keep endpoints and update operations controlled in Rust, with only the narrow UI commands needed for checking, progress and user-confirmed installation; no arbitrary URL/path or general frontend filesystem access.
- Verify newer/no-update, offline/retry, invalid signature, wrong platform, busy/unsaved state and settings/library preservation. Test actual packaged upgrades separately on macOS and Windows before claiming support.

### Implementation direction and prerequisites

- Use the [Tauri v2 updater plugin](https://v2.tauri.app/plugin/updater/) with an HTTPS update feed. GitHub Releases can host the static manifest, platform packages and signatures; a separate update server is not required for this approach.
- Enable updater artifact generation in release builds. Embed the updater public key in the app; protect and back up the private signing key outside source control, using protected release secrets when builds run in CI. Tauri requires valid updater signatures; this verification cannot be disabled.
- Updater artifact signatures are separate from macOS Developer ID signing/notarization and Windows code signing. Existing unsigned prereleases do not establish trusted distribution or verified upgrade behavior; platform signing and installer acceptance remain separate release work.
- Existing installations without updater support need one manual installation of the first updater-enabled version. APP-VERSION can share the version/About surface, but version display alone does not enable updates.

### Selected implementation scope

- Explicit preview channel matches existing prereleases; fixed HTTPS static manifest on the repository's `update-preview` branch, not GitHub's stable-only latest endpoint.
- Topbar manual check plus once-per-launch nonblocking check; only explicit confirmation downloads or installs. macOS Apple Silicon and Windows x64 only.
- Native offer binding, newer-version and exact package URL checks; mandatory version-bound updater signatures. Missing embedded public key disables checks/installation.
- Signing secrets and real packaged/platform acceptance remain release gates, separate from source tests. See [SignPath handoff](signpath-handoff.md) for rejection status.

## TAG-RENAME — Rename a tag from the tag panel

**Status:** Shipped in v0.5.0 (PR #13, 2026-11-06). Native acceptance (RENAME-01 to 15) ran on Apple Silicon macOS on 2026-11-06 with RENAME-01 and RENAME-03 partial; Windows 11 and Intel macOS have not been run. See the [manual test plan](manual-test-plan.md) and [Implementation status](#implementation-status-2026-11-04).

Earlier status: Source implemented with automated tests on 2026-11-04; user-requested on 2026-10-21. Not merged or released, and native UI acceptance on macOS and Windows has not been run. Release and Store acceptance are not claimed. See [Implementation status](#implementation-status-2026-11-04).

### User request

Allow right-clicking a tag in the tag panel and selecting **Rename** to rename it. Once renamed, existing files and folders carrying that tag are updated accordingly.

### Starting state (before implementation)

The sidebar **TAGS** panel lists tags grouped by `prefix:` with counts; tags are filter buttons only and have no context menu. Tags live in per-directory `.asset-tags.json` sidecars and are normalized on write (trimmed, lowercased, deduplicated, sorted). Bulk tag edits already preflight all targets, write once per owning sidecar and report completed items plus an error on later failure, with no cross-directory transaction or rollback.

### Proposed acceptance criteria

- Right-click (and the keyboard context-menu key / Shift+F10) on a tag in the TAGS panel opens a menu with **Rename…**; the menu uses the existing portal context-menu behavior and closes on Escape, outside click and scroll.
- Rename opens a dialog prefilled with the current tag, validates the new name with the same normalization as tag edits, and shows exactly how many files and folders will change **across the whole active library** (not only the current folder), before an explicit confirm.
- Renaming to a tag that already exists merges: affected items end with the new tag once, and the old tag is removed; the dialog states that a merge will happen.
- Only sidecars that contain the tag are written, once per owning sidecar, with expected-revision checks; asset files, paths, UUIDs, notes, unknown fields and stale entries are preserved. Missing or metadata-blocked items are not modified and are listed as skipped.
- Partial failure follows existing bulk semantics: completed items are reported, the failing sidecar and the remaining items are reported, and the UI reflects only committed state (no optimistic rename).
- Folder tags (self `.` entries) are renamed the same way as file tags; tags never inherit.
- After rename, the TAGS panel, counts, row tags and active filters using the old tag update without a rescan of untouched directories; selection, folder, sort and layout are preserved.
- Saved searches that reference the old tag are updated automatically to the new tag.
- Renaming a prefix group (for example every `status:*` tag) is supported, with the same preview, merge, skip and partial-failure rules.
- There is no undo; the explicit confirm step and the metadata backup export are the recovery path. (Undo was added on 2026-12-26, see below.)
- Tests cover single and multi-directory rename, prefix-group rename, merge into an existing tag, saved-search update, blocked/missing skip, revision conflict, partial-failure reporting, keyboard access and focus restoration; Rust tests use fixture copies only.

### Decisions (2026-10-28)

- Saved searches referencing the old tag: updated automatically.
- Prefix-group rename (e.g. every `status:*` tag): in scope.
- Undo: not needed; the confirm step and metadata backup export are sufficient. Changed on 2026-12-26: Undo for the latest rename was built ([design](design/undo-rename-tag.md)).

### Implementation status (2026-11-04)

Delivered in source, with these differences from the criteria above:

- Entry points: right-click, the context-menu key and Shift+F10 on a sidebar tag open a menu with **Rename tag** and, for a tag containing a colon, **Rename prefix group**. The group header also opens the prefix action. The menu closes on Escape, an outside press, wheel, window resize or Tab, and focus returns to the originating tag, or to the TAGS header if that tag no longer exists.
- Preview is an explicit, cancellable, read-only scan of the whole library including subfolders. Files, folders and sidecar files are counted separately. Preview writes no sidecars, UUIDs or settings.
- Skips: missing and metadata-blocked rows are listed with reasons and never changed. Rows whose metadata cannot be read are listed separately because their tags are unknown. The lists cannot be copied as text.
- Write order: one atomic write per owning sidecar, committed sequentially. The first failure stops the run; the result reports committed, failed and unattempted rows and the failing sidecar.
- Saved searches and the active query: rewritten with the app's query parser, and only after every eligible sidecar was written. A rename whose destination would change a query's meaning is refused before preview, with a blocker naming the saved search or the active query. Nothing is guessed. A partial result leaves searches and the query on the old name.
- Merge: renaming onto an existing tag merges without duplicate tags. The dialog discloses that migrated searches match differently afterwards, including that an excluded term also excludes rows that already had the destination.
- Settings failure: if sidecars commit but the saved-search write fails, the app keeps an in-memory retry proof so only that half can be retried. The proof lives until the app closes, the library is removed or a later rename overwrites it. Dismissing the notice clears the in-app notice, not the proof. Nothing is persisted; after a restart the saved searches must be corrected by hand. This limit is accepted for now.
- Updates: an unresolved partial or settings-failed notice blocks app update installation. It clears on a complete retry, a library change, or **Dismiss notice** once a retry preview shows nothing to migrate or the retry is rejected. A partial rename whose rows keep failing blocks updates until the library is switched or the app restarted. This limit is accepted for now.
- No undo at first. Undo for the latest rename followed on `feature/undo-rename` ([design](design/undo-rename-tag.md)). Beyond that, the user's own backup is the recovery path.

Automated evidence at the last full run: frontend 897 tests across 23 files; `pnpm exec tsc --noEmit` and `pnpm build` exit 0; Rust 284 passed / 1 ignored; `cargo fmt --check` exit 0; strict Clippy with `-D warnings` clean; `git diff --check` exit 0. Interface tests run in jsdom.

Still open, none of it verified:

- Native acceptance on macOS (WKWebView) and Windows 11, Intel macOS, and a run against a real library. See [manual test plan](manual-test-plan.md#tag-and-prefix-group-rename-acceptance).
- A misplaced `#[cfg(unix)]` that would have broken the Windows test build was fixed in source. It could not be verified on the development host because the MSVC cross-compile fails for lack of C headers. A real Windows build, from CI, is still outstanding.
- Commit, merge, release and Store submission have not happened.

## AUTO-SCAN — Background scanning for file and folder changes

**Status:** Shipped as background refresh in v0.9.0 (PR #23, 2026-12-10); design in [background-refresh.md](design/background-refresh.md). A file watcher (macOS FSEvents, with Windows and network-volume fallbacks) plus safety rescans keep the catalog current without Rescan. Native cloud-folder acceptance is in the [manual test plan](manual-test-plan.md#background-refresh-acceptance).

Earlier status: Proposed; user-requested on 2026-11-03. Not implemented. This entry does not authorize implementation or replace the current tag-rename task.

### User request

Automatically keep the catalog up to date when files or folders are added, changed, removed or moved, using background auto-scan or periodic polling instead of requiring manual Rescan.

### Proposed acceptance criteria

- Detect external file/folder changes throughout the active approved library, including nested folders, and refresh catalog rows, folder contents, counts and metadata issues without a manual Rescan.
- Detect external sidecar changes through the same read-only refresh path; never create or repair metadata as part of background scanning.
- Keep browsing responsive, coalesce bursts of changes and prevent overlapping scans. Serialize refresh publication with metadata/settings operations; discard stale results after cancellation or library/root changes.
- Preserve current folder, filters, selection, sort and layout where their targets still exist. Handle removed or moved folders and selected items explicitly; do not silently discard unsaved drafts or confirm edits against stale revisions.
- Respect native approved-root authorization and existing symlink/path restrictions. No general frontend filesystem access or asset/sidecar writes.
- Show nonintrusive scanning/error feedback, retain manual Rescan/Stop, and pause or stop background work safely for library removal, app shutdown and updater installation.
- Verify additions, changes, deletions, moves, sidecar updates, bursts, unavailable roots, stale responses and concurrent edits using disposable libraries. Check native behavior and resource use separately on macOS and Windows.

### Open design decisions

- Native filesystem watcher, periodic polling, or a combination; refresh interval and idle/background behavior.
- Enablement controls and default behavior, including safeguards for large libraries, network mounts and cloud-synced folders.

## PIN-CATEGORY — Pin and unpin a category tag

**Status:** Implemented on 2026-12-12 with the assumptions below (prefix groups only, alphabetical order inside the pinned and unpinned parts, no reordering). PIN-01 to PIN-08 ran on one Mac on 2026-12-23 and found one bug, now fixed (no message when a renamed category loses its pin); see the [manual test plan](manual-test-plan.md#pinned-category-acceptance). Not run on Windows.

### User request

Add the ability to pin and unpin a category tag.

### Proposed acceptance criteria

- Right-clicking a category in the sidebar tag panel (and the ContextMenu key and Shift+F10, as for rename) offers **Pin** or **Unpin**. Pinned categories stay at the top of the tag list in a fixed order, above the unpinned ones.
- The pin survives restart and applies per library. It is stored in app-data settings next to saved searches, never in library sidecars, and never changes tags, assets or manifests.
- Pinning does not change filters, counts, selection or the catalog, and needs no rescan.
- A prefix rename of a pinned category moves the pin to the new name (a destination that is already pinned just absorbs it). The move is a second settings write made right after the rename's own result, not part of the saved-search update, so if it fails the rename stays done, the error says the pin could not be moved, and the category can be pinned again under its new name. A category that no longer exists (no row carries it) keeps its pin but is hidden; it reappears if the tag returns.
- Pin state is reachable by keyboard and announced to screen readers; a pinned category is marked visibly and by text, not by colour alone.
- Verify pin, unpin, restart, library switch, rename of a pinned category, a missing category and a failed settings write using disposable libraries, on macOS and Windows.

### Open design decisions

Decided in the implementation, open to change:

- "Category tag" means the prefix group (`category` for `category:animal`). Plain tags and single exact tags have no pin.
- Pinned groups come first in the prefix-group list, above the unpinned ones; the plain-tag list and the Tags header count are unchanged. The order inside each part is alphabetical; the user cannot reorder pins.
- The settings write rolls back like the theme setting: a failed write leaves the pins as they were and shows the error.

## MISSING-CLEANUP — Automatic cleanup of missing tag entries

**Status:** Implemented on 2026-12-23. The owner chose to merge without the app test on Windows. Tested in the app on one Mac (local APFS, exFAT, OneDrive and iCloud Drive); see the manual test plan for the rows not run. The app on Windows, changes made on another computer, Dropbox and CloudMounter are untested. See the [design](design/missing-entry-cleanup.md), [plan](design/missing-entry-cleanup-plan.md), [manual test plan](manual-test-plan.md#missing-entry-cleanup-acceptance) and [progress log](progress-log.md).

Requested on 2026-11-18: Delete in the app also removes the tags entry, files deleted outside the app lose their entries automatically, and renames and moves keep tags where possible. Hiding missing rows and bulk removal of all missing entries were declined. No on/off setting and no list of removed entries were requested.

The effective date in [privacy-policy.md](privacy-policy.md) is the release date of the version that includes this feature (owner decision, 2026-12-23). It is set to December 23, 2026; correct it if the release happens on another day.

## BACKUP-IMPORT — Import a metadata backup

**Status:** Implemented on 2026-12-24. Tested in the app on one Mac (local APFS and exFAT); the app on Windows is untested. See the [design](design/backup-import.md), [plan](design/backup-import-plan.md) and [manual test plan](manual-test-plan.md#backup-import-acceptance).

The owner left the open questions (conflicts, matching, missing files, other libraries, undo) to recommendations and approved the design and plan on 2026-12-23. Not included: settings such as the theme. Restoring selected items only followed on `feature/restore-selected` ([design](design/restore-selected.md)). Undo followed on `feature/undo-import` ([design](design/undo-import.md)), saved searches and pinned categories on `feature/backup-settings` ([design](design/backup-settings.md)).

## PREVIEW-EXT — More preview formats and remembered layout

**Status:** Implemented on 2026-12-24 (pull request #41). Automated tests, and most of the manual checks in the app on one Mac; the test plan names what was not run. Not run on Windows. See the [design](design/preview-extensions.md) and [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-24 with HEIC on macOS only and AVI left out. Not included: pictures in `.doc` and `.ppt` files, charts and Windows metafile pictures. Thumbnails for MKV on the cards were left out at first, too, and were built afterwards on `feature/mkv-thumbnails`. See the [design](design/mkv-thumbnails.md). Text subtitles stored inside MKV files followed on `feature/mkv-subtitles` ([design](design/mkv-subtitles.md)), a choice of sound track on `feature/sound-tracks` ([design](design/sound-tracks.md)), remembering the sound and subtitle language on `feature/remember-language` ([design](design/remember-language.md)), and continuing a film where it stopped on `feature/continue-film` ([design](design/continue-film.md)). Text subtitles stored inside MP4, M4V and MOV files followed on `feature/mp4-subtitles` ([design](design/mp4-subtitles.md)), and `.ass` and `.ssa` files beside a video on `feature/ass-subtitles` ([design](design/ass-subtitles.md)). A bar on the cards that shows how far a film was watched followed on `feature/card-progress` ([design](design/card-progress.md)). On macOS a WebM over 256 MB plays only its beginning, and the player says so.

## RENAME-MOVE — Rename and move files

**Status:** Shipped in v0.24.0 (PR #45, 2026-12-25). Tested in the app on macOS and Windows 11; OneDrive and exFAT were not run on Windows. See the [design](design/rename-move.md), the [plan](design/rename-move-plan.md) and the [manual test plan](manual-test-plan.md#rename-and-move-acceptance).

The owner approved the design and plan on 2026-12-24. Renaming several items at once by a rule was added on 2026-12-26 ([design](design/batch-rename.md)). Moving to another library, also on another drive, followed on 2026-12-30 ([design](design/move-library.md)). Not included: changing an extension.

Making a folder in the app and dragging items onto a folder were left out at first and were built afterwards on `feature/new-folder-drag`. See the [design](design/new-folder-and-drag.md). Making one inside the Move dialog followed on `feature/move-new-folder` ([design](design/move-new-folder.md)).

Undo for the latest rename or move was left out at first, too, and was built afterwards on `feature/undo-move`. See the [design](design/undo-move.md). Undo for the latest tag edit followed on `feature/undo-tags`. See its [design](design/undo-tags.md). Undo for the latest Delete followed on `feature/undo-delete`. See its [design](design/undo-delete.md). Undo for the latest tag rename followed on `feature/undo-rename`. See its [design](design/undo-rename-tag.md). Undo for the latest notes edit followed on `feature/undo-notes`. See its [design](design/undo-notes.md). Undo for the latest backup import followed on `feature/undo-import`. See its [design](design/undo-import.md).

Subtitles that go along with their video were left out at first, too, and were built afterwards on `feature/move-subtitles`. See the [design](design/move-subtitles.md). Deleting them together with their video followed on `feature/delete-subtitles` ([design](design/delete-subtitles.md)).

## KEEP-THUMBNAILS — Card pictures after the app is closed

**Status:** Implemented on 2026-12-27 on `feature/keep-thumbnails`. Tested in the app on one Mac and one Windows 11 PC. See the [design](design/keep-thumbnails.md) and CARDS-09 in the [manual test plan](manual-test-plan.md).

Not included: a setting to turn it off, a button to empty the cache, drawing pictures ahead, and pictures for Office and text files. Pictures for STEP files followed on `feature/step-thumbnails` ([design](design/step-thumbnails.md), CARDS-10).

## LIBRARY-SEARCH — Search in all folders below

**Status:** Implemented on 2026-12-28 on `feature/library-search`. Tested in the app on one Mac; the app on Windows is untested. See the [design](design/library-search.md) and SEARCH-01 to SEARCH-03 in the [manual test plan](manual-test-plan.md). Notes followed on `feature/notes-search` ([design](design/notes-search.md), SEARCH-04).

The owner approved the design on 2026-12-28. Not included: searching notes, paths or the contents of files, searching several libraries at once, filters for size, date or model dimensions, and renaming results from several folders in one step.

## FIND-DUPLICATES — Files with the same contents

**Status:** Implemented on 2026-12-28 on `feature/find-duplicates`. Tested in the app on one Mac; the app on Windows is untested. See the [design](design/find-duplicates.md) and DUPLICATES-01 to DUPLICATES-03 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-28. Not included: similar models (the same shape in another format or scale), copies in different libraries, whole folders that are copies, a search for the copies of one file, and pictures of the files in the dialog.

Tags of deleted copies were only named at first. Adding them to the copy that stays followed on `feature/keep-duplicate-tags` ([design](design/keep-duplicate-tags.md), DUPLICATES-04). Notes are still only named. **Find copies…** in the right-click menu of a file followed on `feature/find-copies` ([design](design/find-copies.md), DUPLICATES-05). A picture for each group followed on 2026-12-30 on `feature/duplicate-pictures` ([design](design/duplicate-pictures.md), DUPLICATES-06).

## BULK-NOTES — Adding notes to several items

**Status:** Implemented on 2026-12-29 on `feature/bulk-notes`. Tested in the app on one Mac; the app on Windows is untested. See the [design](design/bulk-notes.md) and NOTES-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-29. Not included: replacing, searching and replacing, or clearing notes of several items.

## OPEN-WITH — Opening files with a chosen program

**Status:** Implemented on 2026-12-29 on `feature/open-with`. Tested in the app on one Mac; the app on Windows is untested. See the [design](design/open-with.md) and OPEN-WITH-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-29. Not included: changing the default program, program icons, opening folders with a program, a shortcut or a button in the details panel, and own arguments for a program.

## NOTES-UNTAGGED — Notes for an item without a tag

**Status:** Implemented on 2026-12-29 on `feature/notes-without-tag`. Tested in the app on one Mac; the app on Windows is untested. See the [design](design/notes-without-tag.md) and NOTES-02 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-29. Not included: an entry for notes in the right-click menu of a single item, notes in the list or on the cards beyond what the search shows, and removing entries that hold neither tags nor notes.

## MOVE-LIBRARY — Moving items to another library

**Status:** Implemented on 2026-12-30 on `feature/move-library`. Tested in the app on one Mac; the app on Windows is untested. See the [design](design/move-library.md) and MOVE-LIBRARY-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-30. Not included: making a new folder in the other library (added later, see MOVE-LIBRARY-FOLDER), dragging items to another library, and moving saved searches or pinned categories along.

## DRAG-OUT — Dragging files out of the app

**Status:** Implemented on 2026-12-30 on `feature/drag-out`. Tried in the app on one Mac. Off on Windows: that part compiles but was never run, so it waits for a real drag there. See the [design](design/drag-out.md) and DRAG-OUT-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-30. Not included: moving files out of the library, taking a drag back into the app, dragging out of macOS full screen, and copying files to the clipboard.

## DRAG-IN — Dragging files into the app

**Status:** Implemented on 2026-12-30 on `feature/drag-in`. Tested in the app on one Mac with real drags from Finder; off on Windows until a drop from File Explorer has been seen to leave the original in place. See the [design](design/drag-in.md) and DRAG-IN-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-30. Not included: moving the originals, tags in the dialog, a button to add files, pasting files, and dropping on another library or on a tag.

## ADD-FILES — Adding files with a button

**Status:** Implemented on 2026-12-31 on `feature/add-files`. The app on Windows is untested. See the [design](design/add-files.md) and ADD-FILES-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-30. Not included: choosing another folder in the dialog, an entry in the row menu, a keyboard shortcut, and files and folders in one window on macOS.

## COPY-FILES — Copying files with Cmd/Ctrl+C

**Status:** Implemented on 2026-12-31 on `feature/copy-files`. The app on Windows is untested. See the [design](design/copy-files.md) and COPY-FILES-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-31. Not included: cut, pasting files into the app, and copying from the preview window or the details panel.

## PASTE-FILES — Pasting files with Cmd/Ctrl+V

**Status:** Implemented on 2026-12-31 on `feature/paste-files`. The app on Windows is untested. See the [design](design/paste-files.md) and PASTE-FILES-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2026-12-31. Not included: moving instead of copying, pasting pictures or text as new files, duplicating items inside a library, and pasting into a folder from its row menu.

## UNPACK-ZIP — Unpacking ZIP files when adding them

**Status:** Implemented on 2027-01-01 on `feature/unpack-zip`. The app on Windows is untested. See the [design](design/unpack-zip.md) and UNPACK-ZIP-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2027-01-01. Not included: passwords, RAR and 7z, ZIPs inside ZIPs, choosing single files, and unpacking a ZIP that already is in the library.

## UNPACK-IN-LIBRARY — Unpacking a ZIP file that is already in the library

**Status:** Implemented on 2027-01-01 on `feature/unpack-in-library`. The app on Windows is untested. See the [design](design/unpack-in-library.md) and UNPACK-IN-LIBRARY-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2027-01-01. Not included: deleting the ZIP in the same step, another destination, ZIPs of several folders, and looking into a ZIP without unpacking it.

## ADD-WITH-TAGS — Tags while adding items

**Status:** Implemented on 2027-01-01 on `feature/add-with-tags`. The app on Windows is untested. See the [design](design/add-with-tags.md) and ADD-WITH-TAGS-01 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2027-01-01. Not included: different tags per item, notes, suggestions from the name, and remembered tags.

## MOVE-LIBRARY-FOLDER — New folder in another library

**Status:** Implemented on 2027-01-01 on `feature/new-folder-other-library`. The app on Windows is untested. See the [design](design/new-folder-other-library.md) and MOVE-LIBRARY-02 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2027-01-01. Not included: several levels at once, removing the folder again on Cancel or Undo, and making folders in another library outside the Move dialog.

## QUALITY-OF-LIFE — Keys, folders and the preview window

**Status:** Implemented on 2027-01-01 on `feature/quality-of-life`. The app on Windows is untested. See the [design](design/quality-of-life.md) and QOL-01 to QOL-05 in the [manual test plan](manual-test-plan.md).

The owner asked for improvements of everyday use and left the choice open; the design was not approved beforehand. Not included: tabs, a second window, favorite folders, remembering the scroll position or the selection, and changing the shortcuts.

## ZIP-AND-FOLDERS — Looking inside ZIP files, favorite folders and copied folders

**Status:** Implemented on 2027-01-02 on `feature/zip-and-folders`. The app on Windows is untested. See the designs for [looking inside a ZIP file](design/look-in-zip.md), [favorite folders](design/favorite-folders.md), [the ZIP file after unpacking](design/trash-zip-after-unpacking.md) and [copied folders](design/copied-folders.md), and ZIP-FOLDERS-01 to ZIP-FOLDERS-04 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open; the designs were not approved beforehand. Not included: previews of files inside a ZIP, unpacking single files, own names or order for favorites, favorites in the backup, and deleting copied folders in one step.

## TAGGING — Tagging with fewer steps

**Status:** Implemented on 2027-01-02 on `feature/tagging-improvements`. Dropping on a tag was not tried in the app, and nothing was on Windows. See the [design](design/tagging.md) and TAGGING-01 to TAGGING-06 in the [manual test plan](manual-test-plan.md).

The owner gave time for improvements that stay with what the app is for and left the choice open; the design was not approved beforehand. Not included: tag colours, removing a whole group everywhere, and tags from file names.

## NAME-TAGS — Tags from file names

**Status:** Implemented on 2027-01-02 on `feature/tags-from-names`. The app on Windows is untested. See the [design](design/tags-from-names.md) and NAME-TAGS-01 and NAME-TAGS-02 in the [manual test plan](manual-test-plan.md).

The owner approved the design on 2027-01-02. Not included: new tags made from names, other forms of a word, tags from folder names for the files inside, and doing it automatically for new files.

## TAG-COLORS — Colors for tags, and removing a whole group

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the designs for [colors](design/tag-colors.md) and [removing a group](design/tagging.md), and TAG-COLORS-01 and TAG-COLORS-02 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. Not included: own colors, and colors in the backup.

## SEARCH-ZIP — Find a ZIP file by what is in it

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/search-in-zips.md) and SEARCH-ZIP-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. Not included: lists kept on disk, looking inside without being asked, and RAR and 7z.

## UNPACK-PART — Take one file or folder out of a ZIP file

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/unpack-part.md) and UNPACK-PART-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. Not included: several items at once, and dragging one out of the list.

## COPY-TAGS — Copy the tags of one item onto others

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/tagging.md) and COPY-TAGS-01 in the [manual test plan](manual-test-plan.md).

## BACKUP-LOOKS — Tag colors and favorite folders in the backup

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/backup-looks.md) and BACKUP-LOOKS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. Not included: the folder a library was left in, and the places in films.

## SEARCH-TAGS — Tags that match the typed search

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/tagging.md) and SEARCH-TAGS-01 in the [manual test plan](manual-test-plan.md).

## SIMILAR-TAGS — Find tags written in two ways

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/similar-tags.md) and SIMILAR-TAGS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. Not included: remembering **Not the same** after a restart.

## PREVIEW-IN-ZIP — See a picture or 3D model in a ZIP file

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/preview-in-zip.md) and PREVIEW-IN-ZIP-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. Not included: PDF and Office files, videos and a ZIP in a ZIP.

## ZIP-CARDS — Show what is in a ZIP file on its card

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/zip-card-pictures.md) and ZIP-CARDS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. Not included: choosing the picture by hand, and STEP files.

## SINGLE-GROUPS — Only one tag of a group per item

**Status:** Implemented on 2027-01-02 on `feature/tag-colors`. The app on Windows is untested. See the [design](design/single-groups.md) and SINGLE-GROUPS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for the backlog and left the choice open. The JSON backup holds the option too.

## FILE-TYPES — Filter by file type

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/file-types.md) and FILE-TYPES-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: choosing several types at once, and own lists of file extensions.

## NOTE-LINKS — Web addresses in notes as links

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/note-links.md) and NOTE-LINKS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: addresses without `http://` or `https://`, e-mail addresses, and links in the shortened notes of the list and the cards.

## DOWNLOADED-FROM — Where a file was downloaded from

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/downloaded-from.md) and DOWNLOADED-FROM-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: searching or sorting by website, folders, and files that were downloaded by a program that leaves no note.

## PRINT-FILES — What a print file says about the print

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/print-files.md) and PRINT-FILES-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: sliced 3MF projects (`.gcode.3mf`), resin printer files, the path of the nozzle, and searching by print time or filament.

## TAG-KEYS — Tag with the number keys

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/tag-keys.md) and TAG-KEYS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: keys other than 1 to 9, several tags on one key, and the keys in the JSON backup.

## SEARCH-COUNTS — Numbers beside saved searches

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/saved-search-counts.md) and SEARCH-COUNTS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: changing the order of saved searches and folders of them.

## MODEL-FACTS — What model files say about themselves

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/model-facts.md) and MODEL-FACTS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: compressed Blender files, Fusion, SketchUp, SolidWorks and Rhino files, and searching for designer or license without adding them to the notes.

## PLY-GLB — PLY and GLB models

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/ply-glb.md) and PLY-GLB-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: colors and textures, point clouds, `.gltf` with separate files, and Draco compression.

## FOLDER-CONTENTS — What is in a folder, and tagging all its files

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/folder-summary.md) and FOLDER-CONTENTS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: tags that a folder passes on to its files by itself.

## GROUP-COLUMNS — A tag group as a column

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/group-columns.md) and GROUP-COLUMNS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: changing the order of the columns, and remembering the sort order by such a column after a restart.

## UNDO-STEPS — Several steps of Undo for tags and notes

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/undo-steps.md) and UNDO-STEPS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: Redo, steps below a rename, move or Delete that is itself below a newer change, and a history that outlives the app.

## GO-TO — Go to a folder, file, tag or saved search by typing

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/go-to.md) and GO-TO-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: commands in the same window, places in other libraries, and recently opened folders.

## SELECTION-TAGS — The tags of several selected items

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/selection-tags.md) and SELECTION-TAGS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: notes and file details of several items at once.

## RELATED-FILES — Files that belong together by their names

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/related-files.md) and RELATED-FILES-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: joining files by hand, files that only share a folder, moving or renaming them together, and showing them as one item in the list.

## ZIP-FOUND — A found ZIP file opens where the search found something

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/zip-found.md) and ZIP-FOUND-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: showing a found file's picture at once, and jumping from one match to the next.

## LIST-PICTURES — Pictures beside the names in the list

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/list-pictures.md) and LIST-PICTURES-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: collages for folders, other picture sizes, and a larger picture under the pointer.

## MOVE-TOGETHER — Move to a new folder

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/move-to-new-folder.md) and MOVE-TOGETHER-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: choosing another library for it in one step.

## PREVIEW-TAGS — Typing tags in the preview window

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/preview-tags.md) and PREVIEW-TAGS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: notes in the preview window.

## FOLDER-PICTURES — Pictures of folders

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/folder-pictures.md) and FOLDER-PICTURES-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: the chosen pictures in the JSON backup, and choosing one for a folder further up.

## CARD-SIZE — Card size

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/card-size.md) and CARD-SIZE-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: sharper pictures for the largest cards on screens with fine pixels.

## SUGGESTED-TAGS — Suggested tags

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/suggested-tags.md) and SUGGESTED-TAGS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: suggestions for several selected items at once; **Tags from names…** does that for names.

## MODEL-COLORS — Models in their colors

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/model-colors.md) and MODEL-COLORS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: colors of PLY scans and pictures on surfaces; painting finer than one triangle.

## FOLDER-TREE — Folder tree

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/folder-tree.md) and FOLDER-TREE-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: numbers of files in the tree; which folders were unfolded is forgotten when the app closes.

## MODEL-VIEW — Sides, turning and measuring in the 3D view

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/model-view.md) and MODEL-VIEW-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: remembering how a model was turned; angles and diameters.

## COMPARE — Compare two files

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/compare.md) and COMPARE-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: more than two files at once; showing what changed inside a model or picture.

## PLATES — The plates of a sliced project

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/plates.md) and PLATES-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: drawing one plate alone in the 3D view; the plates of PrusaSlicer, which keeps only one per file.

## EMPTY-FOLDERS — Find empty folders

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/empty-folders.md) and EMPTY-FOLDERS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: deleting without a question; folders that hold nothing but links.

## PREVIEW-NOTES — Notes in the preview window

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/preview-notes.md) and PREVIEW-NOTES-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: writing notes in the preview window; they are still written in the details panel.

## OPEN-FOLDER — The open folder in the details panel

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/open-folder-panel.md) and OPEN-FOLDER-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: changing tags and notes of the open folder there; select it in the folder above for that.

## MODEL-VOLUME — Volume and weight of a model

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/model-volume.md) and MODEL-VOLUME-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: other plastics than PLA; an estimate with walls and infill, which is the work of a slicer.

## SORT-TO-FOLDERS — Sort items into folders by a tag

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/sort-into-folders.md) and SORT-TO-FOLDERS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: sorting by two groups at once (folders inside folders); sorting items of several folders together; doing it by itself for new files.

## TAGS-FROM-FOLDERS — Tag files by the name of their folder

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/tags-from-folders.md) and TAGS-FROM-FOLDERS-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: new files that come into such a folder later get nothing by themselves; a tag from two levels of folders at once.

## CARD-VIEW — Choose from where a card shows a model

**Status:** Implemented on 2027-01-02 on `feature/library-tools`. The app on Windows is untested. See the [design](design/card-view.md) and CARD-VIEW-01 in the [manual test plan](manual-test-plan.md).

The owner gave time for features and left the choice open. Not included: models inside ZIP files; zoom and the middle of the view; the same view for several models at once; not in the JSON backup.

## Broader deferred capabilities

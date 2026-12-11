# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development commands

Run commands from repository root. Use Node.js 24+ and pnpm 12 (`packageManager` pins `pnpm@12.4.2`); install with `pnpm install --frozen-lockfile`.

| Task | Command |
|------|---------|
| Browser-only development | `pnpm dev` |
| Native desktop development | `pnpm tauri dev` |
| Frontend type check and production build | `pnpm build` |
| Type check without building | `pnpm exec tsc --noEmit` |
| Preview built frontend | `pnpm preview` |
| Full frontend test suite | `pnpm test` |
| Watch frontend tests | `pnpm test:watch` |
| One test file | `pnpm exec vitest run src/catalog.test.ts` |
| One named test | `pnpm exec vitest run src/catalog.test.ts -t 'parses required tags and NOT tags'` |
| Named test output | `pnpm exec vitest run --reporter=verbose` |
| Rust format check | `cargo fmt --manifest-path src-tauri/Cargo.toml --check` |
| Rust lint | `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` |
| Rust test-profile compilation/tests | `cargo test --manifest-path src-tauri/Cargo.toml` |
| Native release executable only | `pnpm tauri build --no-bundle` |
| Native bundles for current host | `pnpm tauri build` |

No frontend lint script or ESLint configuration exists; TypeScript checking is not a substitute for linting. Rust tests cover app-data settings and read-only scanner/path behavior; native picker/platform interactions still require manual tests. Use `pnpm exec vitest` when passing runner flags such as `--reporter`; pnpm can consume them when passed to `pnpm test`.

Native commands need Rust stable and Tauri platform prerequisites. For Homebrew-managed Rust missing from PATH, use `export PATH="$(brew --prefix rustup)/bin:$PATH"`. See `README.md` for Xcode Command Line Tools, Windows C++/WebView2 setup, and cross-target builds. Frontend output is `dist/`; native executables and bundles are under `src-tauri/target/release/` and `src-tauri/target/release/bundle/`. Windows/Intel builds and signed installers remain unverified.

## Current implementation boundary

MVP code includes sidecar tags, confirmed grouped bulk editing, filters/saved searches, native open/reveal/copy, fresh metadata validation, explicitly confirmed same-folder reconnect and native-selected new JSON backups. Windows, Intel macOS and OneDrive release acceptance remain unverified. Libraries approved through Rust picker; roots/active library persist in app-data. Rust scans files/folders and per-directory manifests off-thread. Single-row edits write only owning sidecar, never asset contents/paths. Notes editing exists (`editNotes` / `edit_notes`, same sidecar rules as tags) but is not tracked as a usage event; import, asset rename/arbitrary moves and permanent delete remain deferred. Explicit confirmed Delete now moves selected scan-authorized items to system Trash / Recycle Bin, with no permanent-delete fallback and no remaining-sidecar writes. Details preview allows bounded UTF-8 text (64 KiB) and raster image (8 MiB) reads only through approved asset IDs; HTML/SVG execution and general filesystem access remain prohibited. Repair only transfers valid missing metadata to explicitly selected untagged same-folder regular file, preserving UUID/tags/notes; no file matching/hash or asset operation. Export destination accepted exclusively from Rust native save picker, new JSON only, never existing asset/sidecar overwrite. Bulk edits preflight all targets, write once per owning sidecar and return completed assets plus error on later failure; no cross-directory transaction/rollback. Confirmed whole-library tag/prefix-group rename (fresh read-only preview scan, then apply by opaque preview ID) rewrites only matching tags in editable rows' owning sidecars, once per sidecar, sequentially, stops at the first failed write and returns exact committed/failed/unattempted rows; missing/blocked rows are skipped and listed, unreadable metadata is disclosed. It has no undo and no cross-directory or sidecar-plus-settings atomicity. Saved searches/active query migrate only after every eligible sidecar commits. If sidecars commit but the saved-search write fails, native keeps an in-memory, session-only retry proof (gone on app close, library removal or a later rename overwrite; dismissing the UI notice does not clear it; nothing is persisted). An unresolved partial/settings-failed notice blocks update installation until a complete retry, a library change, or Dismiss notice (offered only once a retry preview shows nothing to migrate or the proof is rejected), so a still-failing partial rename blocks updates until library switch or restart. Rename source and automated tests exist but all UI evidence is jsdom; native WKWebView, Windows and Intel macOS acceptance is unverified. Saved searches persist in app-data settings with backward-default empty list, never library metadata. App theme is a strict lowercase preset in app-data settings, defaults to workshop for legacy installs; set_app_theme returns committed state and shared settings mutation rolls it back on failure. Row ID stays path-derived; metadataId stores durable sidecar UUID. Selection/filters/layout session-only. Browser mode requires desktop, no silent demo rows. Preserve deduplicated UI: library identity in sidebar, single catalog progress/Rescan. Usage analytics are opt-in and off by default: consent (`undecided` default, `granted`, `declined`) and a random client ID (only while granted) live in app-data settings, and Rust `src-tauri/src/usage.rs` sends one allowlisted event per request to the Cloudflare Worker in `usage-proxy/`, which forwards to GA4 Measurement Protocol without IP or client headers and adds country. The endpoint comes only from `TAG_ASSET_MANAGER_USAGE_ENDPOINT` at build time, so builds compiled without it never ask or send (forks; `pnpm tauri dev` unless the variable is set in that shell). `track_usage` and `set_usage_consent` are the only commands; native reports the effective choice and a "stopped, not saved" flag in `LibraryState.usage` (`available`, `consent`, `saved`), so the frontend keeps no copy. Turning off stops sending at once even when the choice can't be saved, and update installation is blocked while an opt-out isn't saved. Release builds register `tauri-plugin-single-instance` first (opening the app again focuses the existing window); `pnpm tauri dev` doesn't, so a dev build beside an installed copy with sharing on needs `--config` with a separate identifier, because it shares the settings file. Never track paths, names, tags, notes, search text or library IDs; notes editing, rescan, validation and failures stay untracked. Policy and catalog: `docs/privacy-policy.md`, `docs/usage-analytics.md`. Background refresh keeps the catalog current without Rescan: `src-tauri/src/watch.rs` watches the active library (notify `=9.0.0`, FSEvents on macOS) while the window is visible, and `refresh_library` rescans off the backend lock and compares a catalog token (SHA-256 over the sorted rows and issues, `ScanResult.catalogToken`), so an unchanged library leaves rows, settings and rename previews untouched. Watch alerts are only hints with their own junk filter (trash and index folders, `.DS_Store`, `Thumbs.db`, our own temporary files, the app's data, local-data and cache folders); safety rescans on focus, on becoming visible, every 5 minutes, and every 60 seconds when watching is unavailable (network volumes, file system names starting `CloudMounter/`, watch errors) never depend on the watcher. Watch errors and dead watches are not always reported (a Windows root rename or delete-then-recreate can go silent; FSEvents has no error channel), so no document may claim they are detected. `TAG_ASSET_MANAGER_MAC_WATCHER` (build time, shared parser in `src-tauri/src/watch_flag.rs`) turns the macOS watcher off with `off`; empty, unset or `on` mean on, and `build.rs` fails the build on anything else. Release workflows pass repository variable `MAC_WATCHER` (unset means on) beside `USAGE_ENDPOINT`.

`fixtures/sample-library/` contains inert model placeholders, manifests, Unicode path and intentional missing reference. Fixture tests read JSON separately; app scans fixture only when explicitly chosen. Rust parses sidecars separately from displayed asset listing and reports malformed/missing/duplicate states; never repairs during scan. Mutate fixture copies only in native tests, not repository fixture.

## Architecture

React mounts through `src/main.tsx`. `src/App.tsx` owns session state for browse views/query, current folder path, navigation history, selection, sorting, virtualized viewport, column layout and inspector. `src/folderBrowse.ts` projects recursively scanned assets into direct children and breadcrumbs; UI shows only current folder level while backend retains recursive scan index. Folder double-click navigates in app; explicit native Open opens OS folder. Filtering/counts/issues are scoped to current folder. `src/types.ts` mirrors native Asset/LibraryState/ScanResult/ScanProgress/AppError DTOs. `src/native.ts` uses invoke plus Channel; `src/useLibrary.ts` serializes metadata/settings operations, applies committed partial bulk results and rejects stale scan responses. Search/theme preference changes do not clear/rescan catalog. Theme tokens apply at document root so menus rendered through portals inherit the selected palette; src/themes.ts defines light presets and dark Midnight. `src/savedSearches.ts` serializes/validates query/view/match mode/kind; dialogs own draft/confirmation UI only. UI changes belong in App; parser/filter/sort logic stays independent of React in catalog. `src/tagRename.ts` owns rename mapping normalization and the saved-search/active-query rewrite on top of the catalog tokenizer, and refuses a destination that would change a query's meaning before any preview; `src/components/TagRenameDialog.tsx` owns draft/preview/confirm/outcome UI and receives every effect as a callback; the `useLibrary` rename operations share the single-flight operation lock, apply only committed rows and rewrite the active query by compare-and-set. App opens sidebar tag/prefix-group rename menus from right-click, ContextMenu key and Shift+F10 through the body portal, and holds unresolved outcome notices in session state only. `src/backgroundRefresh.ts` is the pure refresh scheduler and blocked predicate; `useLibrary` owns the scheduler, the watch lifecycle (token-filtered signals, unwatch on hide/switch/late arm, re-arm only for transient reasons or once a refresh or manual scan reads the folder again after a folder failure; arms run one at a time, waiting at most 10 s for the previous one, and signals sent before an arm resolves are replayed for its token) and `refreshQuietly`, which applies a `changed` result only for the same library, operation epoch and unblocked UI and never touches scanning, progress or usage. Every committed local row change (tag, notes, bulk, delete, rename apply) clears the applied token, so the next refresh returns rows even if the disk reverted. Native "rescan before…" errors listed in `src/staleMessages.ts` (pinned to `fixtures/stale-messages.json`, itself pinned to the Rust sources) trigger one in-operation refresh in tag, notes, bulk and delete paths, which then return `{ status: "stale-refreshed" }`; rename errors stay unmapped. App builds a synchronous `getRefreshBlocked()` from dialogs, menus, drafts and saves (inline tag drafts read from the DOM; drafts are App state keyed by asset ID so a remount keeps them; the update guard reads that state instead, so a draft in an unmounted row still blocks an install; a draft pause text shows only while the hook reports `refreshHeld` and that draft is the only blocker), pushes it every commit, anchors the scroll position and restores lost row focus after rows change, and shows refresh status beside Last scan.

Rust `src-tauri/src/main.rs` delegates to `src-tauri/src/lib.rs`, which registers backend library commands. `src-tauri/src/backend.rs` owns picker, root authorization, settings and scanner. `src-tauri/capabilities/default.json` grants only `core:default` plus read-only `core:app:default` app metadata for the version display; dialog/opener/clipboard plugins used from Rust, no broad frontend filesystem/dialog/opener/clipboard grants. `src-tauri/src/milestone5.rs` contains native actions, read-only validation, recovery and create-only backup publication; milestone5_tests.rs tests dispatcher/writer abstractions without opening user assets. Native API accepts library IDs rather than arbitrary requested paths. Manifest module owns strict parse/normalization/revisions/atomic replacement; edit_tags accepts library ID, asset row ID, expected revision, add/remove tag arrays. No arbitrary frontend filesystem API. Tagging leaves asset contents/paths unchanged; asset_operations.rs owns explicit Trash and bounded preview exceptions with injected dispatcher tests. Stop cancels scan cooperatively during traversal/metadata merge; stale UI results discarded. `cancel_scan` is async (`cancel_scan_domain` holds the sync logic). `refresh_library` registers like a scan, validates the root and traverses with no backend lock held (only the app-data settings write in `commit_scan` takes it, as in `scan_library`), returns `unchanged`/`changed`/`stale`/`cancelled`, and is a settings-writing native operation that deliberately runs outside the hook's operation lock and is cancelled whenever the UI is blocked. Never make a library-volume file system call under `Inner` on background paths. `WatchState` holds one active watch plus a token fence: `watch_library` allocates a token on entry and installs only above the fence and the active token; `unwatch_library` and the disarm wrappers in `activate_library`/`remove_library`/`choose_library` (only on success and only when the active library changed) fence older tokens, and dropped watchers are released in `spawn_blocking`, never under a lock or on the main thread. `WatchState` and `BackendState` locks are never held together. Catalog Up belongs in toolbar; folders always precede files. Target revision excludes unrelated entries; exact fresh bytes rechecked before replace. Missing/blocked rows cannot tag-edit; valid missing rows can request revision-bound manual reconnect only. `src-tauri/src/tag_rename.rs` (tests in `src-tauri/src/tag_rename_tests.rs`) owns `preview_tag_rename`/`apply_tag_rename`: preview is a cancellable read-only whole-library scan that never persists scan summary, native `RenameState` in backend `Inner` holds opaque-ID previews and retry proofs, and apply takes library ID plus preview ID only, rechecks bound revisions/sidecar bytes and holds the backend mutex through sidecar commits and the settings write (never call `BackendState::mutate` or `upsert_saved_search_domain` there). The Rust suite reads `src/components/TagRenameDialog.tsx` through `include_str!` to pin the native rejection wording its classifier regexes depend on, so changing either side alone fails a Rust test. No optimistic frontend metadata. Native operations serialized through hook, validation/export outputs reset on library changes. Row context menu uses document-body portal and ignores layout scroll; user wheel/Escape/outside interaction closes it. `UsageState` (own mutex, `usage.rs`) and `BackendState` locks are never nested: `UsageState` never takes the backend lock and is never called with it held, and `set_usage_consent` saves through the non-blocking `BackendState::try_update` (busy/failed carry no `usage`), so it can't wait on a scan or Validate metadata. `UsageEvent` is a closed enum with no `String` field; `usage-events.json` is pinned on all three sides (Worker, Rust `include_str!` test, Vitest), as are `fixtures/usage-payload.json` (one golden body per event) and `fixtures/usage-consent-result.json` (the consent command's result JSON), so changing one side alone fails a test. The allowlist only grows, and the Worker deploys before any merge that adds to it, because installed copies and the deployed Worker can't be updated together. Release workflows pass repository variable `USAGE_ENDPOINT`, checked by `scripts/check-usage-endpoint.mjs`. Do not add the GA `api_secret` to the app or repository (Worker secret only), and do not loosen the CSP or frontend capabilities for analytics.

`src-tauri/tauri.conf.json` runs `pnpm dev` before native development and `pnpm build` before native release, consuming `../dist`. `vite.config.ts` wires React and Tailwind CSS v4, fixes development at `http://localhost:1420` with `strictPort`, and excludes Rust sources from Vite watching. Do not start a second Vite server on that port when using `pnpm tauri dev`. `src/App.css` imports Tailwind and bundled fonts; runtime needs no remote font service.

`vitest.config.ts` limits discovery to src tests to avoid nested worktree copies. Vitest uses Node by default; `src/App.test.tsx` opts into jsdom with its file-level environment directive and uses Testing Library. Fixture tests use Node filesystem APIs against repository fixtures only.

## Search behavior

`src/catalog.ts` owns query parsing and in-memory catalog operations. One stored query string (`filters.query`, used by saved searches, rename and native) holds both tags and name text; the UI splits it. The search box shows and edits only the name text (`queryNameText`/`withNameText`: the quoted tokens, rewritten as one quoted token at the end, typed quote marks dropped). Tags are set only from the sidebar: a click requires the tag, the right-click menu's Exclude tag / Stop excluding tag excludes it, and tags the query uses that the current folder lacks are listed with count 0 so they can be turned off. The X clears the name text only; Clear filters clears query, match mode and kind. Required tags default to AND; Any mode uses OR for required tags only. Excluded tags and name text always required. Kind filtering combines with browse view/query:

- Unquoted tokens require exact tags, including plain tags without `:`. Matching trims whitespace and ignores case on both sides; `Favorite` requires tag `favorite`, not a filename substring.
- `-status:printed` excludes that exact tag.
- Quoted phrases such as `"Flexi Dragon"` match item names only: every whitespace-separated word must appear in `asset.name`, case-insensitively and in any order. Folder path text is ignored. Negative text (`-"…"`) is not part of the language and stays literal text.

Saved searches whose quoted text holds `/` or `\` (`hasPathText` in `src/savedSearches.ts`) prompt a sidebar offer to keep only each phrase's last path segment (`migratePathText`); updates go through `saveSearch` one at a time, and "Not now" lasts for the session per library.

Rename rewrites queries only in `src/tagRename.ts` with this tokenizer: required and excluded tag tokens whose value maps are replaced in place, quoted name text and whitespace never change, and a destination that alters the parse (whitespace, leading quote or minus, role change) blocks the rename before preview. Merging into an existing tag changes what migrated searches match (an excluded term also excludes rows that already had the destination). Native never parses or rewrites queries; do not add a Rust port. Keep these semantics distinct when changing query handling. `src/catalog.test.ts` covers parser/filter/sort helpers; `src/App.test.tsx` covers UI interaction; `src/fixtures.test.ts` covers repository fixture consistency.

## Metadata persistence

`docs/metadata-format.md` specifies version-1 per-directory `.asset-tags.json`; no authoritative global path database. Entries use `.` or direct-child basenames with stable UUIDs, tags and optional notes; folder tags do not inherit. New folder tags use self `.`; existing parent folder entry honored if no self entry exists. Both-present ownership conflicts block edits and remain for later manual reconciliation. Scans generate no UUID or sidecars; first explicit metadata edit assigns identity. Preserve existing UUID/notes/unknown fields/stale entries. Rename follows the same rules: targets are rows with existing identity and matching tags, grouped by owning sidecar (root, self `.` or legacy parent), with no inheritance, and only targeted entries are normalized.

Future native work must authorize library roots in Rust, reject traversal/symlink escapes, preserve malformed manifests and stale references, and write sidecars atomically without modifying asset bytes or paths. Approved roots, UI preferences, and saved searches belong in local app-data. Invariant: any new native write path that changes metadata, scan snapshots or library state must invalidate pending rename previews by calling the rename state's mutation hook (`note_mutation`), or a stale preview could write against changed bytes. Background refresh staleness depends on the same hook: `refresh_library` reports `stale` when the rename generation moved during its scan, so a write path that skips `note_mutation` could let a refresh overwrite a newer snapshot. Read the metadata specification before implementing filesystem features.

`docs/progress-log.md` records milestone evidence and pending scope; `docs/manual-test-plan.md` separates current read-only native acceptance from future metadata/platform checks. Browser smoke results do not prove native WKWebView interaction.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **tag-based-asset-manager** (1834 symbols, 4179 relationships, 155 execution flows). Use the GitNexus MCP tools to understand code, assess impact, and navigate safely.

> Index stale? Run `node .gitnexus/run.cjs analyze` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? `npx gitnexus analyze` (npm 11 crash → `npm i -g gitnexus`; #1939).

## Always Do

- **MUST run impact analysis before editing any symbol.** Before modifying a function, class, or method, run `impact({target: "symbolName", direction: "upstream"})` and report the blast radius (direct callers, affected processes, risk level) to the user.
- **MUST run `detect_changes()` before committing** to verify your changes only affect expected symbols and execution flows. For regression review, compare against the default branch: `detect_changes({scope: "compare", base_ref: "main"})`.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- When exploring unfamiliar code, use `query({search_query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `context({name: "symbolName"})`.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method without first running `impact` on it.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit changes without running `detect_changes()` to check affected scope.

## Resources

| Resource | Use for |
|----------|---------|
| `gitnexus://repo/tag-based-asset-manager/context` | Codebase overview, check index freshness |
| `gitnexus://repo/tag-based-asset-manager/clusters` | All functional areas |
| `gitnexus://repo/tag-based-asset-manager/processes` | All execution flows |
| `gitnexus://repo/tag-based-asset-manager/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
|------|---------------------|
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->

## Agent Orchestration

### Model Routing

- Use Opus as the primary model for planning and synthesis.
- Delegate independent, bounded work to Sonnet.
- Use Haiku for mechanical research.
- Use Fable only when architectural ambiguity warrants its cost.
- Verify every agent's output before relying on it.

### Agent Worktree Lifecycle

- Clean up agent-created worktrees only after the agent's task is complete and its changes are committed and pushed.
- Then remove that agent-created worktree immediately, run `git worktree prune`, and verify `git worktree list` has no stale agent-created worktrees.
- Never remove active or user-created worktrees.

### Background Work

- Always tell the user when they must wait for a subagent or background task to finish before sending the next message.
- Name what is still running and what completion signal to expect. When nothing is pending, no notice is needed.

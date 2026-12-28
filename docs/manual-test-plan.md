# Manual test plan

## MVP scope

Use disposable test folders on Windows 11 and macOS (Apple Silicon and Intel). Scope: native approved scan, single/bulk tags, tag and prefix-group rename, All/Any/NOT and kind filters, saved searches, open/reveal/copy, validation, confirmed same-folder reconnect and JSON export. Also verify Stop cancellation, folders-first sorting, confirmed Trash / Recycle Bin, bounded Details previews and background refresh of outside changes. Permanent delete, moves to another library and renaming several items at once are not in the app. Inert model placeholders in `fixtures/sample-library/` are not printable models. Choose a copy explicitly through picker; never mutate canonical repository fixture during manual checks.

Record OS version, architecture, build, test ID, library location, expected/actual result and technical details. These cases are a plan, not execution evidence; see [progress log](progress-log.md) for checks actually run.

## Setup

1. Install Node 24+, pnpm 12, Rust stable and platform prerequisites from README.
2. Run `pnpm install --frozen-lockfile`, `pnpm test`, `cargo test --manifest-path src-tauri/Cargo.toml`, `pnpm build`.
3. Start `pnpm tauri dev`. Do not start separate Vite server on port 1420. Browser-only `pnpm dev` must show desktop-required state without local/mock data.
4. Use folder copies created for testing. Snapshot file bytes and metadata before scan; compare afterward. Do not intentionally alter app-data settings without backing up existing registration settings.

## Native acceptance — Windows 11 and macOS

| ID | Action | Expected result |
|---|---|---|
| M2-01 | First launch with no registered library | Welcome, enabled native Choose Library Folder, no fictional rows |
| M2-02 | Cancel picker | Registration, existing rows and active library unchanged |
| M2-03 | Select fixture library | Recursive scan index retains nested files/folders and root `.` for metadata; catalog shows only direct children at each level, excludes root `.` and manifests/junk; double-click folder enters it; breadcrumbs/Up navigate; sidecar tags/notes/UUIDs load; stale child listed missing |
| M2-04 | Add second folder; switch active library | One active at a time; no old rows/selection/progress leak |
| M2-05 | Quit/reopen | Registrations and active library retained from app-data; fresh scan starts |
| M2-06 | Remove registration; Cancel, Escape, then confirm | In-app dialog states that files and folders are not changed and how many of this library's saved searches are deleted. Cancel and Escape change nothing; confirm unregisters the library and deletes only its saved searches; all assets/manifests unchanged |
| M2-07 | Type `octopus articulated` in the search box, then the name of a folder the item sits in | Case-insensitive name match with every word required in any order; a folder name in the path matches nothing; tags never appear in the box; the box's X clears only the text |
| M2-08 | Sort, resize/hide columns, Shift/Ctrl/Command select, keyboard Enter | Dense table works; Name/Tags remain visible; details follow selection |
| M2-09 | Add/remove external asset, wait, then also Rescan | Background refresh shows the change without Rescan (refresh recovers; Rescan also works); removed selected asset leaves no stale inspector |
| M2-10 | Scan empty folder | Empty-library explanation; root row still available; count includes root |
| M2-11 | Scan many nested assets | Progress updates; window stays responsive; no duplicate scans by repeated Rescan click |
| M2-12 | Unreadable nested directory | Scan continues other entries, issue path/details under Needs attention |
| M2-13 | Library root disconnected/deleted | Recoverable error; no stale rows presented as fresh; registration retained |
| M2-14 | Symlink/junction/reparse outside library | Entry skipped/reported; no directory recursion through link |
| M2-15 | Replace approved root with symlink or changed canonical path | Rescan fails, does not follow replacement |
| M2-16 | Corrupt backed-up app-local settings | Startup error in app; original bytes preserved; no silent empty overwrite |
| M2-17 | Write failure in app-data | Clear error; registration not acknowledged as persisted; previous settings remain valid |
| M2-18 | Verify original fixture bytes/timestamps after scans/removal | No asset or manifest content/path changes |

## Single-item metadata acceptance

| ID | Action | Expected result |
|---|---|---|
| M3-01 | Scan copied fixture | Folder self-tags and model tags/notes/UUIDs visible; missing Fox reference retained |
| M3-02 | Add ` STYLE:Flexi ` by Enter on untagged `.3mf` row | `style:flexi` saved sorted/deduplicated in parent sidecar; UUID created once; asset bytes unchanged |
| M3-03 | Add/remove tag on folder | New folder own `.` manifest; no descendant tags inherited |
| M3-04 | Remove all tags then readd | Same UUID and notes retained; metadata entry not deleted |
| M3-05 | Restart and rescan | Tags/notes/UUIDs restored from sidecars, no global path catalog dependency |
| M3-06 | Check `animal` and `flexi` in the sidebar, then right-click `printed` and choose Exclude tag status:printed | AND/NOT matches manifest data; the excluded tag shows a minus and strike-through until Stop excluding tag; clicking a chip adds the filter without changing selection |
| M3-07 | Autocomplete suggestion versus typed-prefix Enter | Clicking suggestion selects full tag; Enter creates exact typed tag, not unwanted first suggestion |
| M3-08 | Break JSON, unsupported schema, invalid tag types/UUID/key | Visible blocked state/error; attempted edits preserve original manifest bytes |
| M3-09 | Rename/delete asset externally then rescan | Missing reference shown first and not removed by the scan itself; editing the missing target is blocked. Automatic cleanup may move or remove the entry later (see the CLEANUP rows) |
| M3-10 | Duplicate UUID or parent+self folder ownership conflict | Involved rows warning/blocked, no silent merge or write |
| M3-11 | Change target tags externally after scan then edit | No overwrite. If the change has not appeared yet, the edit reports "This item changed outside the app. The list is updated; try again." and the retry succeeds (refresh recovers; Rescan also works) |
| M3-12 | Edit two sibling rows sequentially | Both edits succeed without whole-library rescan; unrelated/latest entries preserved |
| M3-13 | Add unknown JSON fields/stale entries then edit valid row | Unknown fields, notes and stale metadata retained |
| M3-14 | Deny sidecar write/replace or disconnect during edit | Clear error, old manifest preserved, input retained, no optimistic chips |
| M3-15 | Sidecar symlink/hardlink or unsafe asset traversal | Reads/writes rejected before following unsafe metadata path |
| M3-16 | Scan without edits | No manifest or UUID created; no asset content read/changed |
| M3-17 | Inspect UI during save | Single-item controls busy; registration/rescan cannot race edit; no bulk mutation |
| M3-18 | Add `oole:identity`, `material:pla`, `oole:identity:brand` and `favorite` to copied fixture | Alphabetical groups `favorite`, `material`, `oole`; labels `favorite`, `pla`, `identity` and `identity:brand`; no default groups or Other bucket. Clicking `identity` filters exact `oole:identity`, not `oole:identity:brand`. Groups follow current folder and disappear when their last tag is removed |

## Bulk tags and saved-search acceptance

| ID | Action | Expected result |
|---|---|---|
| M4-01 | Select two rows, open bulk dialog, type tags and press Enter | Draft tags/count/summary shown; no native writes before Confirm |
| M4-02 | Cancel or Escape bulk dialog | No sidecar changes; selection retained |
| M4-03 | Confirm add/remove for multiple files sharing sidecar | One atomic sidecar replacement; UUID/notes/stale/unknown entries preserved |
| M4-04 | Select folder and direct child together | Self `.` and child changes merged in same manifest; no duplicate identity |
| M4-05 | Include missing/blocked/stale selected row | Entire preflight rejected before any writes, no silent skipping |
| M4-06 | Fail replacement in second directory | Earlier completed rows stay saved; error identifies completed/selected count; failed original sidecar unchanged |
| M4-07 | Change selection behind modal or rescan/switch library | Targets frozen; rescan/library changes cancel stale dialog; no writes to unintended targets |
| M4-08 | Required tags All versus Any, exclusions and name text | Any changes positive tag combination only; NOT/name text still required; no required tags allows all; Clear filters resets text, tags, match mode and kind |
| M4-09 | Filter files/folders plus Untagged/Needs attention | Filters combine consistently; root counted as folder |
| M4-10 | Save named query/view/mode/kind then restart | Same filters load from local app-data; no library metadata changed by saving |
| M4-11 | Update search explicitly, rename; Delete… then Keep search, Delete… then Escape, Delete… then Delete search | Update replaces filters; rename preserves stored filters; Delete… only shows an in-app second step; Keep search and Escape keep the search and the dialog; confirmed deletion changes app settings only |
| M4-12 | Duplicate/empty names, invalid settings filter type, settings write failure | Clear errors, drafts retained, prior registrations/searches preserved |
| M4-13 | Two libraries with saved searches | Searches scoped per library; remove registration removes its searches only, no assets/sidecars deleted |
| M4-14 | Save/search changes during tag save | Controls serialized; no hidden race or catalogue-clearing rescan |
| M4-15 | Upgrade with a saved search holding folder path text such as `favorite "Models/Gear"`; choose Not now, switch libraries and back, restart, then Update to names | Sidebar offer names the count; Not now hides it for that library until the app restarts; Update rewrites it to `favorite "Gear"` in app-data, keeps tags, view, mode and kind, and the offer disappears |

## Native actions, validation and recovery acceptance

| ID | Action | Expected result |
|---|---|---|
| M5-01 | Double-click ordinary file/folder, inspector Open, context menu Open | OS default application opens exact validated asset; no shell concatenation |
| M5-02 | Reveal file/folder in Finder/File Explorer | Correct item selected/revealed; Unicode/spaces preserved |
| M5-03 | Copy full/relative path from inspector/menu | Native clipboard receives exact path; missing actions disabled or visible error, no silent browser fallback |
| M5-04 | Remove selected asset externally then invoke action | Recoverable missing error; no guessed alternate target |
| M5-05 | Double-click tag/input/remove control | Tag action only, never unintentionally opens asset |
| M5-06 | Validate clean library then malformed/missing/duplicate/invalid/unreadable cases | Fresh report with paths/details; zero changes to files/manifests/settings |
| M5-07 | Place likely metadata conflict copy | Excluded from ordinary assets, attention report; no auto-merge/delete |
| M5-08 | Choose missing entry, request reconnect candidates | Same-folder untagged regular files only; occupied metadata identities/directories/links excluded |
| M5-09 | Cancel reconnect review or Escape | Original manifest bytes unchanged |
| M5-10 | Confirm reconnect | UUID/tags/notes/unknown data transferred to explicit target; asset bytes/paths unchanged; source stale key removed only as repair |
| M5-11 | Source reappears, stale revision, target gains identity or changes folder/link | Repair rejected, original preserved; no automatic matching |
| M5-12 | Write failure or refresh failure after reconnect | Write failure original preserved; postcommit refresh failure explicitly says reconnect saved and asks rescan |
| M5-12a | Delete a tagged file outside the app, rescan, choose Remove missing entry at once (before automatic cleanup acts), Cancel, then confirm | Cancel leaves manifest bytes unchanged; confirm removes only that key, keeps other entries/unknown fields and asset bytes, clears the issue; file reappearing or stale revision is rejected |
| M5-13 | Export to native-selected new JSON path then cancel next picker | Valid metadata-only backup with assets/issues/manifest raw bytes; cancellation neutral, no new file |
| M5-14 | Export to `overwrite-check.json` in disposable backup folder; record SHA-256; export again to exact same folder and manually enter `overwrite-check.json` instead of fresh timestamped default; also test asset/sidecar/symlink destinations | Backup refuses overwrite, original SHA-256 unchanged. Saving a new timestamped name does not exercise collision handling |
| M5-15 | Inject publish failure/unsupported filesystem | Error with path/details, no partial backup or overwrite, temp cleanup attempted |
| M5-16 | Validate/export/repair while scan/tag/settings busy | Mutations serialized; reports and dialogs cannot leak across switched libraries |
| M5-17 | Build/install Windows and macOS bundles from host commands | App launches offline, assets remain in place, persisted tags readable after restart |

Native debug reconnect UI was exercised on synthetic assets on 2026-10-07: eligible same-folder candidates, Cancel/Review no writes, explicit transfer preserving UUID/tags/notes/unknown fields and restart persistence passed. Reveal native action completed without error; exact Finder selection unverified. Host Accessibility unavailable: native picker/save-panel UI not automated; Clipboard/Open skipped to preserve existing host state. See [progress log](progress-log.md) for evidence and remaining manual gates.

## Catalog controls, Trash and preview acceptance

| ID | Action | Expected result |
|---|---|---|
| UI-01 | Enter nested folder; collapse sidebar; click Up in catalog toolbar | Up remains available beside table actions, navigates parent; disabled at root and while busy |
| UI-02 | Sort all columns ascending/descending | Every folder precedes files; chosen order applies within each group |
| SCAN-02 | On a OneDrive (or other cloud or network) library of a few thousand files: quit and start the app again; then Rescan; then switch to another library and back | On start-up the rows appear at once with "Showing the catalog saved …" while the scan runs; folders can be opened but nothing can be edited, opened, previewed or deleted until the scan finishes; the rows then update in place. Rescan keeps the rows on screen with "Showing the earlier results…". Note the time of each scan against v0.18.0 on the same folder |
| SCAN-03 | Turn the Mac's network off, start the app on a OneDrive library whose files are online-only | The saved rows show, then the scan's error replaces them; nothing is written to the library |
| SCAN-04 | Remove a library from the app | Its file in the app data folder's `catalogs` folder is gone; adding the same folder again shows no saved rows until its first scan |
| SCAN-01 | Stop a large scan during traversal or sidecar loading | Partial rows discarded, visible Scan stopped state; Choose library and active selector unlock; late results/progress cannot replace new library |
| SCAN-02 | Stop then immediately choose another folder; cancel picker; Rescan | Cancel picker preserves registration; new scan resets stopped state; no stale cancellation error from previous library |
| TRASH-01 | Context Delete, inspector Delete or Delete selected; Cancel/Escape | Exact target list; no native Trash operation before Review and explicit final confirmation |
| TRASH-02 | Confirm disposable file/folder selection | System Trash / Recycle Bin receives exact targets; folder contents and contained sidecars included; in the sidecars that stay, only the trashed items' entries are removed, with a new `updatedAt`; completed rows removed from UI and no Missing row appears |
| TRASH-03 | Root, missing, unsafe link/reparse, modified file or overlapping folder/child selection | Rejected before first move; no permanent-delete fallback; untouched targets remain |
| TRASH-04 | Inject later-target failure; restore completed target via OS file manager then Rescan | Completed moves reported and never rolled back silently; unprocessed targets remain; an item restored to the same place within 30 days gets its UUID, tags and notes back from the app's copy after a scan and a short wait |
| TRASH-05 | macOS: in a library under iCloud Drive or Documents with iCloud on, make four small uploaded files online-only (`ls -lO` shows `dataless`; in Finder choose Remove Download), select all four and Delete | The files go to iCloud's trash without a download alert and stay online-only. If the system refuses, the dialog ends with the system's error and "Finder was not asked…", never an alert that blocks it |
| PREVIEW-01 | Select UTF-8 text, PNG/JPEG/GIF/WebP | Details shows bounded text/image; text limit 64 KiB, image limit 8 MiB; no writes |
| PREVIEW-02 | Select another row/library before preview returns | Old content never shown under new selection; errors explicit; missing/folder/unsupported types not read as executable content |
| PREVIEW-03 | Large image, invalid UTF-8, HTML/SVG, IGES/PDF, symlink replacement | Clear unavailable/unsupported/error state; no HTML execution or broad frontend filesystem permission |
| PREVIEW-04 | Select a 3MF from Bambu Studio, PrusaSlicer and OrcaSlicer, a binary and a text STL, and an OBJ | Details draws each model in a 3D view with its size in mm and triangle count; drag rotates, scroll zooms, right-drag pans, Reset view restores; colours are not shown; no writes |
| PREVIEW-05 | Press Space on a focused text, image and model row, then Space and Escape; press Space on an IGES, PDF and folder row; press Enter on a model row | Space selects the row and opens the preview window for text/image/model only; Space or Escape closes it and focus returns to the row; Space on a focused Reset view button doesn't close; Enter only selects |
| PREVIEW-06 | Model over 128 MiB, over 3,000,000 triangles, encrypted or damaged 3MF, a 3MF with a DOCTYPE, a model changed after the scan | Clear message naming the limit or the problem; the changed model reloads after the background refresh; no partial model is drawn |
| PREVIEW-07 | Select a large model, then another before it loads; open the window on a model while a tag save runs | Only the last model is drawn and the older read stops; a drawn model stays during the save; the window and the panel parse the model once |
| PREVIEW-08 | Midnight theme, VoiceOver/Narrator, a machine without WebGL | The 3D view and window follow the theme; the canvas and Close preview are announced; without WebGL the panel says the 3D view isn't available |
| PREVIEW-11 | Select a PDF (several pages, one with a large page size, one with embedded and one with non-embedded fonts, one with CJK text, a scanned one), then press Space | The details panel and the window show page 1 whole, fitted to the frame; Previous and Next move between pages and stop at the ends; "First 50 of N pages" shows for a longer file; a password-protected or damaged PDF names the problem; no network request, no console error; a PDF over 32 MiB says so |
| PREVIEW-12 | Select a .docx with headings and a table, a .xlsx with dates, formulas and a hidden sheet, a .xls, a .pptx whose slides were reordered, then press Space on each | docx shows headings, paragraphs and table rows as text; xlsx and xls show tabs for visible sheets, dates as dates and a "Showing the first … rows" note when cut; pptx lists slides in deck order; none shows formatting or images |
| PREVIEW-13 | Select a password-protected .docx and .xlsx, a damaged .pptx, an Office file over 32 MiB, and a .docx with a table nested in a cell | Protected files say so; damaged and oversize files name the reason; the nested table reads as text of its cell; the app stays responsive while a large workbook is read |
| PREVIEW-14 | Select and press Space on an MP4 (H.264/AAC) with its index at the start, one with it at the end, a long (over 1 GB) MP4, a MOV and a WebM; play, pause with Space on the player, drag the seek bar to the end and back, close with Escape | Each shows its length and size without playing; nothing starts by itself; playback, pausing and seeking work and start quickly even on the large file; Space on the player does not close the window, Escape does and the sound stops; Activity Monitor or Task Manager shows the app reading only what is played, never the whole file |
| PREVIEW-15 | Select an AVI, an empty .mp4, a video whose codec the web view lacks (HEVC on Windows without the extension, ProRes), and a video that is replaced or deleted while it plays | Each says why it can't be played; a replaced or deleted video stops with an error and the list refreshes; no other preview is affected |
| PREVIEW-16 | Select a BMP, ICO, AVIF and SVG image (an SVG containing a script and an external link), and a PNG near 32 MiB | Each is drawn; the SVG's script never runs and its link isn't followed; the large PNG draws without freezing the app; an image over 32 MiB says so. Then, in the dev tools or by watching the console, confirm no Content-Security-Policy error appears for any preview (video, PDF, image) |
| CARDS-01 | In a library with photos, PDFs, MP4/MOV/WebM videos, STL/3MF/OBJ/STEP models, Office files, text and folders, switch from List to Cards, then scroll the whole folder | Photos, PDF first pages, a video frame and models appear as thumbnails; Office, text, zip and unplayable video keep the default icon; the selection, the sort and the folder stay the same when switching back to List; nothing freezes while scrolling; List is the layout again after restarting the app |
| CARDS-02 | In Cards, open a folder holding images and models; open one holding only text files; an empty one | The first folder shows a collage of up to four of its files with a small folder mark; the other two show the folder icon |
| CARDS-03 | In Cards: click, Ctrl/Cmd-click, Shift-click, arrow keys, Home, End, Enter, Space on a PDF and on a STEP file, double-click a folder and a file, right-click a card | Selection, the bulk bar, the preview window (PDF yes, STEP no), in-app folder navigation, the system open and the context menu behave as in the list; arrows move focus only, and Tab enters the grid on one card |
| CARDS-04 | In Cards, play a video in the details panel, then scroll a folder with 30+ videos and press play again | The playing video keeps playing while thumbnails load (they use their own list of streaming addresses) |
| CARDS-05 | In Cards, select a 3D model while a folder of other models is still drawing its thumbnails | The details panel's model loads and is not cancelled by the thumbnails; no `Content-Security-Policy` error appears for any thumbnail (data URLs only) |
| CARDS-06 | Resize the window narrow and wide, and try each theme including Midnight | Cards re-flow between 1 and many columns with nothing clipped; the selected card, tag chips and the problem badge ("Missing", "Review", "Metadata issue") stay readable in every theme |
| CARDS-07 | In Cards, open a folder with MKV files: H.264, H.265, one with DTS sound, VP9, a damaged one, one shorter than two seconds and one over 1 GiB; also a folder that holds a subfolder with MKV files. Then play one in the details panel | Each shows a frame from one second in (the middle of a very short clip) and the subfolder shows a collage; the large one asks nothing. On macOS VP9 keeps the icon, as does the damaged file everywhere. A film that is black at that moment is covered by CARDS-08. The played film has its full length and sound |
| CARDS-08 | In Cards, open a folder with MP4, MOV, WebM and MKV videos that start with 3 to 20 seconds of black, one with white titles on black, one that is dark throughout, an MKV without a table of key frames, one that doesn't state its length, and ordinary videos; also a folder that holds a subfolder with such films | A video that starts dark shows a frame from 10%, 25% or 50% in, whichever is the first that isn't dark; the one that is dark throughout has a dark card, not the icon; the MKV without a table may stay black on macOS, and the one without a length everywhere; the ordinary videos show the frame at one second as before; the subfolder's collage uses the same pictures |
| CARDS-09 | In Cards, open a library with photos, a transparent PNG, a PDF, videos and large models, wait for the pictures, close the app and open it again. Then change, rename and delete a file each and press Rescan; damage one file in the app's `thumbnails` cache folder and start again; empty that folder and start again; remove the library | After the second start every picture is there at once. The changed file shows its new picture and the pictures of all three old files are gone from the cache folder. The damaged picture and the emptied ones are drawn again. Removing the library removes its pictures. No library file changes |
| CARDS-10 | In Cards, open a library with STEP files, among them one that never finishes (`screw.step` from the OCCT samples), one over 64 MiB, a damaged one and a few large ones, between STL files and in a folder. Select a STEP file while the cards are still being drawn. Close and start again. Change a STEP file and press Rescan. Close the app while it reads a STEP file | STEP cards show the model as the details panel does, one after the other, and STL cards don't wait for them. The never-ending file gives way after 15 seconds; it, the large one and the damaged one keep the icon, and the details panel still draws the large one. The selected file is drawn in the details panel at once. After the restart the pictures are there without being drawn again. The changed file gets a new picture. No helper process is left 45 seconds after its start. No library file changes |
| CARDS-11 | In Cards, press **Add tag** on an untagged file and on a folder, and the plus sign on a tagged card. Type a part of a tag you use and pick it, add a second tag, remove one, then press Escape. Do the same from **Edit tags…** in the right-click menu, for one and for several items, and from **Edit tags** in the details panel. Open it on a card in the last row and in the last column. Undo | A small box opens beside the card and stays inside the window. Each change is saved at once and shows on the card. The list of matching tags is not cut off. Escape gives the focus back to the card. Several items open the bulk dialog. Undo takes back the latest change |
| PREVIEW-09 | Select STEP files exported from Fusion, SolidWorks or Onshape, and FreeCAD: a single part, an assembly that repeats a part, a part in inches, an assembly whose parts are in separate files; then a STEP file the reader can't finish (`ocsas_screw.step`), and select another model while it runs | Parts and assembly copies are drawn where the assembly places them, sizes in mm (an inch part shows 25.4 times its inch size); the separate-files assembly says "no shapes to show"; the unfinishable file says it took more than 30 seconds while the app stays responsive; choosing another model stops the helper at once; no helper process is left after 30 seconds (Activity Monitor or Task Manager) and the helper never shows a window or a Dock or taskbar icon |
| PREVIEW-10 | Windows: the installer build and the test-signed MSIX (Store) build, select a STEP file | The helper starts from the installed location without a console window and the model is drawn, in both builds |

Result for CARDS-07: pass on one Mac on 2026-12-26 (Apple Silicon), release build with its own identifier, files made with FFmpeg on the local disk; the sound was not listened to. Pass on one Windows 11 PC on 2026-12-27 with a build that has its own identifier; VP9 shows a frame there, and H.265 does because that PC can play it. Not run on a network drive or in a cloud folder.

Result for CARDS-08: pass on one Mac (Apple Silicon) and one Windows 11 PC on 2026-12-27, builds with their own identifier, files made with FFmpeg on the local disk, one of them 1.2 GB. The MKV with a length but no table was only tried on Windows, where it shows a later frame. Not run with real films, on a network drive or in a cloud folder.

Result for CARDS-09: pass on one Mac (Apple Silicon) and one Windows 11 PC on 2026-12-27, builds with their own identifier, a made-up library of 31 files on the local disk, 20 cards with a picture on screen. On the Mac all 20 were drawn after 7.3 seconds the first time and there in the first window picture, 0.4 seconds after the start, the second time. On Windows it was 9.4 seconds, and at once when the page could first be looked at. The start while a scan runs for long, an unplugged drive, a folder that can't be read and the size limit were not tried in the app; they have automated tests, the scan and the drive only in part. Not run on a network drive or in a cloud folder.

Result for CARDS-10: pass on one Mac (Apple Silicon) on 2026-12-28, release build with its own identifier, 13 STEP files (most from the FreeCAD parts library) and 3 STL files on the local disk. The STL cards and the first small STEP files were drawn within 4 seconds, while the never-ending file was read; everything was there after 30 seconds, 15 of them for that file and 8 for the slowest other one. Never more than one helper ran for the cards. The details panel took 0.5 seconds beside it. The changed file had its new picture 11 seconds after Rescan, because it waited for the never-ending file. The app is not tried on Windows, and neither are files straight from Fusion, SolidWorks or Onshape.

Result for CARDS-11: pass on one Mac (Apple Silicon) on 2026-12-28, release build with its own identifier, for one file and one folder from the right-click menu and one file from the details panel: a picked and a typed tag, removing, Escape and Undo. No library file changed. The button on the card was seen but only pressed in the automated tests, and so were the bulk dialog from the menu and a card in the last row. Not tried on Windows.

Results for PREVIEW-11 to PREVIEW-16: **run on one Mac, not run on Windows.** 2026-12-23, macOS 27.2.1 (Apple Silicon), app built from v0.20.0, with generated files. Two rows failed in part, were fixed, and passed again the same day in an app built with the fixes.

| Row | macOS result |
|---|---|
| PREVIEW-11 | Pass after a fix: a PDF with Japanese text whose font is not embedded showed a blank page and no message in v0.20.0. Japanese, Simplified and Traditional Chinese and Korean files without embedded fonts now show their text. Pass for several pages, a large page, embedded and not embedded Latin fonts, embedded CJK text, a scanned page, password-protected, damaged and over 32 MiB, and for paging to page 50 of 60. The console and network were not watched |
| PREVIEW-12 | Pass, with files made by scripts, not by Word, Excel or PowerPoint |
| PREVIEW-13 | Pass. The `.ppt` was only a file with that extension |
| PREVIEW-14 | Pass after a fix: in v0.20.0, Escape did not close the window once a video had played and the player had focus. It now closes the window before playing, while playing, when paused, at the end and from the player's own buttons. Pass for start and end index, a 1.3 GB MP4, MOV and WebM: length and size shown, nothing starts by itself, playback started in 0.4 s on the large file, Space pauses without closing, and 45 MB was read in the first seconds. Skipping forward works; dragging the seek bar and going back were not confirmed |
| PREVIEW-15 | Pass for MKV, AVI, an empty MP4 and a codec the web view lacks. A replaced video is loaded again from the new file, and a deleted one closes the window and leaves the list. Neither shows an error. HEVC and ProRes play on this Mac |
| PREVIEW-16 | Pass: BMP, ICO, AVIF, SVG and a PNG just under 32 MiB are drawn, and one over it says so. The SVG's script did not run and its link was not requested. The console was not watched |

Apple Silicon macOS debug WKWebView acceptance on 2026-10-07 verified prefix grouping/exact filtering/folder scope, Stop and recovery, bounded native text/PNG previews, single-file Trash Cancel/Confirm, actual OS Trash contents, exact-path restore and metadata recovery. Separate app-data and synthetic assets were used; see [progress log](progress-log.md). Optimized bundled release checks subsequently confirmed/fixed raster image CSP; complete release control matrix passed only with scratch disabled background throttling. Follow-up default-throttling optimized app passed 15-second opaque-window occlusion/reactivation checks3/3, with previews/filtering/Rescan intact. True Hide/minimize, sleep/wake and long-background recovery remain unverified. This does not cover Finder Put Back UI, folder/bulk/partial Trash platform flows, native picker UI or signed/distribution builds. Remaining cases still require native execution on disposable assets; browser mocked-hook smoke does not prove system Trash or native file reads.

## Tag and prefix-group rename acceptance

Status: **Apple Silicon macOS only** (2026-11-06, see [progress log](progress-log.md#macos-native-acceptance-of-v051-and-in-app-confirmations-2026-11-06)). All cases passed there except RENAME-01 and RENAME-03, which are partial because the PC context-menu key opens WebKit's own menu; RENAME-09 passed with a note. Windows 11 and Intel macOS have not been run. Use a copied library with nested folders and a disposable app-data folder; hash every `.asset-tags.json` and asset before and after each case. Never inject failures against a real library or real settings.

| ID | Action | Expected result |
|---|---|---|
| RENAME-01 | Right-click a sidebar tag; then focus another tag and press the context-menu key; then Shift+F10 on a third | Menu opens at the tag each time with **Rename tag**; Escape, outside click, wheel or Tab closes it and focus returns to the tag. Plain F10 opens nothing |
| RENAME-02 | Open the menu on `oole:identity` and on a plain `favorite` tag; click a prefix group header | Colon tag offers **Rename tag** and **Rename prefix group**; plain tag offers only **Rename tag**; header opens the prefix action |
| RENAME-03 | Press the context-menu key and Shift+F10 in each platform webview | Exactly one menu opens. The app suppresses a duplicate native `contextmenu` for 1 s after a keyboard open; a webview that fires it later or differently is unverified and must be recorded |
| RENAME-04 | Enter a nested folder, open Rename, choose **Preview**; then repeat and cancel with Escape or **Cancel preview** | Counts cover the whole library, not the folder in view, and list files, folders and sidecar files separately. Cancel changes nothing. No sidecar, UUID or settings byte changes; navigation, sort, selection and layout are unchanged |
| RENAME-05 | Confirm an exact rename affecting files and folders in several directories | Only tags in owning sidecars change, once each; asset bytes and paths, UUIDs, notes, unknown fields and stale entries are identical. Table, counts and sidebar update with no rescan |
| RENAME-06 | Prefix rename `status` to `state` with `status:printed:large` and a plain `status` tag present | Suffix kept (`state:printed:large`); plain `status` unchanged |
| RENAME-07 | Rename onto an existing tag, with a saved search `-status:printed` and the same term in the active query | Dialog discloses the merge and that migrated searches match differently (the excluded term also excludes rows already tagged with the destination); no duplicate tags in any sidecar |
| RENAME-08 | Include a missing row, a metadata-blocked row and an unreadable manifest | Missing and blocked rows listed with reasons and unchanged; unreadable metadata listed as uninspectable; none silently dropped |
| RENAME-09 | Type a new name containing a space, a leading quotation mark, or a leading minus while a saved search or the active query uses the old tag | Refused before any preview, with a blocker naming the saved search or "Active query"; nothing is scanned or changed |
| RENAME-10 | Complete a rename with saved searches in two libraries and a quoted phrase such as `"status:printed"` | Required and excluded tag terms in this library's searches and active query are rewritten; quoted name text, search names and the other library's searches are unchanged |
| RENAME-11 | Preview, then edit a tag on another row or change a sidecar externally, then Confirm | Rejected with a message to preview again; no sidecar changed |
| RENAME-12 | Make one directory's sidecar unwritable in the disposable copy and confirm | Partial result lists committed, failed and unattempted rows and the failing sidecar; earlier sidecars stay renamed; saved searches and active query unchanged; notice remains after closing the dialog; **Preview remaining rows** completes after the cause is fixed |
| RENAME-13 | After sidecars commit, make the disposable settings file unwritable | "Rename saved, search update failed"; rows stay renamed, searches keep the old name; retry updates only the searches. After quitting the app the retry is gone and the searches need hand correction |
| RENAME-14 | With a partial or settings-failed notice open, try to install an update; then resolve it by complete retry, by library switch, and by **Dismiss notice** | Install is blocked with a rename message. The notice clears only through those routes; **Dismiss notice** appears only when a retry preview has nothing left to migrate or the retry is rejected. A partial rename that keeps failing blocks updates until library switch or app restart |
| RENAME-15 | Read the confirmation step | States that Undo below the list lasts only until the next action or until the app closes, that there is no rollback across folders, that only sidecars change, and points to **Export JSON** as a recovery copy; closing discards the preview |
| RENAME-16 | Keyboard only: Tab through the dialog, press Escape while idle and during a preview, finish a rename | Focus stays inside the dialog; Escape cancels a running preview or closes the idle dialog; focus returns to the originating tag, or to the TAGS header if that tag no longer exists |
| RENAME-17 | Run the Windows checks workflow on the rename branch | **Passed.** The Windows checks workflow (Rust tests, Clippy, frontend tests and unsigned NSIS build) was green on PR #13 before merge and on main afterwards. This is CI only, not Windows UI acceptance |

Rename cases for release acceptance must be run on Windows 11, Apple Silicon macOS and Intel macOS separately; one platform's pass does not cover another.

## Pinned category acceptance

Status: **run on one Mac, not run on Windows.** 2026-12-23, macOS 27.2.1 (Apple Silicon), app built from v0.20.0, buttons pressed through the accessibility interface.

- **Pass:** PIN-01 to PIN-08.
- **PIN-07 passed after a fix.** Pin and Unpin show "Could not save library settings" and leave the list as it was. In v0.20.0, the message that a renamed category's pin could not be moved never appeared. The rename dialog now shows it under "Rename complete".
- **Not run:** VoiceOver. PIN-08 was checked by removing the tag from the only row that had it, not by opening another folder.

Use a disposable library with tags such as `category:animal`, `style:flexi` and `status:printed`, and copy it before the rename rows.

| ID | Action | Expected result |
|----|--------|-----------------|
| PIN-01 | Right-click the `style` group header, choose **Pin category style** | The menu closes, `style` moves above the other groups and shows a pin icon, the status text is read out, and focus stays on the header |
| PIN-02 | Repeat from a tag inside the group (`style:flexi`), with the mouse and with the ContextMenu key or Shift+F10 | Same result; the menu offers **Unpin category style** while pinned |
| PIN-03 | Pin a second group, quit the app and start it again | Both stay pinned, first alphabetically, then the unpinned groups alphabetically |
| PIN-04 | Pin `style` in library A, switch to library B that has a `style` group | B's `style` is not pinned; switching back shows A's pin |
| PIN-05 | **Unpin category style** | The group returns to its alphabetical place and loses the pin icon |
| PIN-06 | Rename the pinned prefix group `style` to `look` (Rename prefix group), confirm | The pin is on `look` and `look` leads the list; `style` is gone. Rename `look` into an already pinned group: one pin remains |
| PIN-07 | Make settings unwritable (macOS: `chflags uchg settings.json` in the app-data folder; Windows: `attrib +R settings.json`) and try Pin, then Unpin, then a pinned prefix rename | Each pin change shows the save error and leaves the list as it was; the rename finishes and says its pin could not be moved. Restore access afterwards |
| PIN-08 | Pin `status`, then filter a folder where no row has a `status:` tag | No `status` group is shown and nothing breaks; it comes back, still pinned, in a folder or after a change that has such rows. VoiceOver or Narrator reads the group as pinned and the status text after Pin |

## Theme settings acceptance

| ID | Action | Expected result |
|---|---|---|
| THEME-01 | First launch or legacy settings without `theme` | Workshop selected; no library required; existing settings not rewritten during load |
| THEME-02 | Select each preset in top-bar Color theme selector | Sidebar accents and neutral catalog surfaces update; Midnight darkens table, inspector, inputs, menus and dialogs; labels, focus and selected rows remain readable |
| THEME-03 | Change theme with selected row, active query and nested folder | Filter, selection, current folder and catalog stay intact; no extra scan |
| THEME-04 | Restart and switch/remove disposable library registrations | Stored theme remains; roots, saved searches and unrelated settings preserved; no sidecar/asset changes |
| THEME-05 | Simulate settings persistence failure using disposable app-data only | Visible error; previous theme remains selected and applied; no false saved state |
| THEME-06 | Collapse sidebar or launch without libraries; inspect browser-only mode | Desktop selector remains available in top bar; browser selector disabled, no native settings invoked |
| THEME-07 | Scan or native operation pending | Theme selector disabled; no concurrent preference writes |

These cases require native execution for persistence claims. Palette/unit UI assertions and browser smoke alone do not prove native save/restart.

## Theme picker acceptance

| ID | Action | Expected result |
|---|---|---|
| THEME-GRID-01 | Open theme picker at minimum supported 820×600 window and inspect all rows | Twenty named flat swatches (frame, sheet, accent) fit or scroll within the popover; selected state uses a check/outline as well as color; no page-level horizontal overflow |
| THEME-GRID-02 | Move with Arrow keys, Home and End, then press Escape | Focus moves without saving; Escape dismisses and restores trigger focus; committed theme remains unchanged |
| THEME-GRID-03 | Focus another swatch and press Return or Space | Theme applies only after native settings commit; selected marker/name/tokens update together; picker stays open for comparison |
| THEME-GRID-04 | Press Tab from a swatch and inspect next focus target | Popover closes without trapping focus; verify and record the exact destination control on each supported platform |
| THEME-GRID-05 | Commit each preset, restart, and inspect theme plus synthetic library state | All 20 IDs persist; catalog/folder/query/selection/layout and asset/sidecar bytes remain unchanged; no rescan is initiated by theme selection |
| THEME-GRID-06 | Attempt a theme change with isolated settings persistence failure | Previous committed theme stays applied; accessible error appears; failed choice can be retried |
| THEME-GRID-07 | Resize window or zoom with picker open; inspect menus/dialogs and semantic states | Popover remains viewport-clamped and readable; portals inherit theme tokens; focus, selection, disabled and error/success states remain distinguishable |

**Completed bounded macOS evidence (2026-10-09):** Isolated Apple Silicon build and synthetic library/app-data only. All 20 swatches fit at 820×600; keyboard Right Arrow moved focus without saving, Return committed, Escape dismissed and restored trigger focus. Native settings show all-theme commits and restart restored final Aurora selection; synthetic library/settings and asset/sidecar bytes were preserved. Tab dismissed the popover, but exact destination focus was not captured. Windows native UI remains unverified; see [release readiness](release-readiness.md). These results are not v0.2.0 package acceptance.

## Usage data acceptance

Status: **macOS run at `e7c0d47` (T18 re-run, 2026-11-12, after the T19 review fixes; the first run was at `d1ccb48`). USAGE-07 is partial and accepted by the account owner. Windows run at `689925d` (T21, 2026-11-13 to 2026-11-15) with the test-signed Store package 0.7.1.0 from PR run 43160990907, in a separate standard local account on Windows build 26300.9974. The account owner ran USAGE-02 to 06, 09, 11, 12 and 15 step by step; USAGE-10, 13 and 14 were driven remotely through WebView2 remote debugging. USAGE-07 and 08 (Narrator) were skipped by the account owner's choice, and USAGE-03 is partial on Windows.** Covers the opt-in usage data feature ([design](design/usage-analytics.md)): the first-ask dialog, the **Usage data** topbar button and review dialog, the consent settings, single instance and the no-connection guarantee. Vitest tests (jsdom) cover every state and message, but jsdom has no layout, no screen reader, no real settings file and no network capture, so **jsdom results do not count here**. Run each check in a native build.

Every check records the commit SHA it ran at (`git rev-parse HEAD` of the checked-out tree that was built, or the PR commit the Store package was built from), together with the OS version, architecture and build. Unless a row says otherwise, run it on macOS (T18, Apple Silicon) and on Windows before merge (T21, the PR's test-signed Store package). Windows and Intel macOS results never cover each other. Record the outcome in the **Result** cell of the row (`pass` or `fail`, commit SHA, date, one line of evidence such as a settings excerpt or capture count) and copy the same lines into the [progress log](progress-log.md). A row whose cell still reads `not run` is not evidence.

**Isolation.** Never use real libraries or real app data.

- **Library:** a disposable copy of `fixtures/sample-library/`, plus a disposable library large enough that **Validate metadata** runs for several seconds, for the rows that name it. Hash the files before and after.
- **macOS:** a separate app identifier, so settings land in their own folder. The shipped GitHub edition uses `com.tagbasedassetmanager.desktop` (`src-tauri/tauri.conf.json`); never launch that one for these checks. Build with the endpoint and a test identifier (single instance is release-only, so `pnpm tauri dev` does not count):

  ```bash
  TAG_ASSET_MANAGER_USAGE_ENDPOINT=https://usage.minhtran.id.vn/v1/events pnpm tauri build --bundles app --config '{"identifier":"com.tagbasedassetmanager.usagecheck"}'
  ```

  The app is `src-tauri/target/release/bundle/macos/Tag-Based Asset Manager.app`. Its settings are `~/Library/Application Support/com.tagbasedassetmanager.usagecheck/settings.json`. Delete that folder to return to a clean first launch.
- **Windows:** the PR's test-signed Store package (identifier `com.tagbasedassetmanager.store`) installed as in [Microsoft Store](microsoft-store.md), in an isolated Windows account that has no other libraries or settings. Its settings are `%LOCALAPPDATA%\Packages\<PFN>\LocalCache\Roaming\com.tagbasedassetmanager.store\settings.json`. Find `<PFN>` with `Get-AppxPackage | Where-Object Name -like '*Tag*' | Select-Object Name, PackageFamilyName`.
- **Settings fields:** `usageConsent` (`undecided`, `granted` or `declined`) and `usageClientId` (a UUID, present only while granted). Read the file with the app closed or after each action; do not edit it while the app runs, except where a row says so.
- **Real endpoint:** `https://usage.minhtran.id.vn/v1/events`. Rows that send to it put test events into the real Google Analytics property, so keep them to the minimum the row needs and note the time of each.

**Capture and pin (USAGE-09, 12, 15).** To prove "no connection" without relying on the Worker, pin the endpoint host to an unreachable address and capture traffic to it. Start both before launching the app and keep them in place until the session ends.

- **macOS:** add `192.0.2.1 usage.minhtran.id.vn` to `/etc/hosts`, then `sudo tcpdump -i any -n -w usage-capture.pcap host 192.0.2.1`.
- **Windows:** add the same line to `C:\Windows\System32\drivers\etc\hosts` (as administrator), then `pktmon filter add -i 192.0.2.1` and `pktmon start --capture`.
- **Reading it:** any packet to `192.0.2.1` is an attempt to connect. The pinned address never answers, so an opted-in app shows repeated SYNs (the positive control). Count attempts by source port: a retransmit of an old attempt reuses its port, a new connection uses a new one.
- **Clean up:** afterwards, stop the capture and remove the hosts line. On Windows also run `pktmon stop` and then `pktmon filter remove`, so the filter doesn't stay behind (reviewer item M6-3c). Clean up the same way after the T22 checks.

| ID | Action | Expected result | Result |
|---|---|---|---|
| USAGE-01 | macOS only. Build `v0.7.1` with the same test identifier and run it: add the disposable library, change the theme, save a search, quit. Confirm `settings.json` has neither `usageConsent` nor `usageClientId`. Launch the new build on that identifier, answer **No thanks**, quit and launch again. Windows is covered by this row plus the Rust settings-load test: the Store package's identifier cannot change and an isolated account has no old settings | The dialog **Share usage data?** appears on the first launch only. Afterwards the library, theme and saved search are unchanged, `settings.json` gains `usageConsent: declined` with no `usageClientId` and every other field as before, the second launch shows no dialog and the topbar reads **Usage data: Off** | macOS: pass (variant), `e7c0d47`, 2026-11-12: settings in the v0.7.1 shape (with a saved search and the Ocean theme) were written instead of running a v0.7.1 build, and Escape answered instead of **No thanks**. Dialog on the first launch only; `declined` with no ID; libraries, saved search and theme kept; no dialog on later launches |
| USAGE-02 | With the app running, open it a second time (macOS: `open -n` on the `.app`; Windows: launch from Start twice, including once while the window is minimized) | The existing window comes forward (shown, restored, focused). No second window and no second process: Activity Monitor or Task Manager lists one process for the app, and the second launch exits | macOS: pass, `e7c0d47`, 2026-11-12: `open -n` while running and while minimized left one process; the second launch restored the minimized window and sent nothing. Coming to the front wasn't confirmed this run because other apps were active; it was seen at `d1ccb48`; Windows: pass, `689925d`, 2026-11-13: launching from Start while running, and while minimized, brought the existing window back, and Task Manager listed one app process each time |
| USAGE-03 | Resize to the minimum 820×600. Inspect the topbar **Usage data** button, the first-ask dialog and the review dialog in each state of the table in the design. Repeat with a message showing (for example after a failed save, using the unwritable settings from USAGE-11) | The button, title, Currently line, body, message and every choice button are readable and reachable without clipping, overlap or page-level horizontal scroll. Long content scrolls inside the dialog. The message does not push the buttons out of view | macOS: pass, `e7c0d47`, 2026-11-12, 820×600: the first ask, the review in each row, and the not-saved, failed and busy messages all fit with their buttons; the focus ring clears the dialog's bottom edge; Windows: partial, `689925d`, 2026-11-13: the first ask at the minimum size showed its text and both buttons without clipping. The review dialog's messages were seen with their buttons in USAGE-04, 11 and 12, but not row by row at the minimum size |
| USAGE-04 | Reviewer item U6-1, at 820×600. In the **undecided review row** (reach it by making settings unwritable, pressing **No thanks** so the save fails, pressing **Close**, restoring write access, then opening **Usage data**): press **No thanks** with settings unwritable again for a failed result, and press it while **Validate metadata** runs on the large library for a busy result. Then, from a saved off state, do the same with **Turn on**: unwritable settings for a failed result, a running Validate for a busy result | In all four cases the pressed button and the alert are both visible in the dialog at the same time, with no scrolling needed to see either. The text matches the "Busy" and "Failed" rows of the design's messages table for that row | macOS: pass, `e7c0d47`, 2026-11-12: undecided-row **No thanks** failed and busy (Validate on 300,000 files), saved-off **Turn on** failed and busy. In each, the pressed button and the alert were visible together with the design's text; Windows: pass, `689925d`, 2026-11-13: undecided-row **No thanks** failed (`settings.json` read-only) and busy (Validate on 300,000 files), saved-off **Turn on** failed and busy. Each time the pressed button and the alert were visible together; the window size wasn't recorded |
| USAGE-05 | Keyboard only. Make settings unwritable, open the first ask and press Enter on **No thanks** so the save fails. Then press Tab and Shift+Tab repeatedly, then Escape | The alert appears and focus stays inside the dialog (on **Close**) after the failure. Tab and Shift+Tab cycle through the container and the buttons and never leave the dialog. Escape tries the save again: while unwritable the alert shows again and the dialog stays; once writable it saves "no" and closes | macOS: pass, `e7c0d47`, 2026-11-12: Enter on **No thanks** failed and focus moved to **Close**; Tab and Shift+Tab cycled Close, No thanks and Share usage data only; Escape while unwritable showed the alert again and kept the dialog; once writable, Escape saved `declined` and closed; Windows: pass, `689925d`, 2026-11-13 |
| USAGE-06 | Fresh first ask. Click outside the dialog, then press Escape | The click does nothing: the dialog stays and focus does not leave it. Escape closes it and saves "no": `usageConsent` is `declined` with no `usageClientId`, the status text says "Usage data is off." and the topbar reads **Usage data: Off** | macOS: pass, `e7c0d47`, 2026-11-12: the outside click was ignored and focus stayed on the dialog; Escape saved `declined` with no ID; topbar **Usage data: Off** and "Usage data is off."; Windows: pass, `689925d`, 2026-11-13: the outside click was ignored; Escape saved `declined` with no ID; "Usage data is off." and topbar **Usage data: Off** |
| USAGE-07 | Screen reader (VoiceOver on macOS, Narrator on Windows) with the large disposable library still scanning. Open the first ask, then the review dialog in each state, and trigger a busy, a failed, a "stopped, not saved" and a saved result | The title, the Currently line (review) and the body are read on opening, and each message is announced when it appears, including a repeat of the same failure. Saved results are announced once through the status region. If scan progress talks over the dialog, drop `role="status"` from the scan row while the consent dialog is open, rerun, and record which way it was | macOS: partial, accepted: at `d1ccb48` VoiceOver read the title, body, Currently line and the failed first-ask message, and announced a saved result once. At `e7c0d47` it read the busy review dialog only as "dialog with 11 items"; the account owner accepted this without further checks; Windows: skipped by the account owner's choice (2026-11-12), as VoiceOver was accepted as partial |
| USAGE-08 | Reviewer item U6-3, Windows Narrator setup (the first ask blocks adding a library, so set it up this way). Decline at the first ask. Add the large disposable library, wait for the scan, and quit. In the Store package's `settings.json` remove the `usageConsent` line (and any `usageClientId`). Relaunch with Narrator running so the first ask appears while the startup scan runs, then run USAGE-07 | The first ask appears during the scan. Narrator reads it as in USAGE-07 | Windows: skipped by the account owner's choice (2026-11-12) |
| USAGE-09 | No connections. Start the capture and pin before launch, then from a fresh app-data folder: (a) undecided: make settings unwritable as in USAGE-11, press **No thanks** (the save fails and the choice stays undecided), press **Close**, then perform tracked actions (navigate folders, sort, click a tag, edit a tag) and restore write access; (b) **Usage data** → **No thanks**, then repeat the actions; (c) positive control: **Usage data** → **Turn on**, then repeat the actions; (d) **Turn off**, wait at least 10 s (the request timeout) or count only new source ports, then repeat the actions. Keep the pin in place from before launch to the end of the session (reviewer item K6-2) | No packets to `192.0.2.1` during (a) and (b). In (c) there are connection attempts, which proves the capture works. In (d) no source port that was not already in use at the moment of opt-out connects, so retries of requests already in flight are not miscounted | macOS: pass (variant), `e7c0d47`, 2026-11-12: a local listener build counted every connection attempt instead of the hosts pin and tcpdump. (a) undecided after a failed save and **Close**: 0 connections across the four actions (write access was restored and the library rescanned first, because a scan can't finish while settings are read-only); (b) declined: 0; (c) on: one connection per action; (d) 12 s after **Turn off**: 0; Windows: pass, `689925d`, 2026-11-13: hosts pin to `192.0.2.1` and `100::1` with a `pktmon` real-time capture from before launch. (a) undecided after a failed **No thanks** and **Close** (write access restored and Rescan first, as on macOS): no capture lines across the four actions; (b) declined: none; (c) on: capture lines appeared, so the capture works; (d) 15 s after **Turn off**: no new capture lines. Source ports weren't recorded |
| USAGE-10 | No pin. From a clean state, **Usage data** (or the first ask) → **Share usage data**. Check Google Analytics Realtime. Then **Turn off** and read `settings.json` | `settings.json` has `usageConsent: granted` and a `usageClientId` UUID. Realtime shows `app_open` with the matching `edition` and `operating_system`: on macOS `edition` = `github`; on Windows (Store package) `edition` = `store` (reviewer item M6-3b). After **Turn off**, `usageConsent` is `declined` and `usageClientId` is gone | macOS: pass, `e7c0d47`, 2026-11-12, real endpoint (client `f3814da8`): Realtime showed `app_open`, `sort_change`, `tag_filter_click` and `theme_change`; **Turn off** saved `declined` and removed `usageClientId`. `edition` = `github` and `app_version` = `0.7.1` were confirmed in the standard report for the `d1ccb48` run; Windows: pass, `689925d`, 2026-11-15, real endpoint, Store test package (client `63a0e4c2`): Realtime showed `app_open`; **Turn off** saved `declined` and removed `usageClientId`. The standard report shows that `app_open` with `edition` = `store`, `app_version` = `0.7.1` and operating system Windows |
| USAGE-11 | Opt-out not saved. Start with sharing on. Make settings unwritable (macOS: `chmod a-w` on the app-data folder, or `chflags uchg settings.json`, because the write replaces the file by rename; Windows: `attrib +R settings.json` in the Store package folder). Press **Usage data** → **Turn off**. Press **Save "off"** again while still unwritable. Make settings writable again (`chmod u+w`, `chflags nouchg`, `attrib -R`) and press **Save "off"** | After **Turn off**: sending stops, the dialog says "Sending has stopped, but this choice couldn't be saved, so sharing will resume the next time the app opens. Press **Save "off"** to try again.", its buttons are **Save "off"** and **Turn on** with focus on **Save "off"**, and the topbar reads **Usage data: Off (not saved)**. Pressing **Save "off"** while unwritable shows the not-saved message again. After restoring access, **Save "off"** closes the dialog, the status text says "Usage data turned off.", the topbar reads **Usage data: Off** and `settings.json` holds `usageConsent: declined` with no `usageClientId` | macOS: pass, `e7c0d47`, 2026-11-12: app-data folder read-only; not-saved message, **Save "off"** focused in **Turn off**'s place, topbar **Off (not saved)**, settings still `granted`; Enter repeated the message with the buttons in view; 0 connections across sort, tag filter and Up (the step's tag edit went to another app and isn't counted). After restoring access, **Save "off"** saved `declined` with no ID and showed "Usage data turned off."; Windows: pass, `689925d`, 2026-11-13: `settings.json` read-only; not-saved message, **Save "off"** focused, topbar **Off (not saved)**; **Save "off"** while read-only repeated the message; no new source port after the turn off during a sort and a tag filter. After restoring access, **Save "off"** saved `declined` with no ID and showed "Usage data turned off." |
| USAGE-12 | Long operation, with the USAGE-09 capture running. Start with sharing on in a disposable library large enough that **Validate metadata** runs for several seconds. Start Validate, open **Usage data** and press **Turn off**. While Validate runs press **Save "off"**, including a double-click in the same spot and a repeated Enter. After Validate finishes press **Save "off"**, then quit and relaunch | The window stays responsive throughout. **Turn on** never fires: the button in that position is **Save "off"** each time, and every press while Validate runs shows the busy "stopped, not saved" message. After Validate, **Save "off"** saves. After relaunch `settings.json` holds `declined` with no `usageClientId`, the topbar reads **Usage data: Off**, and the capture shows no new source port after the turn off | macOS: pass, `e7c0d47`, 2026-11-12, 300,000-file library: **Turn off** during Validate gave the busy not-saved message; a double-click and repeated Enter on **Save "off"** never turned sharing on; Validate ended during that burst and a later press saved `declined`; 0 connections after the turn off; still **Off** after relaunch; Windows: pass, `689925d`, 2026-11-13, 300,000-file library: every press during Validate, including a double-click and repeated Enter, showed the busy not-saved message and **Turn on** never fired; **Save "off"** saved after Validate; **Off** and `declined` after relaunch; no new source port after the turn off; the window stayed responsive |
| USAGE-13 | Opt-in after a decline. Decline at the first ask, then **Usage data** → **Turn on**. No pin | A new `usageClientId` is stored, the topbar reads **Usage data: On**, and `app_open` appears in Realtime (or in the pinned capture as connection attempts) | macOS: pass, `e7c0d47`, 2026-11-12, listener build: **Turn on** after a decline stored a new ID and connected at once; Windows: pass, `689925d`, 2026-11-15, real endpoint: **No thanks** at the first ask saved `declined`; **Turn on** stored a new ID (`44b88e50`), the topbar read **On** and `app_open` appeared in Realtime |
| USAGE-14 | Off, then on, in one session. With sharing on, **Turn off** (saved), then **Usage data** → **Turn on**, without closing the app | The topbar reads **Usage data: On**, the status line shows "Local files · sharing usage data", `settings.json` holds `granted` with a `usageClientId` different from the first one, and a second `app_open` appears in Realtime | macOS: pass, `e7c0d47`, 2026-11-12, listener build: off then on in one session stored a different ID and connected again; topbar **On**; Windows: pass, `689925d`, 2026-11-15, real endpoint: **Turn off** (saved) then **Turn on** stored `a7e75354`, different from `44b88e50`; topbar **On**, status line "Local files · sharing usage data", and a further `app_open` in Realtime |
| USAGE-15 | Service down. With the endpoint pinned to the unreachable address and sharing on, use the app normally: browse, sort, edit a tag, rescan, run **Validate metadata**, switch themes, then quit | No error panel, hang or slowdown appears, and the app quits promptly. Nothing queues on disk: `settings.json` is unchanged apart from normal edits | macOS: pass, `e7c0d47`, 2026-11-12, listener build with every request failing at TLS: a library switch, a theme switch, folder, sort, tag filter, tag edit, rescan and Validate showed no error or hang; 9 failed sends; quit took 0.4 s; app-data held only `settings.json`; Windows: pass, `689925d`, 2026-11-13, pinned: browse, sort, a tag edit, Rescan, Validate and a theme switch showed no error panel, hang or slowdown, and the app quit promptly. Validate's only issue was the fixture's intentional missing file. The quit time and app-data listing weren't recorded |
| USAGE-16 | macOS only (on Windows this rests on the Rust endpoint test). Build without `TAG_ASSET_MANAGER_USAGE_ENDPOINT` (confirm with `echo "${TAG_ASSET_MANAGER_USAGE_ENDPOINT:-unset}"`) and the test identifier, and launch from a clean app-data folder | No dialog and no **Usage data** button appear, the status text and offline dot are unchanged, and no packets to the endpoint are seen | macOS: pass, `e7c0d47`, 2026-11-12: from undecided, no dialog and no **Usage data** button; status "Local files · explicit actions only"; 0 connections; no endpoint string in the binary |
| USAGE-17 | After release only (T22), update block. On a real offered update of the GitHub edition, use the GitHub installer in the isolated Windows account (or the account owner's own copy, only by their explicit choice, because that is real app data). Make the opt-out not saved as in USAGE-11, open the update dialog, then press **Save "off"** and try again. No pre-merge build is offered an update, so before merge this rests on the frontend tests | While the opt-out is not saved, installing is blocked and the reason points to **Save "off"**. After it is saved, installing is allowed | Windows: not run (release only) |
| USAGE-18 | After release only (T22), update relaunch, on macOS and Windows. The next release after the one carrying the single-instance plugin is the first update from such a build. Windows: keep the isolated GitHub copy from USAGE-17 installed until then. macOS: a published build has the production identifier, so use a separate macOS user account, or the account owner's own copy only by their explicit choice. Reviewer item M6-3a: on Windows run USAGE-17 and USAGE-18 together in one session: blocked, **Save "off"**, install allowed, install, relaunch, one process | The app relaunches into the new version and Activity Monitor or Task Manager lists one process for it. The T22 record stays open until USAGE-17 and both USAGE-18 results are recorded | macOS: not run (release only); Windows: not run (release only) |

Notes:

- The first ask is modal and blocks adding a library, so every library a row needs is registered before the row starts. USAGE-09 (a) reaches the undecided state with tracked actions available only because a failed save lets **Close** dismiss the dialog for the session.
- The capture rows show that no request is attempted. They do not show what Google Analytics receives; USAGE-10, 13 and 14 do.

## Missing-entry cleanup acceptance

Status: **run on one Mac, and in part on one Windows PC.** 2026-12-23, macOS 27.2.1 (Apple Silicon), app built from 7995c73, small libraries of placeholder files. Changes were made by scripts and the app's buttons were pressed through the accessibility interface.

On Windows 11 (build 26300), NTFS, 2026-12-25, a release build with its own identifier made from `feature/rename-move` plus the backup export fix, driven through the web view's debugging port with files checked from outside the app: CLEANUP-01 (open, and closed for a rename and a move to a folder without a sidecar), 02 to 05 (open only) and 16 pass. A deleted file's entry was gone after about a minute. In 16 the message appeared and the rename was finished once the file was writable; write attempts were not counted with Process Monitor.

| Rows | macOS result |
|---|---|
| 01, 02, 03, 05, 07c, 17 | Pass on local APFS, exFAT, OneDrive and iCloud Drive, each with the app open and closed, with one exception below. Moves and swaps took 6 to 10 s, a move into a folder without a sidecar 61 to 65 s, removals 61 to 65 s (102 s for both on iCloud Drive with the app closed). On exFAT, tags stayed with the names after the swap and the deleted file's entry stayed, as expected. Asset contents unchanged |
| 02 on OneDrive | Two names swapped within a moment: not followed. OneDrive itself gave one of the files a conflict name, also with the app closed. The app wrote nothing, and finished the swap 7 s after the name was corrected. With 5 s between the renames the swap passed |
| 04 | Pass on local APFS, app open (8 s) and closed (6 s). The file was moved out of Trash through Finder scripting, not with the Put Back command. See the note on Delete below |
| 06 | Pass on exFAT: the entry stayed for 10 minutes and at 6.9 days, and was removed at 7.01 days. The sidecar was checked; the Missing row was not confirmed on screen |
| 07a, 12, 13, 15 | Not run: they need a second computer, VoiceOver, or a drive that is checked every minute |
| 07b | Pass on local APFS: nothing written for 75 s, the change was applied 63 s after the folder became readable |
| 07d | Partly run: entries for files that never arrived were left alone for 100 to 400 s on every drive above. The 10-minute wait and the later arrival were not run |
| 08 | Pass for one move, several moves, one and several removals, a restore, and Rescan clearing the text. Screen reader not run |
| 09 | Pass on iCloud Drive, app open: a move and a removal, and the online-only files stayed online-only. OneDrive not run |
| 10 | Pass on local APFS, app open, for a tag, notes, a whole-library rename and Delete, each within 0.5 s. Bulk edit not run |
| 11, 18 | Pass on local APFS |
| 14 | Pass on local APFS. The folder was added again by editing the test app's settings, not with the folder picker |

**Delete right after a restore:** if Delete is confirmed within about a second after the app restored an item's tags, the app's list does not show those tags yet. The file goes to Trash but its entry stays. On a trusted drive the entry was removed by itself after 62 s, with a copy saved; elsewhere it stays Missing for up to 7 days. No tags are lost.

Setup for every row: build with the identifier `com.tagbasedassetmanager.cleanupcheck`; use disposable libraries only, with `TAM-cleanup-check` folders in cloud services; use small files with different sizes unless a row says otherwise; tag them in the app and wait for one background check (or Rescan) so the app has seen them. Keep a copy of each `.asset-tags.json` and each asset's SHA-256 before the steps and compare afterwards. Record OS, build SHA, drive or service, app open or closed, row ID, expected and actual result, and latency. Never use a real library.

"Trusted drive" means local APFS or NTFS outside the untested sync folders the app recognizes, plus OneDrive and iCloud Drive on macOS. exFAT, network shares, CloudMounter, Dropbox, Google Drive under `~/Library/CloudStorage` or in a folder named `My Drive` or `Google Drive`, and the OneDrive, iCloud Drive, Dropbox and CloudMounter folders on Windows have no trusted file IDs. A sync folder the app does not recognize (for example a Syncthing folder on a local APFS or NTFS disk) is treated as trusted; record which kind you tested. Without trusted IDs: there, only a lookalike (same size, extension and modification time, and only one) can follow a rename, swaps keep tags with the names, and removal takes 7 days.

| ID | Action | Expected result |
|---|---|---|
| CLEANUP-01 | Rename a tagged file in Finder/Explorer, then move another to a folder that has a sidecar and a third to a folder that has none. Do it once with the app open and once with it closed, then open it | Tags, notes and UUID appear under the new name or folder; no Missing row remains. About 12 s plus three scans, or about a minute more for the folder without a sidecar |
| CLEANUP-02 | Swap the names of two tagged files; then renumber a series of three or more in one folder. Once open, once closed | Trusted drive: each file keeps its own tags, written in one change. Elsewhere: tags stay with the names |
| CLEANUP-03 | Close the app, move tagged files out of a folder, delete that folder, open the app. Repeat with the app open | The tags come back at the files' new place |
| CLEANUP-04 | Delete a tagged file in the app; then use Put Back / Restore in the system Trash. Once with the app open, once restoring while it is closed | No Missing row after Delete; after restore the same UUID, tags and notes return (after about 5 s, or 60 s if the folder has no sidecar) |
| CLEANUP-05 | Delete a tagged file in Finder/Explorer on a trusted APFS or NTFS drive; once with the app open, once closed | The row shows as Missing, then disappears within about 5 minutes without a click; the message names the file |
| CLEANUP-06 | Delete a tagged file outside the app on an exFAT drive. Wait 10 minutes. Then quit the test app, set that entry's `missingSince` (milliseconds) in its `sightings` file back by more than 7 days, open it and let a check run | The Missing row stays for the 10 minutes and is removed only after the stored time is changed |
| CLEANUP-07a | Tag a file on one computer only and open the synced library on a second computer that never saw the file, with the file absent | Nothing changes on the second computer; the row stays Missing |
| CLEANUP-07b | Make one folder unreadable, then delete a tagged file elsewhere | Nothing is moved or removed while the folder can't be read; the folder is listed under Needs attention |
| CLEANUP-07c | Make two copies (same size, extension and time) of a tagged file, then delete the original; and separately rename a tagged file to another extension | Both entries stay Missing; nothing is written |
| CLEANUP-07d | Copy a sidecar that names files into an empty folder; add the files only after 10 minutes or more | No entry is removed or moved, however long the files take; rows become ready when the files arrive |
| CLEANUP-08 | Cause one move, several moves, a removal and a restore | Status line reads "At HH:MM: Moved tags from a to b.", or "Moved tags for N items, including …", and the matching removal and restore texts; a path is shown when the folder changed; a screen reader reads the whole message; Rescan clears it |
| CLEANUP-09 | With online-only files in a cloud library, run rows 01 and 05; compare hashes of all assets on a local library | No asset file changes; no online-only file is downloaded (`ls -lO` shows `dataless`, or Files On-Demand status) |
| CLEANUP-10 | While a rename or deletion is waiting to be applied, add a tag, edit notes, bulk edit, rename a tag, and Delete a file | Each action succeeds, waits at most for one sidecar change, and no tag or note is lost |
| CLEANUP-11 | Delete a tagged file outside the app and open Remove missing entry during the wait; hold the dialog open for 2 minutes, then Cancel. Repeat, and while the dialog is open change that entry from outside (edit its tags in the sidecar or from another computer), then confirm | The app writes nothing by itself while the dialog is open. After Cancel cleanup continues. A confirm on the changed entry says "This entry has changed. The list is updated." and writes nothing |
| CLEANUP-12 | With VoiceOver or Narrator, cause two identical cleanup messages one after the other in the same minute | Record whether the second one is announced |
| CLEANUP-13 | Rename and delete tagged files on a drive that is only checked every minute (network share or CloudMounter) | The rename is followed by lookalike; removal waits 7 days; record the latency |
| CLEANUP-14 | Delete a tagged file in the app, remove the library from the app, add the same folder again, then put the file back | The tags do not return; the app's `sightings` file for the old library ID is gone after removal |
| CLEANUP-15 | On a second computer or by copying, let renamed or moved files arrive in a folder before that folder's sidecar does (at least 2 minutes apart) | Record what each computer writes and whether a conflict copy appears. No tags or notes are lost |
| CLEANUP-16 | Windows: set a sidecar read-only, rename a tagged file in that folder, and count write attempts for 5 minutes with Process Monitor | "Couldn't update tags in <folder>. Check that the folder can be written to." appears; no write loop (one attempt, and another only after 5 minutes or after the sidecar changes); clearing read-only lets the move complete |
| CLEANUP-17 | On exFAT: duplicate a folder with its tagged files and sidecar inside the library, Rescan, then rename one of the original files | The tags are not moved to the duplicate's file and the original entry is not removed; the duplicates stay reported |
| CLEANUP-18 | Delete a tagged file outside the app, use Remove missing entry at once, then put the file back | The tags do not return |

Run CLEANUP-06 and 08 once on macOS and once on Windows. Coverage matrix for CLEANUP-01 to 05, 07, 09 and 10, each with the app open and closed. Mark each cell with the result; an empty or "not run" cell is not a pass. A change "from another computer" means making the rename, move or delete on a second computer and watching the first.

| Place | macOS, this computer | macOS, from another computer | Windows, this computer | Windows, from another computer |
|---|---|---|---|---|
| Local drive (APFS / NTFS) | 01 to 05, 07c pass, open and closed; 07b, 10 pass, open only; 10 without bulk edit; 07d partly; 09 hashes unchanged | not applicable | 01 passes, open and closed; 02 to 05 pass, open only; 07, 09, 10 not run | not applicable |
| OneDrive | 01, 03, 05, 07c pass, open and closed; 02 passes unless OneDrive adds a conflict name; 07d partly; 04, 07b, 09, 10 not run | not run | not run | not run |
| iCloud Drive | 01, 02, 03, 05, 07c pass, open and closed; 09 passes, open only; 07d partly; 04, 07b, 10 not run | not run | not run | not run |
| Dropbox | not run | not run | not run | not run |
| CloudMounter | not run | not run | not run | not run |
| Google Drive | not run | not run | not run | not run |

## Backup import acceptance

Status: **run on one Mac, and in part on one Windows PC.** 2026-12-24, macOS 27.2.1 (Apple Silicon), debug build from e1fa4c0, small libraries of placeholder files. Files were changed by scripts, and the app and its file windows were operated through the accessibility interface.

On Windows 11 (build 26300), NTFS, 2026-12-25, a release build with its own identifier made from `feature/rename-move` plus the backup export fix, driven through the web view's debugging port with files checked from outside the app: the export and IMPORT-01, 02, 05, 06 (without a cancel during the scan) and 08 pass. 03, 04, 07, 09 and 10 were not run there.

| Rows | macOS result |
|---|---|
| IMPORT-01, 02, 03, 05 | Pass on local APFS and on exFAT |
| IMPORT-04 | Pass on local APFS; tags had followed both files after 8 s |
| IMPORT-06 | Pass on both for a closed file window, Escape, Back and the focus. Cancel during the scan was not run in the app, because the test library is scanned too fast |
| IMPORT-07, 08, 09, 10 | Pass on local APFS |
| Extra checks | Tab order, arrow keys, the export inside the dialog and the warning for another library pass. Screen reader not run |

On exFAT and FAT drives macOS lists names with accents in another Unicode form than the one stored on the drive. The app reads the stored form since 2026-12-24. Before that it refused to edit such items, did not scan such folders, and showed entries written on another computer as missing.

Use a disposable library with tagged files in two folders, a tagged folder, notes, an unknown field in one entry, a Unicode name and an untagged file. Record a hash of every asset and sidecar before each row.

| ID | Steps | Expected |
|---|---|---|
| IMPORT-01 | Export, delete all sidecars, Rescan, import with Keep and add | Every item has its tags, notes, UUID and unknown field again. The list shows them without a Rescan |
| IMPORT-02 | Export, change tags on several items in bulk, import with Replace | The confirmation gives the number of changed items and says how long Undo is offered. Tags and notes are those of the export |
| IMPORT-03 | Export, add a tag to one item, remove a tag from another, change a note, import with Keep and add | The added tag and the changed note stay, the removed tag is back |
| IMPORT-04 | Export, rename one file and move another, wait until their tags follow, delete their tags, import with Replace | Both get their tags at the new place |
| IMPORT-05 | Import the same file again | Everything is up to date, **Import** is off and no sidecar changes |
| IMPORT-06 | Close the file picker; cancel during the scan; close the review with Escape; go Back from the confirmation | Nothing in the library changes and focus returns to the button. Asset hashes are equal after every row |
| IMPORT-07 | Import a backup with an entry for a deleted file, one for a file that is now a folder, and a blocked manifest | Each is listed under its reason, the rest is imported |
| IMPORT-08 | Make one folder read-only, import into two folders, then allow writing and import again | The result names the sidecar, what was written and what was not. The second import finishes the job |
| IMPORT-09 | Change a sidecar outside the app while the review is open, then import | Nothing is written; the dialog asks to choose the file again |
| IMPORT-10 | Choose a text file named `.json`, a sidecar, and a backup with `backupVersion` 2 | A clear message for each, no change |

Also check once: keyboard only (Tab stays in the dialog, arrow keys switch the mode), **Export current metadata first** returns to the same review, and a backup of another library shows the warning.

## Spaces, Unicode and OneDrive

| ID | Scenario | Expected result |
|---|---|---|
| PLATFORM-01 | Folder/file names with spaces and accents, Japanese/Vietnamese names | Paths display/search correctly; no renamed normalized copies |
| PLATFORM-02 | macOS combining Unicode names; Windows non-English folder paths | Exact relative names preserved; no lossy conversion to collisions |
| PLATFORM-03 | Native picker Windows drive/UNC root and macOS path alias | Canonical selected root registered; scan valid on host; reopening restores it |
| PLATFORM-04 | OneDrive locally available library | Read-only scan works without OneDrive API/sign-in inside app; sidecars unchanged |
| PLATFORM-05 | OneDrive Files On-Demand placeholder/reparse entry | Skipped with visible issue where policy rejects reparse points; no content hydration requested by app |
| PLATFORM-06 | OneDrive sync/download during scan | Recoverable issues; background refresh picks up synced changes (refresh recovers; Rescan also works); app performs no metadata merge/delete |

## Background refresh acceptance

Use disposable libraries only, with the macOS test identifier `com.tagbasedassetmanager.refreshcheck`, and `TAM-refresh-check` folders in cloud services. Changes must appear without Rescan unless a row says otherwise; never claim an overflow or a dead watch was detected, only record what happened. Record OS, build SHA, service, row ID, expected and actual result, and latency where asked.

Per service (OneDrive, Dropbox, Google Drive, iCloud Drive) and OS:

| ID | Action | Expected result |
|---|---|---|
| REFRESH-S1 | Change a file in the library from the web or a phone | Change appears without Rescan; record the latency (macOS S2 probe 2026-11-28: OneDrive about 6 s, Dropbox about 2 s, others under a minute; Windows CloudMounter sends none and is polled every minute) |
| REFRESH-S2 | Leave an online-only file unopened while the app runs refreshes | It stays online-only (`ls -lO` shows `dataless` on macOS; Files On-Demand status on Windows) unless its Details preview was opened |
| REFRESH-S3 | Make the service create a sidecar conflict copy | The copy's name and the "Possible metadata conflict copy" warning appear within the service's recorded latency |
| REFRESH-S4 | Change tags on another computer, including a sidecar-only change | The row's tags update without Rescan |
| REFRESH-S5 | After a sync change, edit that row's tags inline before the refresh lands | First attempt says "This item changed outside the app. The list is updated; try again."; the typed tag stays; the Enter retry succeeds with no "rescan" text. Note whether a click was needed before the retry |
| REFRESH-S6 | After a sync change, edit that row's notes | The typed text is kept, the message appears (the notes-specific one when the notes changed too), and Save succeeds |

Once per OS:

| ID | Action | Expected result |
|---|---|---|
| REFRESH-01 | Add, delete and rename files and folders from Finder or Explorer, a few seconds apart | The first four changes in a minute each appear within about 5 s on a local volume; later ones in the same minute within about 30 s |
| REFRESH-02 | Copy 500 files into the library (a storm), locally and in a cloud folder | No progress bar or "Scanning library…"; after at most four quick refreshes in the first minute, background scans at most about once per 30 s; no visible jank; the parent folder row doesn't bounce |
| REFRESH-03 | Rename the library folder away, wait, rename it back | "Library folder unavailable, showing last scan" with rows kept; the notice clears within about 5 s of the folder returning and updates resume, without a restart |
| REFRESH-04 | Minimize 15 s, change a file from a phone, restore | No background scans while minimized; one background scan per restore; the change appears within about 5 s of restoring |
| REFRESH-05 | Open each dialog (such as Save current filters) and each menu that acts on a row, a tag or a library (the row context menu, the sidebar tag menu, Remove library), a notes editor, and type a tag without adding it, then make an outside change. Menus that only change the view, such as Color theme, don't block | The list doesn't change and nothing closes while open; once an outside change is waiting, the status reads "Live updates paused until the typed tag is added or cleared" for a typed tag alone and "Live updates paused until the notes edit is saved or cancelled" for a notes edit alone (also with Details hidden), and nothing names a draft whose row is scrolled out of view; changes appear right after closing, after Enter adds the tag, or after clearing the text |
| REFRESH-06 | Rescan while a background refresh runs | The refresh is cancelled; one normal scan runs |
| REFRESH-07 | Stop a scan, then make outside changes | No background scan until the next Rescan; the status stays empty |
| REFRESH-08 | Keyboard navigation and VoiceOver/Narrator during a storm | Focus never falls to the page; the focused row or its neighbour keeps focus; the search box keeps focus when it had it; status changes are announced without repetition |
| REFRESH-09 | Scroll partway down, then insert rows above from outside | The top visible row stays where it was; selection, sort and filters unchanged |
| REFRESH-13 | Click Validate metadata while a refresh runs | The window never freezes |
| REFRESH-14 | Idle 10 minutes with no outside changes, on the `refresh-debug-counter` feature build | Settings file unchanged; a rename preview stays valid; the debug start counter shows no more starts than the safety net allows |
| REFRESH-15 | Build with `TAG_ASSET_MANAGER_MAC_WATCHER=off` (macOS) | Status reads "Live updates are off in this version; checking every minute"; outside changes still appear on focus and within a minute; a build with any value other than empty, `on` or `off` fails |
| REFRESH-18 | Add a tag in the app, then within 30 s add a file from Finder or Explorer | The new file appears within about 5 s, not 30 s |
| REFRESH-19 | Sleep the computer for 10 minutes with the app visible, wake it, then change a file | The change appears within about 5 s, or on the first focus; no stale folder-unavailable notice stays once the volume is back |
| REFRESH-20 | Use a library on a large SMB share | Status says it checks every minute; record one background check's duration; checks are never closer than five times that duration; the window stays responsive |
| REFRESH-21 | Use a 50,000-file local library | Record one background refresh's duration and memory; typing and scrolling stay responsive while it runs |
| REFRESH-22 | On an exFAT drive (macOS), delete a tagged file in Finder, then Put Back | The row shows as missing with its tags, then returns ready with the same tags after Put Back; the sidecar entry is unchanged |
| REFRESH-23 | Install an update while a background refresh runs on a large library | The button reads "Preparing to install…"; the install starts within 10 s, or the dialog says to wait; the app never hangs |

Windows only:

| ID | Action | Expected result |
|---|---|---|
| REFRESH-10 | Rename the library's parent and grandparent folders while the app is visible, and while minimized | Renaming works while minimized; while visible, record whether Windows refuses it; the app shows the folder-unavailable notice rather than wrong rows |
| REFRESH-11 | Rename the library's parent folder from OneDrive on the web | Record whether OneDrive reports a sync error; the app recovers once the path is valid |
| REFRESH-12 | Eject a USB library while the app is minimized, then reinsert it | Folder-unavailable notice with rows kept; updates resume after reinsertion |
| REFRESH-16 | Copy enough files at once to overflow the watcher buffer, then later copy a single file | The bulk copy still shows up (notify 9.0 sends a rescan on overflow); the later single-file copy appears within about 5 s |
| REFRESH-17 | Delete the library folder and recreate it, and separately rename it away and back, while visible | Record whether a "Library folder unavailable" refresh happened before the folder returned. If it didn't, live updates resume only after a hide/show or a library switch; that is the accepted watcher gap, not a pass of the folder-return requirement |

Path-based revalidation is not protection against hostile local process swapping paths between checks and OS operations. Run stable-directory tests, not adversarial concurrent mutation of valuable data. Handle-relative hardening remains known limitation.

## Future milestones — not current acceptance

- Sync same library Windows/macOS through OneDrive; metadata compatibility requires cross-OS manual test, not just host unit tests.
- Dedicated metadata validation report/action across library.
- Confirm same-folder reconnect of missing metadata; preserve UUID/tags/notes; no automatic matching/hash.
- Open/reveal/copy spaces/Unicode paths using native integration; no shell interpolation.
- Validate/export to explicitly selected JSON backup location; no upload.
- Write failure/conflict copies preserve metadata, no auto-repair or delete.

## Release-readiness follow-up (2026-10-08)

Current acceptance/deferred gates are consolidated in [release readiness](release-readiness.md). Clean optimized Apple Silicon app with isolated app-data and unchanged production CSP/window policy reached complete no-library Workshop UI in three fresh launches; Hide/unhide and minimize/restore completed with screenshots inspected. Disposable copy from unsigned DMG also launched. Subsequent populated Coral startup5/5 and120-second app-hidden recovery passed with screenshots/hashes. User reports manual sleep/wake pass; OS sleep chronology/preview retention not independently verified. Longer background soak and historical blank-window cause remain open.

Initial automated folder/bulk Trash attempt was blocked at picker authorization. Subsequent user manual report says supplied checks passed except ambiguous inspector Delete label; independent hashes confirm remaining/root metadata and both bulk files unchanged at original paths, plus exact disposable folder contents preserved in system Trash. Inspector action now explicitly labeled Delete this item; toolbar Delete selected still applies whole selection. Subsequent folder restore and bulk-file create-only recovery restored all six baseline hashes; final user Rescan screenshot shows four root rows with original tags and Needs attention0. Normal folder/bulk recovery passed; Finder bulk Put Back and forced native partial failure remain unverified. Updated inspector label is component-tested and manually confirmed on rebuilt isolated app after native row-selection automation timed out. Existing injected partial-failure tests pass but do not substitute for TRASH-04 native restore/Rescan. For manual continuation, launch only preserved isolated test app and explicitly choose its disposable library. Test Cancel/Review without changes, then folder and exact two-file selection with untouched sibling; inspect system Trash and verify SHA-256/remaining-sidecar preservation. Restore through system file manager and Rescan. Never empty Trash or induce failures against real libraries. Windows CI tests/unsigned NSIS build and Intel cross-build passed; their native hardware/manual acceptance remains unverified. User reports local OneDrive scan/tag/restart/sync-status pass, with exact asset/sidecar delta independently checked; second-device/cross-OS sync, placeholders/conflict flows and signed/notarized/quarantined installer acceptance remain open. See [progress log](progress-log.md#release-readiness-continuation-2026-10-08) for durable evidence and local packaging checks.

## Automation boundary

Frontend suites cover parser/catalog, UI, fixture consistency, typed invoke bridge and async lifecycle/stale results. Rust tests cover scanner/root/settings plus manifest parsing, mutation/identity preservation and atomic-write failure behavior. Tag rename adds interface tests in jsdom and Rust tests on disposable fixtures; one Rust test reads `src/components/TagRenameDialog.tsx` to pin the native rejection wording the dialog depends on. jsdom keeps the browser's synchronous `window.confirm`, but in the desktop app the dialog plugin replaces it with an async stub that never asks; `src/nativeDialogs.test.ts` therefore fails if app source calls `window.confirm`, `alert` or `prompt`. UI mocks and browser screenshots do not prove native picker or platform permission behavior. Native platform manual matrix still needed before distributing.

## Remembered layout and source commit acceptance

Run in part on macOS on 2026-12-24; the results are under [More previews acceptance](#more-previews-acceptance).

| ID | Steps | Expected |
|----|-------|----------|
| LAYOUT-01 | Switch to Cards, sort by Modified descending, collapse the sidebar, close Details, hide Path and widen Name. Quit and open the app again. | Everything comes back the same. |
| LAYOUT-02 | Quit, replace `layout.json` in the app's data folder with `{`, and open the app. | The default arrangement shows, with no error, and the next change is remembered. |
| LAYOUT-03 | Look at the version in a release build and in a local build. | The release build shows the version and a short commit; the local build shows the version alone. |

## More previews acceptance

Results: **run in part on one Mac (macOS 27.2.1) on 2026-12-24, in a debug build with its own identifier and a disposable library, and in part on one Windows PC on 2026-12-25.** The library files were unchanged at the end.

On Windows 11 (build 26300), NTFS, 2026-12-25, a release build with its own identifier made from `feature/rename-move` plus the backup export fix, driven through the web view's debugging port with files checked from outside the app: PNG, BMP and one-page TIFF pictures, the HEIC message, MP4, MOV and WebM, all four MKV kinds of PREVIEW-23 with seeking, subtitles with a damaged file (PREVIEW-22), a .doc, an .xls, and a PDF with search pass. Nobody listened to the sound. PREVIEW-18, 21, 25 and the rest of 17, 19 and 20 were not run there.

| ID | Steps | Expected |
|----|-------|----------|
| PREVIEW-17 | Open a PDF with text and links in the Space window. Select and copy text, search for a word on several pages, press a link inside the document and a web link. | Text is copied; the number of matches shows and Next and Previous move between them; the inside link goes to its page; the web link shows its address and opens the browser only after you agree. |
| PREVIEW-18 | Select a password-protected PDF; give a wrong password, then the right one; select another file and come back. | The wrong password is refused with a message, the right one shows the pages, and it is asked for again after coming back. |
| PREVIEW-19 | Select a TIFF with one page, one with several pages, a palette TIFF from a scanner, and a HEIC photo. | macOS shows all four and says when only the first page is shown. Windows shows the first two and a message for a TIFF it can't read and for HEIC. |
| PREVIEW-20 | Select a .doc and a .ppt written by Word and PowerPoint, and a password-protected one of each. | The text shows as paragraphs and as slides; protected files say so. |
| PREVIEW-21 | Select a .docx and a .pptx with pictures, one of them with more than 20 pictures or an EMF drawing. | Pictures show at their place in the text and on their slide; the number of pictures left out shows. |
| PREVIEW-22 | Put `film.srt`, `film.en.srt` and a damaged `film.de.srt` beside `film.mp4`, Rescan, and play the video. | The player offers Off, Subtitles and English, off at first; the chosen text shows at the right time; the damaged file is named. |
| PREVIEW-23 | Play an MKV with H.264 and AAC, one with H.265 and AC-3, one with MP3 sound and one with VP9; seek to the middle and the end. | The first three play with picture and sound in step and seek at once; on macOS the last says VP9 can't be played here. On Windows AC-3 may have no sound. |
| PREVIEW-24 | macOS: select an MKV over 1 GiB, then press Read and play; select another video while it reads. | Nothing is read until you agree; the text says the whole file is read once; choosing another video stops it. |
| PREVIEW-25 | Replace or delete an MKV while it plays. | Playback stops or the new file loads; no part of another file is ever shown. |
| PREVIEW-26 | Play MKV films with text subtitles inside: one from FFmpeg with SubRip, ASS and WebVTT, one from mkvmerge that also has picture subtitles, one whose picture starts at 3 seconds, and one over 1 GiB whose table does not list the subtitles; also one with an `.en.srt` beside it. Choose each entry, in the list under the player and in the player's own menu. | Subtitles are off at first. The names show language and title. The text matches the picture at every place, also after seeking. Picture subtitles are counted in a line. The large film asks before it is read, and Off takes the question away. |
| PREVIEW-27 | Play an MP4, a MOV, an MKV and a WebM with three sound tracks of different tones, the second marked as default; an MKV that also has a DTS track and subtitles; one whose picture starts at 3 seconds; one over 1 GiB; and a video with one sound track. Switch while it plays, while it is paused, and at another speed and volume. | The list shows title and language and starts with the default. Each choice gives its own tone and goes on from the same moment, playing or paused, at the same speed and volume, and the subtitles still fit. DTS is named as not playable. The video with one track has no list. No file changes. |
| PREVIEW-28 | With two MP4 films that have English and Vietnamese sound and `.en.srt` and `.vi.srt` files, an MKV with both inside, and a film with one sound track and no subtitles: choose Vietnamese sound and English subtitles in the first film, then open the others. Close the app, start it again and open them once more. Then choose Off and the film's default sound, and repeat. | Every film that has the languages starts with them, also after the restart. The MKV shows its subtitles as chosen, but reads them only once it is played. The film without them starts as always and nothing is forgotten. After Off and the default sound every film starts its own way again. |
| PREVIEW-29 | With an MP4, a MOV, an MKV and a WebM of about 10 minutes and a clip of 2 minutes: play each, skip to the middle and pause. Select another file and come back. Close the app while a film plays, and start it again. Open the preview window while the details panel plays, play on there and close it. Rename and move a film. Change the sound track. Skip to the last seconds. Use **Start from the beginning**. | Each film opens paused, 5 seconds before the place, and shows that picture and the line "Continues at …". The clip always starts at the beginning. The panel is paused while the window is open and then stands where the window stopped. A renamed or moved film keeps its place. Another sound track goes on at the same moment. After the last seconds or the button the film starts at the beginning. |
| PREVIEW-30 | macOS: play a WebM with VP8 and one with VP9 and two sound tracks, both well over 4 MiB, one of about 250 MB and one over 256 MB. Skip to the middle and the end, change the sound track, select another file and come back. Look at them in Cards. | The first three play to the end, and skipping works everywhere. The one over 256 MB plays its beginning, and a line says so. The cards show pictures. No file changes. |
| PREVIEW-31 | Play films with English and Vietnamese text subtitles inside: an MP4, a MOV, an M4V with chapters, an MP4 with two sound tracks, and an MP4 whose picture starts at 4 seconds. Choose Vietnamese in the first and open the others. Also change the sound, skip, restart the app, and on macOS choose in the player's own menu. | Subtitles are off in the first film until chosen; the others start with Vietnamese. The text fits the time shown, also after skipping. Chapters are not in the list. The player's own menu shows every track once and the list follows it. No file changes. |
| PREVIEW-32 | With `film.en.srt`, `film.en.ass` and `film.vi.ass` beside `film.mp4`: the `.ass` files have doubled lines, a drawing, effects and a comment. Choose each entry and skip. Then rename, move and delete the video with its subtitles, and undo each. | The list shows English (SRT), English (ASS) and Vietnamese. Each line shows once, at the right time, without effects or comment. The dialogs name all three files, they go along with the video, and Undo brings them back. |
| PREVIEW-33 | In Cards, with a film with a dark picture, one with a light picture and an MKV of 10 minutes, and a clip of 2 minutes: stop each somewhere, and watch the MKV's card while it plays. Restart the app and rename a film. Skip to the last seconds of one, use **Start from the beginning** in another, and use **Forget where it stopped** with one film and with several. Try light and dark themes, and rest the mouse on a card. | Each stopped film has a bar of the right length, the clip has none. The bar grows while the film plays and stays after the restart and the rename. It goes away at the end, after starting over and after forgetting, and a paused film in the details panel goes to 0:00. The bar can be seen on both pictures in every theme. The tooltip says where the film stopped. |
| SEARCH-01 | In a library with folders inside folders, search for a name, click a tag, and choose Untagged. Compare with the counts in the sidebar. Look at List, List without the Path column, and Cards. Use **Show in its folder** and go back by the folder names. Choose **This folder only**, restart the app, and choose **Subfolders too** again | Items from all folders below are found and each says where it is. A click finds as many items as its count says. Show in its folder opens the folder without filters and selects the item, and going back brings the search back. This folder only finds only the direct contents and is remembered. Without a filter the list shows the folder |
| SEARCH-02 | While searching, move one result, then Undo. Select results from several folders and move them into a folder that holds one of them. Select a folder and an item inside it | The moved item stays listed with its new folder and its tags, and Undo takes it back. The Move dialog says how many items stay and that Undo won't be offered. Rename says why it is off for several folders; Move and Delete say why they are off for the folder and its item |
| SEARCH-03 | In a library of 50,000 files, type a name letter by letter in List and in Cards | The results follow the typing, and the app stays usable |
| DUPLICATES-01 | In a library with a file copied into several folders under other names, a pair of small files, two files of the same size that differ only at the end, and empty files: choose **Find duplicates** and **Start** for the whole library and for an open folder. Use **Choose all but one**, change the choice, and use **Show in its folder** | Only real copies are listed, the group that wastes most first. Nothing is chosen at first, the last copy of a group can't be chosen, and tags or notes only on chosen copies are named. No file changes |
| DUPLICATES-02 | Choose copies and delete them, then Undo. Then search again, change or remove the staying copy outside the app, and delete | Only the chosen files go to the Trash or Recycle Bin, and Undo brings them back with their tags. When the staying copy changed, nothing is deleted |
| DUPLICATES-03 | With two copies of a file of 2 GB: search, press **Stop** in the middle, and search again to the end. Close the dialog in the middle of another search. Search a library of 50,000 files | Progress is shown, Stop ends the search at once and shows no result, the second search finds the pair, and the app can be used afterwards. The large library is searched without a long wait |
| DUPLICATES-04 | With two groups whose copies have different tags: choose all but one, delete, and Undo. Repeat with **Add to** turned off for one group. Repeat with a tag file that can't be written, then make it writable and confirm again | The staying copies get exactly the tags that would be lost, except where it is off. One Undo brings the files back and removes the added tags; IDs, notes and other fields stay. While the tags can't be written nothing is deleted, and the second try works |

| ID | Result on macOS |
|----|-----------------|
| PREVIEW-17 | Pass for search, Next and Previous, and the web link question with Cancel. Not run in the app: copying text, a link inside the document, and Open in browser |
| PREVIEW-18 | Pass after a fix: a refused password left the field without focus, so it could not be typed over |
| PREVIEW-19 | Pass for a one-page TIFF and a HEIC picture, in the panel and on the cards. The several-page and palette files were not run |
| PREVIEW-20 | Pass for a .doc written by macOS. No .ppt and no protected file was at hand |
| PREVIEW-21 | Pass for one picture in a .docx. A .pptx, more than 20 pictures and an EMF drawing were not run |
| PREVIEW-22 | Pass with an MKV, an English .srt, a Vietnamese .vtt and a damaged .srt |
| PREVIEW-23 | The H.264 and AAC film plays; the H.265 and AC-3 one and the MP3 one open with the right length and size, and played in a macOS web view outside the app. VP9 is named. Seeking was only run outside the app, and nobody listened to the sound |
| PREVIEW-24 | Pass for the question. The large file was empty, so it was then reported as damaged; stopping a long read was not run |
| PREVIEW-25 | Not run |
| PREVIEW-26 | Pass on 2026-12-27 in the details panel and the preview window, with films made with FFmpeg and mkvmerge, one of them 1.6 GB. The text matched the seconds shown in the picture, also after skipping and in the film that starts at 3 seconds. The picture subtitles were a text track relabelled as one. No file changed. The same films pass on one Windows 11 PC, after a fix: in the film that starts at 3 seconds the text was 3 seconds late. There a script switched the tracks in place of the player's own menu. Real films, network drives and cloud folders were not tried |
| PREVIEW-27 | Pass on 2026-12-27 in the preview window and the details panel, with films of up to 1.7 GB made with FFmpeg and mkvmerge. The app itself gives no tone to measure on macOS: for MKV it was measured in a macOS web view outside the app, with the bytes the app's code makes, and was right for AAC, MP3 and AC-3; MP4 and MOV were measured the same way with a trial script; WebM was not measured, and nobody listened. On one Windows 11 PC everything passes in the app, with the tone measured for every track of every format. AC-3 doesn't play in that web view, and the app says so. No file changed. Real films, network drives and cloud folders were not tried |
| PREVIEW-28 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier), in the details panel and the preview window, with films of 20 seconds made with FFmpeg. Before play the MKV showed no lines, afterwards it did. Playing a film turned no subtitles on by itself. No film changed. The app was not tried on Windows, with captions switched on in the system settings, or with an MKV over 1 GiB |
| PREVIEW-29 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier), with films of about 10 minutes made with FFmpeg. Closing the app while it played lost less than a second. The rename was made outside the app; a file moved to another folder and back kept its place too. Rename and Move in the app itself, and opening the film in the other folder, were not tried. The WebM played only to 2:41 of 10:06, an older bug on macOS, fixed afterwards (PREVIEW-30). No film changed. The app was not tried on Windows |
| PREVIEW-30 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier), with films of 10 minutes made with FFmpeg: VP8 (16 MB), VP9 with two sound tracks (25 MB) and VP8 (247 MB), and one padded to 287 MB. The 16 MB film played to its last second. For the 247 MB film the app and its web view together took 1.1 GB at the peak; selecting such films again and again did not add up. The app was not tried on Windows, where nothing changes, or with a cloud folder |
| PREVIEW-31 | Pass on 2026-12-28 on one Mac in the preview window (debug bundle with its own identifier), with films of one minute made with FFmpeg. The text was compared with the time at two places in each film. Films from other tools, picture subtitles, closed captions, network drives and cloud folders were not tried. The app was not tried on Windows |
| PREVIEW-32 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier) with hand-written `.ass` files. English (SRT) was listed but not chosen in this run. Files made by fans, `.ssa` files in the app and cloud folders were not tried. The app was not tried on Windows |
| PREVIEW-33 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier), with films made with FFmpeg, in the themes Workshop, Coral, Midnight and Ember; for the others the contrast was only calculated. The rename was made outside the app. The tooltip and forgetting several films at once were only checked by the automated tests. No film changed. The app was not tried on Windows |
| SEARCH-01 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier) in a library of 10 items. Opening a found folder with a double-click was only checked by the automated tests |
| SEARCH-02 | Pass on 2026-12-28 for moving one result, its tag and Undo; no file changed. Selecting several results, the texts for them in the Move dialog and the refusals were only checked by the automated tests. How the Move dialog looks was not seen, because macOS treated every window as covered during the run |
| SEARCH-03 | Pass on 2026-12-28 with 50,000 empty files: 1.0 to 1.5 seconds for the first letter and 0.35 to 1.1 for the next ones, including 0.4 to 0.8 for the measuring itself. SEARCH-01 to SEARCH-03 were not run on Windows |
| DUPLICATES-01 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier) with 10 files in three folders. No file changed |
| DUPLICATES-02 | Pass on 2026-12-28: three copies deleted and brought back with their tags. With another date on the staying copy nothing was deleted, and the app asked to try again. A staying copy that was removed was only checked by the automated tests |
| DUPLICATES-03 | Pass on 2026-12-28. The pair of 2 GB was compared too fast to press Stop, so it ran with 8 copies of 2 GB that share their storage: Stop answered at once, the whole search took 9 seconds, and one after closing the dialog in the middle worked too. 50,000 small files took 12 seconds in the debug build, and the number of groups agreed with a separate count by checksum. DUPLICATES-01 to DUPLICATES-03 were not run on Windows, on a hard drive, a network drive or with files only in the cloud |
| DUPLICATES-04 | Pass on 2026-12-28 on one Mac (debug bundle with its own identifier) with two groups of three and two copies; the tag files were compared before and after. An Undo that stops halfway was only checked by the automated tests. Not run on Windows |
| LAYOUT-01 | Pass for Cards, the sidebar and Details. Sort order, columns and widths are written to the file but were not changed in this run |
| LAYOUT-02 | Pass |
| LAYOUT-03 | Pass for a build with the commit set: `Version 0.21.0 (504b575)` |

Found, not caused by this change: an ordinary MP4 has a black picture on its card. The window was in the background during the run. Fixed on 2026-12-24: WebKit ends the seek before the frame can be drawn, so the thumbnail now waits for the frame. Checked by running the app's thumbnail code in a macOS web view outside the app, with MP4, MOV (H.265) and WebM and the window in front, behind and hidden; not yet repeated in the app itself.

## Rename and move acceptance

Status: **run on macOS on 2026-12-24 (Apple Silicon, debug bundle of `feature/rename-move`) and on Windows on 2026-12-25.** Results are below the table.

Use a disposable library with tagged files in two folders, a tagged folder with its own sidecar, a folder whose tags are in its parent's sidecar, notes, an unknown field in one entry, a Unicode name, an untagged file and a video with a subtitle file. Record a hash and the modification time of every asset before and after the run: apart from their paths, nothing may differ.

| ID | Steps | Expected |
|---|---|---|
| MOVE-01 | Rename a tagged file with the menu, another with F2 | New name on disk, same extension, tags and notes kept. The row is selected and has the focus, also when it sorts elsewhere. The sidecar has the same UUID and unknown field under the new name |
| MOVE-02 | Change only the case of a name; type a taken name, also in other case; type `a/b`, `con`, `.x` and an empty name | The case change works. Each other name shows its problem and **Rename** is off |
| MOVE-03 | Open Rename, create a file with the new name outside the app, confirm | The app refuses and both files are unchanged |
| MOVE-04 | Rename a folder with its own sidecar and one whose tags are in its parent's sidecar, then open them | Tags stay on both, also on the items inside |
| MOVE-05 | Move two selected files from the bar to a folder found by typing, then to the library folder | Files and tags are at the new place, no Missing row appears |
| MOVE-06 | Move a folder; look at the folder list | It isn't offered for itself, for anything inside it, or for the folder it is in |
| MOVE-07 | Delete a tagged file outside the app and move a file of the same name to its folder before cleanup runs | The app refuses and names the missing item |
| MOVE-08 | Make the destination's folder read-only and move two files there | Nothing changes and the reason is shown. Allow writing again and the move works |
| MOVE-09 | Play a video in the details panel, then rename it | It is renamed, the preview loads it again, and the dialog named the subtitle file |
| MOVE-10 | Type a tag without Enter, then open the row menu | Rename and Move are off and say why |
| MOVE-11 | Escape and Cancel in both dialogs; Tab around them | Nothing changes, the focus stays inside and returns to the row |
| MOVE-12 | Repeat 01, 02, 03 and 05 on exFAT | Same results, and no empty item is left behind |
| MOVE-13 | Repeat 01 and 05 in OneDrive and iCloud Drive, also with an online-only file | Same results, and the app doesn't download the online-only file (OneDrive does so itself, see the results) |
| MOVE-14 | Windows only: rename a file that another program has open | The app refuses with the reason, and the file and its tags are unchanged |
| MOVE-15 | New folder in the library folder and in a subfolder, in List and in Cards, once with a search active | The folder is on disk and empty, no `.asset-tags.json` is written, and its row is selected, visible and focused |
| MOVE-16 | New folder with a taken name in another case, a Missing entry's name, `a/b` and `CON` | The dialog says why and makes nothing |
| MOVE-17 | Drag one row, a selection, and a card onto a folder; confirm with Enter | The label names the items and the folder, the folder is highlighted, nothing moves before Enter, and then tags and notes go along |
| MOVE-18 | Drag onto the folder path, the Up button, a file, the dragged folder itself; hold a drag at the bottom edge of a long list | Only folders the items can go to are highlighted, the list scrolls, and a drop elsewhere does nothing |
| MOVE-19 | Press Escape during a drag; release outside the window; switch to another app during a drag | The label goes away, nothing opens and no row is stuck highlighted |
| MOVE-20 | Drag a row with a typed tag, and one with a metadata problem | The label says why it can't move, and dropping does nothing |
| MOVE-21 | Move three tagged files, then press **Undo** below the list | The line says what was moved and where. All three are back with tags, notes and UUIDs; the line says so and has no Undo button; the app stays in the folder on screen |
| MOVE-22 | Rename a file and press **Cmd+Z** / **Ctrl+Z**. Rename again, type in the search box and press it there | The old name is back. In the search box only the typed text is undone |
| MOVE-23 | Move a file, put another file with its name in the old folder outside the app, then Undo | A dialog says the name is taken. Nothing changed, nothing was replaced, and Undo is still offered |
| MOVE-24 | Move a file, change its tags, then Undo | It goes back with the new tags |
| MOVE-25 | Move a file, type a tag for it without saving; also close the line, and switch the library | Undo is off with the reason while the tag is typed. After closing or switching nothing is offered, and the shortcut does nothing |
| MOVE-26 | Rename a video with `film.srt` and a tagged `film.en.srt` beside it, turn on its subtitles in the player, then Undo | Both files get the new name in the same step with their tags, and the player offers them. Undo gives all three their old names |
| MOVE-27 | Move the same video to another folder, once with the checkbox on and once off | On: the button counts three items, and all three move. Off: the dialog warns, and only the video moves |
| MOVE-28 | Put `film.mkv` beside `film.mp4` and move the MP4; rename a video to a name that one of its subtitles can't take | The dialog says that another video uses the files, and they stay. The taken name is shown while typing |
| MOVE-29 | Add a tag to one file in the list and press **Cmd+Z** / **Ctrl+Z** right away, without clicking anything | The line says what was added and where. The key takes the tag back, and the line says so without an Undo button |
| MOVE-30 | Select three files of which one has `flexi`, add `flexi` in bulk, then Undo | The line counts two items. The file that had the tag before keeps it; notes and unknown fields are unchanged; the selection stays |
| MOVE-31 | Add a tag in bulk, add another tag to one of the files in its `.asset-tags.json` by hand, then Undo; press it again if the app asks for that | The tag added by hand stays, the one from the bulk edit is gone |
| MOVE-32 | Add a tag in bulk, make the folder read-only, then Undo; make it writable and Undo again | A dialog names the error and the files that were not changed back. The second Undo works |
| MOVE-33 | Select five files, among them `part.stl` and `part.3mf` with tags, choose **Rename…** in the bar, then try each rule; confirm **Number** | The preview follows the typing, in the order of the list. The two parts get the same number. Tags go along, the items stay selected and the line counts them |
| MOVE-34 | Press **F2** and use the row menu on a selection; rename a video with its subtitles in it, then press **Cmd+Z** / **Ctrl+Z**; rename again and use the Undo button | Both open the dialog for several items. Subtitles follow their video. Every item gets its old name back in one step |
| MOVE-35 | Open the dialog, make a file with one of the new names in Finder or File Explorer, then confirm | The dialog names the taken name, and no item was renamed |
| MOVE-36 | Rename several tagged files on an exFAT drive, one with an accent in its name, then Undo | Names and tags are right after both steps; the files' contents are unchanged |
| MOVE-37 | Select two tagged files, open **Move to…**, type a name no folder has, choose **Make “…”**, then press Enter twice with a pause between; Undo | The first Enter makes the folder where the files are, and it is chosen. The second moves the files with their tags. Undo brings them back, the folder stays |
| MOVE-38 | Choose a folder in the list, then **New folder**; make a folder with the typed name in Finder or File Explorer, then press Enter; change the name and press Enter; cancel the move | The taken name is refused and the row stays open. The other name is made in the chosen folder. After Cancel nothing has moved and the new folder is there |
| MOVE-39 | Delete two tagged files, one with notes, then **Cmd+Z / Ctrl+Z** | The line says what was moved. Afterwards both are in their folder with the same content, tags, notes and unknown fields, selected, and gone from the Trash / Recycle Bin. A Rescan shows no Missing entry |
| MOVE-40 | Delete a folder that has its own tags and files with tags, then Undo; delete a folder tagged in its parent's sidecar, then Undo | Everything inside and all tags are back both times |
| MOVE-41 | Delete two files, make a file with one of the old names in Finder or File Explorer, then Undo; remove it, then Undo again | The first Undo names the taken name and changes nothing. The second brings both back |
| MOVE-42 | Delete a file, remove it from the Trash / Recycle Bin by hand, then Undo | The app says that it is no longer there, and nothing changes |
| MOVE-43 | MOVE-39 on an exFAT drive, one file with an accent in its name | As MOVE-39 |
| MOVE-44 | Delete a file, rename another one, then **Cmd+Z / Ctrl+Z** twice | Only the rename is undone. The deleted file stays in the Trash / Recycle Bin |
| MOVE-45 | Tag files so that some have `todo`, some `open` and one both; save a search for `todo` and filter by it; rename `todo` to `open`, then **Cmd+Z / Ctrl+Z** | The line counts the renamed items. Afterwards every file has exactly its old tags, notes and unknown fields; the saved search and the filter use `todo` again |
| MOVE-46 | Pin the group `status`, rename it to `state`, then Undo | The pin follows the rename and comes back with it |
| MOVE-47 | Rename a tag, delete one of its files in Finder or File Explorer, edit the saved search the rename changed, then Undo; press it again if the app asks for that | The other files are back. A dialog lists the deleted file and the saved search, which stays as edited |
| MOVE-48 | Make one folder read-only, rename a tag that is in it and in another folder, then Undo | The rename stops halfway with its notice. Undo gives the renamed files their old tag, and the notice goes away |
| MOVE-49 | Rename a tag on 4,000 files in one folder, then Undo | Both finish within a few seconds |
| MOVE-50 | Clear a note that has several lines and save, then press **Cmd+Z** / **Ctrl+Z** | The line says that the notes were removed. The key brings the exact text back, line breaks included; tags, UUID and unknown fields are unchanged |
| MOVE-51 | Change a note, add a tag to the same item in `.asset-tags.json` by hand, then Undo; press it again if the app asks for that | The old note is back and the tag added by hand stays |
| MOVE-52 | Change a note, change it again in `.asset-tags.json` by hand, then Undo; press it again if the app asks for that | The app says that the notes have changed since, and nothing is written |
| MOVE-53 | Type notes without saving, add a tag to the same item in the list, then Undo, then save the notes | The typed text stays the whole time and is saved |
| MOVE-54 | Import a backup with **Replace** after changing several items in different folders, then press **Cmd+Z** / **Ctrl+Z** | The line names the import. Every item has its tags, notes and unknown fields from before the import again; files are unchanged |
| MOVE-55 | Delete all `.asset-tags.json` files, import a backup, then Undo | The entries are gone again and don't come back after a Rescan |
| MOVE-56 | Import with **Replace**, change one imported entry by hand, then Undo | A dialog lists that item as changed since the import; it keeps its content and the others go back |
| MOVE-57 | Import with **Replace**, make one folder read-only, then Undo; make it writable and Undo again | A dialog names the file and the items not changed back. The second Undo works |
| MOVE-58 | Import into 4,000 items in one folder, then Undo | Both finish within a few seconds |
| MOVE-59 | Export with the app a library that has saved searches and a pinned category, remove the library, add it again, import the file, then Undo | The preview lists the searches and the category. They are back in the sidebar after the import and gone again after Undo; no file in the library changes |
| MOVE-60 | Export, rename a tag that a saved search uses, then import with **Replace** | The items have the old tag and the saved search looks for it again |
| MOVE-61 | Give a saved search other filters than in the backup, then import with **Keep and add** | The preview says that it stays, and it does |
| MOVE-62 | Import saved searches, change one of them, then Undo | The changed one stays and is listed; the others are gone |
| MOVE-63 | Open a backup with saved searches in an older version of the app | Tags and notes can be imported as before |
| MOVE-64 | Change the tags of several items in one folder, restore one of them from an older backup, then Undo | Only that item gets its old tags and notes; the others in the same folder stay. Undo takes it back |
| MOVE-65 | Do the same with a folder that has folders in it | The folder's own tags and everything in it are restored, nothing outside it |
| MOVE-66 | Select a file and a folder and restore both; also choose an item that is newer than the backup | Both are restored. The newer item is listed as not in the backup and keeps its tags |
| MOVE-67 | Rename a file in the app after the backup, then restore it | It gets its old tags under its new name |
| MOVE-68 | Restore a folder with 4,000 items, then Undo | Both finish within a few seconds |
| MOVE-69 | Delete a tagged video with `film.srt` and a tagged `film.en.srt` beside it, then Undo, and play it | The dialog lists all three and the button counts them. All go to the Trash / Recycle Bin and come back in one step with their tags, and the player offers the subtitles |
| MOVE-70 | Do the same, but turn the checkbox off after **Review delete** | The dialog goes back to the first step and says that the subtitle files stay. Only the video is deleted |
| MOVE-71 | Delete one of two videos that use the same subtitle file | The dialog says that another video uses the file, and it stays |

MOVE-15 to MOVE-20 were run on macOS on 2026-12-25 (Apple Silicon, APFS, debug bundle of `feature/new-folder-drag` with its own identifier, a throwaway library, real pointer events, files checked from outside the app). All pass. For Windows see below.

- MOVE-15: the search was active in List only. The name with accents was made as typed.
- MOVE-16: a folder that appears after the dialog opened is refused by the native side, too.
- MOVE-17: the UUID, tags, notes and an unknown field went along. In Cards one card was dragged, not a selection.
- MOVE-18: a folder with its own sidecar was moved as well. Edge scrolling was tried at the bottom edge.
- MOVE-20: the typed tag was tried on a folder and the metadata problem on a file.

Before that, the page was driven with a mouse in Playwright's WebKit and Chromium against a made-up library, without the native part.

MOVE-21 to MOVE-25 were run on macOS on 2026-12-25 (Apple Silicon, APFS, debug bundle of `feature/undo-move` with its own identifier, a throwaway library). All pass; Cmd+Z reaches the page although the Edit menu has its own Undo. Not tried in the app: switching the library (MOVE-25). In MOVE-22 the search box was checked for not undoing the rename, not for the text it undid. For Windows see below.

MOVE-26 to MOVE-28 were run on macOS on 2026-12-25 (Apple Silicon, APFS, debug bundle of `feature/move-subtitles` with its own identifier, a throwaway library). All pass. In MOVE-26 the player offered its subtitle menu after the rename; no subtitle was turned on. For Windows see below.

MOVE-29 to MOVE-32 were run on macOS on 2026-12-25 (Apple Silicon, APFS, debug bundle of `feature/undo-tags` with its own identifier, a throwaway library). All pass. In MOVE-31 the first Undo changed nothing and asked to try again, and the second one worked. For Windows see below.

MOVE-33 to MOVE-36 were run on macOS on 2026-12-26 (Apple Silicon, APFS and an exFAT disk image, debug bundle of `feature/batch-rename` with its own identifier, throwaway libraries). All pass. Add text was not confirmed in the app, only in the automated tests. For Windows see below.

MOVE-37 and MOVE-38 were run on macOS on 2026-12-26 (Apple Silicon, APFS, debug bundle of `feature/move-new-folder` with its own identifier, a throwaway library). Both pass. For Windows see below.

MOVE-39 to MOVE-44 were run on macOS on 2026-12-26 (Apple Silicon, APFS and an exFAT disk image, debug bundle of `feature/undo-delete` with its own identifier, throwaway libraries, the real Trash). All pass. MOVE-42 was run on the exFAT image only. In MOVE-40 both folders were deleted together. Not tried: iCloud Drive and OneDrive. For Windows see below.

MOVE-45 to MOVE-49 were run on macOS on 2026-12-26 (Apple Silicon, APFS, debug bundle of `feature/undo-rename` with its own identifier, throwaway libraries). All pass. In MOVE-47 the edited saved search was not tried by hand; it has an automated test. In MOVE-49 the undo was on disk after 0.3 s. For Windows see below.

MOVE-50 to MOVE-53 were run on macOS on 2026-12-26 (Apple Silicon, APFS, debug bundle of `feature/undo-notes` with its own identifier, throwaway libraries). All pass. In MOVE-51 the first Undo changed nothing and asked to try again, and the second one worked. For Windows see below.

MOVE-54 to MOVE-58 were run on macOS on 2026-12-26 (Apple Silicon, APFS, debug bundle of `feature/undo-import` with its own identifier, throwaway libraries). All pass. The backup files were written by the test in the export format, not by the app's Export. In MOVE-58 the undo was on disk after 0.4 s. For Windows see below.

MOVE-59 to MOVE-63 were run on macOS on 2026-12-26 (Apple Silicon, APFS, debug bundle of `feature/backup-settings` with its own identifier, throwaway libraries, backup files made by the app's own Export). All pass. In MOVE-59 and MOVE-62 the saved searches and pins were cleared in the settings file between export and import instead of removing the library in the app. In MOVE-60 the tag, the saved search and the pin were changed in the files as a rename would. In MOVE-62 the saved search was renamed. The older version in MOVE-63 was a debug bundle of `feature/undo-import`. For Windows see below.

MOVE-64 to MOVE-68 were run on macOS on 2026-12-26 (Apple Silicon, APFS, debug bundle of `feature/restore-selected` with its own identifier, throwaway libraries). All pass. In MOVE-64 the backup came from the app's own Export; in the others it was written by a script in the same format. The changes between backup and restore were made in the sidecar files. In MOVE-68 the restore was on disk after 0.3 s and the undo after 0.5 s. After MOVE-64, 65, 67 and 68 one loop was rewritten without a change in behavior; MOVE-66 ran on the final build. For Windows see below.

MOVE-15 to MOVE-62 and MOVE-64 to MOVE-68 were run on Windows 11 on 2026-12-26 (NTFS, and a small virtual exFAT drive for MOVE-36 and MOVE-43; a release build of `feature/restore-selected` with its own identifier, built on that PC; throwaway libraries). The app was driven through the web view's debugging port, the native file windows were answered on the desktop, and files were checked from outside the app. Everything that was run passes. In MOVE-49 the rename took 1.8 s and the undo 3.0 s; in MOVE-68 the restore took 2.3 s and the undo 0.6 s. Read-only folders were made with a deny rule. **Copy full path** and the library's folder in the sidebar no longer show the `\\?\` prefix.

Not tried on Windows: MOVE-63; dragging cards, a drag at the edge of a long list, a drag that leaves the window, and an item with a metadata problem (MOVE-17 to MOVE-20); switching the library (MOVE-25); renaming a video in a selection (MOVE-34); editing the saved search (MOVE-47). In MOVE-43 the content of the exFAT drive's Recycle Bin was not looked at. In MOVE-55 a folder tag that was in its parent's file came back in the folder's own file, as `metadata-format.md` says for new folder tags.

MOVE-69 to MOVE-71 were run on macOS on 2026-12-28 (Apple Silicon, APFS, debug bundle of `feature/delete-subtitles` with its own identifier, a throwaway library, the real Trash). All pass. After Undo every file had the same content and time as before and the tag file held the same entries. In MOVE-69 the player offered its subtitle menu; no subtitle was turned on. Not run on Windows.

Found in MOVE-47 on Windows: if a file was deleted outside the app and the list didn't show that yet, Undo refused with "Could not inspect path component: … (os error 2)", and trying again gave the same message until the list was refreshed, which can take up to 30 seconds. Nothing was changed. Fixed afterwards: tag and notes edits, and their Undo, now read the list again and say that the items changed outside the app. A native test showed the same message on macOS before the fix and passes with it. In the running app on macOS, Undo for a tag edit and Delete now say that the item changed outside the app and update the list. Not run again on Windows.

| ID | Result (macOS, 2026-12-24) |
|---|---|
| MOVE-01 to MOVE-08, MOVE-10, MOVE-11 | Pass on APFS. In MOVE-02 the empty name was not tried by hand; it has an automated test |
| MOVE-09 | Pass with a playing MP4 and `film.srt` |
| MOVE-12 | Pass on an exFAT disk image, names with accents included since #43. The `._` companion files macOS makes there follow the item |
| MOVE-13 | Pass in OneDrive and iCloud Drive. In iCloud Drive the online-only file stayed online-only. OneDrive downloads a file about a second after any rename; a plain system rename without the app does the same |
| MOVE-14 | Windows only, see below |

| ID | Result (Windows 11 (build 26300), NTFS, 2026-12-25, a release build with its own identifier made from `feature/rename-move` plus the backup export fix, driven through the web view's debugging port with files checked from outside the app) |
|---|---|
| MOVE-01 to MOVE-11 | Pass. MOVE-08 used a denied permission on the folder. In MOVE-02 the empty name was not tried by hand |
| MOVE-12, MOVE-13 | Not run on Windows |
| MOVE-14 | Pass for renaming and moving the file and for renaming its folder, with the file open without sharing and with reading shared. The app gave a reason, nothing changed, and the rename worked once the file was closed |

Asset hashes, sizes and modification times were the same before and after on every drive.

Found on Windows, older than this change: the app showed a library's folder with the `\\?\` prefix, and **Copy full path** used the same form. Fixed afterwards on its own branch, with automated tests; checked in the app on Windows on 2026-12-26.

Found and fixed: with no folder to offer, nothing in the Move dialog had the focus, so Escape and Tab did not work.

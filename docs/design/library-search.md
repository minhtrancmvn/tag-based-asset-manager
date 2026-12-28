# Searching the whole library

Status: approved by the owner and built on 2026-12-28 on `feature/library-search`. The app test on one Mac passed for what was run; selecting several results was only checked by the automated tests, and the app was not run on Windows. See SEARCH-01 to SEARCH-03 in the [manual test plan](../manual-test-plan.md).

## Problem

The search box, the tags in the sidebar, Untagged and Needs attention look only at the items directly inside the open folder. To find a model, one has to know which folder it is in. Tags are the point of this app, and they help little when the folder must be found first.

## What the user sees

- Typing in the search box, choosing a tag, or choosing Untagged, Needs attention or a kind now also finds items in all folders below the open one. In the library folder this is the whole library.
- Without a search or filter the list shows the contents of the folder, as today.
- The tags in the sidebar are those of the open folder and everything below it, and their counts match what a click finds.
- A switch beside the search box chooses **Subfolders too** or **This folder only**. It starts with Subfolders too and is remembered.
- Each result says where it is: on a card in a line below the name, and in the List in the Path column. When that column is hidden, the folder stands in grey after the name.
- The line above the list says "38 items found in this folder and below".
- The right-click menu of a result has a new entry, **Show in its folder**. It opens that folder without filters and selects the item.
- A saved search looks in the open folder and below, so in the library folder it covers the whole library.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Always the whole library, or from the open folder down | From the open folder down | One rule for both: the library folder gives the whole library, and a folder narrows the search |
| A switch | Yes, with subfolders included at the start | Finding things is why one searches. Who works folder by folder can keep today's way |
| Everything below as one list without a filter | No | The folders are the owner's order, and a list of everything hides it |
| Rename several results from different folders | Not at once; the entry says why | Numbers and name checks work within one folder. Renaming one item, or several of one folder, works |
| Move, Delete, tags, Restore on results from different folders | Yes | They already work across folders |
| Usage event | None | Search is already counted, and the switch says nothing more that is needed |

## Approaches

1. **Search the rows the page already has.** The page holds every item of the library since the scan, so only the list of candidates changes. No new question to the disk, and results come while typing. **Selected.**
2. **Search in native code.** It would need a second copy of the search rules, and the rows are in the page anyway.
3. **A separate search window.** All actions, the details panel and the preview would have to be built a second time.

## Rules

- **Order.** As today: folders first, then files, in the chosen order. Sorting by Path groups results by folder.
- **Opening a found folder.** It opens without filters, as today. Going back to the folder where the search started, by its name in the path or with Up, brings the search back. A folder in between that was not opened itself has no filters.
- **A folder and something inside it.** Both can be found and selected. Tags can be changed on both. Move and Delete refuse such a selection already, and the page now says so before a dialog opens.
- **After a change.** An item whose tags no longer match leaves the results, as today. A moved item stays as long as it is below the open folder and still matches.
- **Gathering items in one folder.** When some of the chosen items are in the target folder already, the others move and the dialog says how many stay. Before, such a folder was not offered.
- **Undo for a move.** Not offered when the items came from several folders. This is today's rule, but search makes the case more common, so the Move dialog says it before the move.
- **Missing entries.** Needs attention finds the entries of missing items in all folders below. A missing folder itself stays out of the list, as before.
- **Scan issues.** With Needs attention, the panel lists the issues from below the open folder, too.
- **New folder.** It is made in the open folder, as today.

## Speed

Measured with made-up rows in the JavaScript engine that the Mac app uses, outside the app.

| Items | Matching | Sorting before | Sorting with one reused comparer |
|---|---|---|---|
| 10,000 | 2 ms | 412 ms | 19 ms |
| 50,000 | 9 ms | not measured | 337 ms |
| 100,000 | 50 ms | not measured | 903 ms |

Sorting used to build its comparer for every single comparison. One reused comparer gives the same order. The rows are also sorted before they are filtered, so a big library is sorted once when a search starts and not at every key press. Letting the list follow a moment behind the typing was planned, too, but isn't needed with this. The tag counts are worked out once per folder and scan.

In the real app with 50,000 files in 1,050 folders, the first letter of a search took 1.0 to 1.5 seconds until the new count could be read, and each further one 0.35 to 1.1 seconds. These times include the measuring itself: a key that changes nothing in the search took 0.4 to 0.8 seconds.

## Changes

- `src/folderBrowse.ts`: the items below a folder.
- `src/catalog.ts`: the reused comparer.
- `src/App.tsx`: the candidates for list, counts and tags; the switch; the texts; Show in its folder; the filters remembered per folder; the reasons on Rename, Move and Delete.
- `src/components/AssetCard.tsx`, `CardGrid.tsx`, `MoveAssetsDialog.tsx`, `src/App.css`: the line with the folder and the hint about Undo.
- `src/layoutPrefs.ts`, `src-tauri/src/layout_prefs.rs`, `fixtures/layout-prefs.json`: the switch is remembered in `layout.json`; files without it mean Subfolders too.
- README, backlog, manual test plan, progress log, `CLAUDE.md`.
- No new command and no change to libraries, tag files, the content security policy or the capabilities.

## Tests

- Names, tags, excluded tags, Any, Untagged, Needs attention and kinds find items below the open folder and nothing beside it; with This folder only everything is as today; no filter shows the folder.
- Sidebar counts equal what a click finds. The same order from the old and the new comparer.
- Opening a found folder deep down and going back, also over a folder in between with older filters.
- Show in its folder; a folder selected with an item inside it; Rename, Move, Delete and tags on results from two folders; dragging a result onto a found folder.
- An old `layout.json` without the switch.
- In the real app on macOS and Windows: a library of 50,000 items while typing, in List and Cards, and the actions above on throwaway libraries.

## Risks

- The numbers beside the tags grow, because they count everything below the open folder. Somebody used to the old numbers may wonder. The switch brings the old ones back.
- Deleting or moving a selection can now reach several folders at once. The Delete dialog shows the path of each item, the Move dialog says when they come from several folders, and Undo for Delete works across folders.

## Left out

- Searching in notes, in paths or in the contents of files.
- Searching several libraries at once.
- Filters for size, date or type of file, and for the dimensions of 3D models.
- Keeping the switch in each saved search.
- Renaming results from several folders in one step.

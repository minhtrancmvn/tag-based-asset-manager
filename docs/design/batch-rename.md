# Rename several items at once

Status: approved by the owner on 2026-12-26, built on `feature/batch-rename`. It extends [rename-move.md](rename-move.md), which left this out because it needs name patterns and a preview list.

## Problem

Rename works on one item at a time. Downloaded models often come with names such as `dragon_final_v2_FIXED(1).stl`, and a folder of 30 of them means 30 dialogs. Doing it in Finder or File Explorer works, but the app then has to work out what happened to the tags, and Undo in the app doesn't cover it.

## Requirements

1. The user can rename all selected items in one step, by a rule.
2. The user sees the old and the new name of every item before confirming.
3. The rules of the single rename stay: nothing is replaced, extensions don't change, tags and notes go along, and if one item can't be renamed, nothing changes.
4. Undo gives every item its old name back in one step.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Which rules | Three: replace text, add text, number. One rule at a time | They cover the usual cases without a pattern language to learn. For two changes the user renames twice |
| Upper and lower case when replacing | Ignored, as in the app's search. Every place where the text occurs is replaced | One less setting, and the preview shows the result |
| Order of the numbers | As the list shows the items now, not the order they were clicked in | The user can sort by name or date first, and sees the order |
| Leading zeros | Added by themselves, as many as the last number needs: `01` to `12` | Without them, other programs sort 10 before 2 |
| Same name, different extension | These files get the same number: `dragon.stl` and `dragon.3mf` become `Model 1.stl` and `Model 1.3mf` | They belong together, and in a model library this is common |
| Some items can't be renamed | The Rename button stays off, and the preview names each problem. The user changes the rule or the selection | The same rule as for any selection. Skipping some silently would leave half a series with old names |
| Some names don't change | Those items are left as they are, and the button counts only the others | Usual with "replace text"; not an error |
| A new name that another selected item has now | Refused, also when that item gets a new name itself | See below |
| Rule remembered | No | The last text would rarely fit the next files |

### Why a name must be free before the rename

Giving `part 2` the name `part 3` while `part 3` becomes `part 4` could be done in the right order, and a swap with a temporary name. But the tags are saved under the file's name, after all files are renamed. If the app or the computer stops in between, the entry of `part 3` sits on the file that was `part 2`, and nothing shows that the tags are wrong. Today a stop at that point leaves Missing rows, which the cleanup can repair and the user can see.

So the preview marks such an item with "part 3.stl is still the name of another item". The user can rename in two steps, with another text first.

## Approaches

1. **The page works out the names; one native command renames the list.** The page needs the names for the preview anyway. Native gets row IDs and names, checks each name by its own rules, and runs all of them in the one pass that a video with its subtitles already uses. **Selected.**
2. **The page calls the existing rename for each item.** No native change, but each item is its own step with its own check, sidecar write and refresh. A failure in the middle leaves half the names changed, and Undo would cover only the last item.
3. **Native gets the rule and works out the names.** The rule would then exist twice, in the page for the preview and in native, and a difference between them would give names the user never saw.

## What the user sees

- With several items selected, **Rename…** is in the bar above the list and works in the row menu, where it is off today. F2 on one of them does the same. With one item everything stays as it is.
- The dialog is called "Rename 12 items". At the top is the choice of rule, with its fields below:
  - **Replace text:** "Find" and "Replace with". An empty second field removes the text.
  - **Add text:** the text, and "Before the name" or "After the name".
  - **Number:** "Name and number" with a new text, or "Number and old name". Both have "Start at", which is 1 at first. A space separates text and number, unless the text already ends with a space, `-` or `_`.
- Below is a list with the old and the new name of every item, updated while typing. Items with a problem come first, with the reason. Items that keep their name are grey.
- The button says for example "Rename 8 items". It is off while there is a problem or nothing changes. Enter confirms.
- If videos are selected, the checkbox "Also rename their subtitles" is there as in the single rename, and the subtitles are in the list. A subtitle file that two selected videos share stays when they get different names. Subtitles that are selected themselves follow their video as well, so that `film.mp4` and `film.en.srt` don't get two different numbers; with the checkbox off they are items like any other.
- Afterwards the items stay selected under their new names, and the line below the list says "Renamed 8 items" with **Undo**. After that it says "Renamed 8 items back".
- If the run stops halfway, the dialog stays open and lists the items that kept their old names, as for a move.

It is off in the same cases as the single rename: while something else runs, with a Missing row, a metadata problem or an unsaved typed tag or note in the selection.

## Rules

- **What a rule changes:** a file's name without its extension, and a folder's whole name. Files and folders can be renamed together.
- **Replace** compares without case and without the two ways Unicode can store an accented letter. The text is taken as it is, without wildcards. A changed name is written in the composed form; a name without a match is not touched.
- **Number:** each item takes the next number in the order of the list. Files that differ only in their extension share one. Folders always have their own.
- **Name rules** are those of the single rename. The preview checks every name against them, against the other items of the folder, against Missing rows and against the other new names, without case and Unicode form. Changing only the case of an item's own name is allowed.
- **Native checks everything again** before the first rename, and nothing changes if one check fails. The page's list may be out of date.
- **Order:** the items are renamed one by one in the order of the list, a video before its subtitles. The first failure stops the run. Then the sidecar is written once. Items already renamed keep their new names and their tags.
- **If the sidecar can't be written,** all items get their old names back, as for the single rename.
- **If the app stops in the middle,** the renamed items show without tags and their old entries as Missing. Automatic cleanup follows them by file ID or, for files, by size and time. The more items one step has, the more of them this can concern. On a drive without file IDs, two files with the same size and time can't be told apart, and their entries stay Missing with the tags in them.
- **Undo** is remembered in the page, as now, but with the old name of each item. It works for all items or none. After a partial undo it covers the rest. Subtitles have their old names remembered like any item, so they can go back after their video did; before, a single rename lost the offer then. If one old name breaks the name rules, the line names the rename but offers no Undo.
- No usage event.

## Changes

- `src-tauri/src/asset_move.rs`: `rename_assets(library_id, renames)`, where each rename has a row ID, the new name without the extension and the row IDs of its subtitles. It replaces `rename_asset`, so there is one way to rename. The result has the same shape. The check of taken names compares every item with every name in the folder; for long lists it has to look them up instead.
- `src/batchRename.ts`: the three rules, the numbers and the problems of each item. Pure, with its own tests. `src/assetName.ts` keeps the name rules.
- `src/components/BatchRenameDialog.tsx`: the dialog. The outcome list is shared with the other two.
- `src/moveUndo.ts`: a rename remembers the old name of each item instead of one.
- `src/useLibrary.ts`, `src/native.ts`, `src/App.tsx`: the new call, the button, the menu entry and F2.
- Docs: README, `rename-move.md`, `metadata-format.md`, backlog, manual test plan, CLAUDE.md.
- No change to the sidecar format, the CSP or the capabilities.

## Tests

- Rust: many items with one sidecar write; one bad name stops everything; two equal new names; a new name that another selected item has now; a failure in the middle; a failed sidecar write puts all back; videos with their own and with shared subtitles; files and folders together; notes and unknown fields kept.
- Frontend: each rule with accents in both Unicode forms, case, folders and names without an extension; numbers with zeros and shared numbers; every problem in the preview; order as in the list; Undo, also partial.
- Time: 2,000 files in one folder, for the preview while typing and for the rename itself.
- In the real app on macOS: each rule, Undo with Cmd+Z, a file that appears under a new name before confirming, and exFAT.

## Risks

- One wrong rule changes many names. The preview, the all-or-nothing check and Undo limit this. Undo ends with the next action and when the app closes.
- Projects in other programs that point to the files lose them, as with any rename. With many items this is easier to overlook.
- A long list takes a while on a network drive or a synced folder, and it can't be stopped once it runs. The same is true for moving many items today.

## Left out

- Wildcards, regular expressions and placeholders such as the date or a tag.
- Changing extensions, and a rule for upper and lower case.
- Editing single names in the preview.
- Shifting numbers and swapping names in one step.
- Renaming items from several folders at once. The list shows one folder at a time.

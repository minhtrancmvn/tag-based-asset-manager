# Finding copies of one file

Status: approved by the owner and built on 2026-12-29 on `feature/find-copies`. The app test on one Mac passed; the app was not run on Windows. See DUPLICATES-05 in the [manual test plan](../manual-test-plan.md).

## Problem

**Find duplicates** ([design](find-duplicates.md)) compares the whole library or a folder and lists every group. Often the question is smaller: "Do I have this file somewhere else?", for example before deleting or changing it. Today one has to run the whole search and look for the file in the result.

## What the user sees

- The right-click menu of a file has a new entry, **Find copies…**, in the List and in Cards.
- It opens a dialog named **Copies of dragon.stl** and starts at once. It always looks in the whole library.
- Mostly the answer is there immediately, because only files of exactly the same size are read. With large files the dialog shows the progress and **Stop**, as Find duplicates does.
- The result lists the chosen file first, marked "Chosen file", and then its copies with folder, date, tags and whether they have notes.
- Without a copy it says: "No copies of dragon.stl in this library."
- **Show in its folder**, the checkboxes, **Delete N items…**, adding tags to the copy that stays, and **Undo** work as in Find duplicates. Nothing is checked at the start, and one copy always stays.
- **Choose all others** checks every copy and leaves the chosen file. Its checkbox can be used too, when another copy should stay instead.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Where to look | Always the whole library | The question is whether the file exists anywhere else. One file is quick to compare |
| A step with **Start** first | Only for a library on a network or cloud drive | There, reading can take long or download files, and the dialog says so before it begins. Elsewhere it would be one click for nothing |
| Which copy stays after **Choose all others** | The chosen file | In Find duplicates the app has to pick one. Here the user has pointed at it |
| Several files at once | No, the entry is there for one file | For more, Find duplicates in a folder does the same |
| Folders | No | Copies of whole folders are left out in Find duplicates, too |
| A number of copies on every file, without asking | No | It would read many files in the background |
| Usage event | None | As for Find duplicates |

## Approaches

1. **The existing search, limited to one file.** The command gets the row of a file as an optional extra, and the dialog is the existing one with another heading and one group. **Selected.**
2. **Run the whole search and show one group.** No native change, but it reads all files that share any size, which can be many gigabytes for a question about one file.
3. **A command and dialog of their own.** The checks before reading and before deleting would exist twice.

## How it works

1. Of the last scan's rows, only files with exactly the size of the chosen one are kept. If there are none, nothing is read.
2. The first 64 KiB of the chosen file and of each other file are compared as today. If the chosen file can't be read, the search ends there.
3. Files that begin the same are compared in full, each with the chosen file only. Two of the others are never compared with each other, unlike in Find duplicates.
4. The checks around reading stay the same: size and time as in the scan, before and after; no links; and a file only in the cloud is never opened.

## Rules

- **The chosen file can't be compared.** The dialog says why instead of "No copies": it is only in the cloud, it changed since the last scan, or it can't be read.
- **Other files that were not compared** are counted below the result, as today, but only those with the same size. "No copies" then reads "No copies of dragon.stl found among the files that could be compared."
- **Two names of one file on disk** (hard links) count as one file, and the chosen name is the one that is shown.
- **When the entry is missing or off.** Folders and missing entries don't have it. It is off for files whose tag file can't be read, for empty files, and while another operation runs. With several items selected it isn't shown.
- **Many copies.** The copies are shown in pages, as the groups are in Find duplicates.
- **After a Delete** both dialogs close and the list is read again. If the chosen file itself was deleted, nothing is selected.
- **While the dialog is open,** background refresh, cleanup and updates wait. Closing it stops the search.

## Changes

- `src-tauri/src/duplicates.rs`: `find_duplicates` takes an optional `asset_id`. Then the candidates are limited to its size and compared with that file only, and the result says when the file itself was left out, and why.
- `src/native.ts`, `src/types.ts`, `src/useLibrary.ts`: the extra value.
- `src/components/DuplicatesDialog.tsx`: an optional chosen file, with its heading, the immediate start, **Choose all others** and the texts.
- `src/duplicates.ts`: the texts and the choice of all others.
- `src/App.tsx`: the menu entry and opening the dialog.
- `fixtures/duplicates-result.json`: the new optional field, pinned on both sides.
- README, manual test plan, progress log, backlog, `CLAUDE.md`, and the "Left out" list of the Find duplicates design.
- No new command and no new package. No change to tag files, settings, the content security policy or the capabilities.

## Tests

- Rust: copies under other names and in other folders; two other files that equal each other but not the chosen one are not listed; the chosen file is changed, gone, unreadable or only in the cloud; another file changes in the middle; no other file of that size reads nothing; hard links; an ID that isn't a file; Stop. The whole search without the new value works as before.
- Frontend: the entry for files, folders, missing, blocked and empty items and for several selected ones; the immediate start; the start step on a network drive; no copies; the chosen file first and staying after **Choose all others**; Delete gets the checked files and the staying one; tags and Undo; closing stops the search.
- In the real app on macOS and Windows, on a throwaway library: a file with two copies, one without, a pair of 2 GB with Stop, Delete and Undo.

## Risks

- A copy that another project needs gets deleted. As in Find duplicates, nothing is checked ahead, each folder is shown, and Undo brings the files back.
- "No copies" can be taken for "nowhere else at all". The text says "in this library", and copies in other formats or scales are not found.

## Left out

- Copies in other libraries.
- Similar models: the same shape in another format or saved again.
- Several files at once.

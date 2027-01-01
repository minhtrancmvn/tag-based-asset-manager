# Finding duplicate files

Status: approved by the owner and built on 2026-12-28 on `feature/find-duplicates`. The app test on one Mac passed; the app was not run on Windows, and hard drives, network drives and cloud folders were not tried. See DUPLICATES-01 to DUPLICATES-03 in the [manual test plan](../manual-test-plan.md).

## Problem

The same model gets downloaded twice, or is copied into several projects, often under another name. The copies take up space, and their tags drift apart. Search finds names, not contents, so today one has to notice and compare such files by hand.

## What the user sees

- A new entry **Find duplicates** at the bottom of the sidebar, beside Validate metadata. It opens a dialog.
- The dialog first asks where to look: **Whole library**, or **This folder and below** when a folder is open. **Start** begins the search.
- While it runs, the dialog shows how much has been read and how much there is to read. **Stop** ends it.
- The result is a list of groups, the ones that waste most space first. Above it stands, for example: "12 groups, 31 files. Up to 1.4 GB could be freed."
- Each group shows the size and every copy with its name, folder, date, tags, and whether it has notes.
- Each copy has a checkbox for deleting it. **Nothing is checked at the start**, because a copy inside a project may be there on purpose.
- **Choose all but one** in a group, or for all groups, checks the copies and leaves one: a copy with tags or notes before one without, then the oldest, then the one with the shortest path. Every choice can be changed.
- One copy of each group always stays. The last unchecked one can't be checked, and the dialog says why.
- When a checked copy has tags or notes that the staying copies lack, the group says so: "Tags only on copies you delete: status:printed".
- **Show in its folder** closes the dialog and shows that copy in the list.
- **Delete N items…** opens the Delete dialog known from the list, with its list and its two steps. The files go to the Trash or Recycle Bin, and **Undo** below the list brings them back.
- At the end, the dialog says what was not compared, for example "3 files are only in the cloud and were not compared, because reading them would download them."

## Decisions

| Question | Decision | Why |
|---|---|---|
| What counts as a duplicate | Files with exactly the same contents. Name, date and tags don't matter | Certain and easy to explain. "Similar" would be a guess, and files get deleted because of it |
| Choose copies ahead | No | A project folder may need its own copy. The button does it in one click for those who want it |
| Files only in the cloud | Never read, only counted | Reading would download them, perhaps many gigabytes |
| Search by itself in the background | No, only on request | It reads files, which costs time, battery and, on a network drive, bandwidth |
| Take over tags from deleted copies | Not at first; the dialog names them. Built afterwards, see the [design](keep-duplicate-tags.md) | It would combine a tag edit and a Delete, and Undo takes back only one action |
| Remember the result | No | It is out of date as soon as a file changes |
| Usage event | None | The Delete itself is counted as today |

## Approaches

1. **Compare the bytes in native code.** Only files with the same size are read. First the beginning of each, then the whole of those that still match, two at a time, stopping at the first difference. **Selected.**
2. **Compute a checksum of each file.** Also reads whole files, but can't stop at the first difference. The SHA-256 the app has now works at 0.35 GB per second on the test Mac, or 2.2 GB with a faster variant that needs another package. Comparing bytes in memory runs at 36 GB per second, so only the drive sets the pace.
3. **Same name and size only.** Fast, reads nothing, and wrong in both directions: renamed copies are missed, and two versions of a file can have the same size.

## How it works

1. The rows of the last scan are grouped by size. Folders, missing entries, blocked rows and empty files are left out. A size that occurs once needs no reading, which is true for most files.
2. Two names for the same file on disk (hard links) are not copies. They count as one, because deleting one frees nothing.
3. Of the files that share a size, the first 64 KiB are read and remembered as a SHA-256 checksum, so the beginnings of many files take little memory. Files that differ there are done.
4. Files that still match are compared in full, in steps of 1 MiB, each with one member of every group found so far for that size. Small files that were read completely in step 3 are finished already: for those, the same checksum of the whole contents counts as the same contents.
5. Right before a file is read, it is checked like for a preview: still a regular file inside the library, not a link, with the size and time of the scan. After reading, size and time are checked again. A file that fails is left out and counted as changed.
6. A file only in the cloud is recognized by a flag of the system before it is opened (`SF_DATALESS` on macOS; `RECALL_ON_DATA_ACCESS`, `RECALL_ON_OPEN` or `OFFLINE` on Windows).

One file pair is read at a time. That is slower than possible on an SSD but keeps hard drives and network drives from jumping between many files, and leaves the computer usable.

## Rules

- **Reads only.** The search never writes to the library, and opens files only for reading.
- **Before deleting.** Native checks both the files to delete and one staying copy of each group: it must still be there with the size and time it had when it was compared. If not, nothing is deleted and the dialog asks to search again. So the app never deletes the last copy because the other one disappeared meanwhile.
- **Contents changed without a new time.** A program can change a file and set its old time again. The check can't notice that. The files go to the Trash, not away for good.
- **Subtitles.** The Delete dialog offers to delete a video's subtitle files with it. From here that choice starts off, because only the video is known to exist twice.
- **While the dialog is open,** background refresh, cleanup and updates wait, as with every dialog. Stop or closing the dialog ends the reading within one step of 1 MiB; on a drive that doesn't answer it can take longer.
- **After a Delete** the list is read again, and the dialog closes. To delete more, search again.
- **Stopped halfway.** A stopped search shows no result, so nobody takes a part for the whole.
- **"Up to" in the freed space.** On macOS a copy made by Finder can share its storage with the original, and then deleting it frees almost nothing. The space is also only free once the Trash is emptied. The dialog says the second.
- **Limits.** At most 5,000 groups are returned, the ones that waste most space first, and the dialog says when there were more.

## Changes

- `src-tauri/src/duplicates.rs` (new): grouping, reading and comparing, with progress and Stop. Reading is a parameter, so the tests can change a file in the middle.
- `src-tauri/src/backend.rs`: the command `find_duplicates(library_id, folder_id, search_id, progress)`. It takes row IDs, never a path, holds no lock while it reads, and is stopped through `cancel_scan` like a scan.
- `src-tauri/src/asset_operations.rs`: `delete_assets` takes an optional list of staying copies and checks them before the first file moves. The test for files only in the cloud also covers Windows.
- `src/duplicates.ts` (new, pure): choosing all but one, the sums, the tags that would be lost.
- `src/components/DuplicatesDialog.tsx` (new), `DeleteAssetsDialog.tsx` (subtitles off at the start), `src/useLibrary.ts`, `src/native.ts`, `src/types.ts`, `src/App.tsx`, `src/App.css`.
- `fixtures/duplicates-result.json` pins the result on both sides.
- README, backlog, manual test plan, progress log, `CLAUDE.md`.
- No new package, and no change to the tag files, the content security policy or the capabilities.

## Tests

- Rust: same contents with other names; same size with a difference in the first byte, after 64 KiB and in the last byte; three copies and two pairs of the same size; empty files; hard links; links; a file that changes, disappears or grows while it is read; a file only in the cloud is never opened; the folder limit; Stop; the limit of groups.
- Rust, deleting: a staying copy that is gone or changed stops everything before the first file moves; without staying copies Delete works as before.
- Frontend: nothing checked at first; choosing all but one by its three rules; the last copy can't be checked; the text about tags; the sums; Stop; an empty result; the Delete dialog gets exactly the checked files; Undo.
- In the real app on macOS and Windows, on throwaway libraries: copies in several folders, a 2 GB pair with Stop in the middle, Delete and Undo, 50,000 files, and a hard drive or network drive if one is at hand. Files only in the cloud need the owner's permission for a test folder in OneDrive or iCloud Drive.

## Risks

- Deleting a copy that a project needs. Nothing is checked ahead, the folder of each copy is shown, and Undo brings it back.
- Reading takes long when many large files share a size. The dialog shows the amount before most of the reading is done, and Stop is always there.
- A cloud or network drive that doesn't mark its online files, such as CloudMounter, would download them for the comparison. The app can't tell; the dialog warns on drives that it already knows as network volumes.

## Left out

- Similar models: the same shape saved again, in another format or at another scale.
- Copies in different libraries.
- Folders that are copies as a whole. Built afterwards, see the [design](copied-folders.md).
- "Find copies of this file" in the right-click menu. Built afterwards, see the [design](find-copies.md).
- Pictures of the files in the dialog. Built afterwards, see the [design](duplicate-pictures.md).
- Replacing a copy by a link.

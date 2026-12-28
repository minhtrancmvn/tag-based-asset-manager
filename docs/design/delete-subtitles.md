# Deleting a video's subtitles with it

Status: approved by the owner and built on 2026-12-28 on `feature/delete-subtitles`. Tried in the app on one Mac, not on Windows, see MOVE-69 to MOVE-71 in the [manual test plan](../manual-test-plan.md). It takes up the item "Taking subtitles along on Delete" that [move-subtitles.md](move-subtitles.md) left out.

## Problem

Renaming or moving a video takes its subtitle files along. Delete doesn't: `film.mp4` goes to the Trash or Recycle Bin, and `film.srt` and `film.en.srt` stay in the folder without a video. The Delete dialog doesn't mention them. The user has to notice them and delete each one.

## What the user sees

- The Delete dialog of a video with subtitle files has the checkbox known from Rename and Move: "Also delete its subtitles", or "their subtitles" for several videos. It is on each time the dialog opens.
- With the checkbox on, the subtitle files are in the dialog's list like every other item, each with its tags, and the counts and the button include them: "Delete 3 items". With it off, they leave the list and the counts.
- With the checkbox off, a line names these files, three at most and then "and 4 more", and says that they stay in the folder.
- Subtitle files that can't go along are named with the reason, as in the other two dialogs: "film.srt stays, because another video uses it".
- The confirmation keeps its two steps. Changing the checkbox after "Review delete" goes back to the first step, so what is confirmed is always what was reviewed.
- Afterwards the line below the list says "Moved film.mp4 to Trash / Recycle Bin with 2 subtitle files". With several selected items it says "Moved 5 items to Trash / Recycle Bin", as now, and the number includes the subtitles.
- **Undo** brings the video and its subtitles back in one step, with their tags and notes, and says "Brought back film.mp4 with 2 subtitle files".
- Nothing changes for a video without subtitle files, for other files, or for a folder, which takes everything inside it along anyway. Deleting only a subtitle file doesn't touch its video.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| On or off at first | On | Subtitles are of little use without their video. The files are listed before anything happens, they go to the Trash and not away for good, and Undo brings them back |
| Which files | The same as for Rename and Move: what the player would offer for this video | One rule for the whole app |
| Shared subtitles | Stay when another video in the folder that isn't being deleted uses them too | Deleting `film.mkv` must not take the subtitles away from `film.mp4` |
| Choice remembered | No | As in the other two dialogs |
| Where the files are named | In the dialog's list, not a second time under the checkbox | The list shows every item that will be deleted, not only the first three |

## Approaches

1. **The page adds the subtitle files to the items it sends.** The existing Delete already takes several items, checks all of them before the first one moves, writes each sidecar once and remembers all of them for one Undo. No native change. **Selected.**
2. **Native finds and deletes the subtitles by itself.** The page could then not list reliably what will be deleted.
3. **Only a hint that subtitles are left over.** Harmless, but the user still has to find and delete each one.

## Rules

- **Left out by themselves:** files marked Missing, files with a metadata problem, files with a typed tag or note that isn't saved yet, and shared files. They don't stop the video.
- **Already selected files** are deleted as selected. The checkbox doesn't list or affect them.
- **Closest name.** A file that also fits another video with a longer name belongs to that one, as in the player.
- **Checks before the start.** Native checks every item, subtitles included, before the first one moves. If one of them changed on disk since the last scan, nothing is deleted and the list is read again, as today.
- **Order.** The selected items go first, then the subtitles. If a video can't be moved, no subtitle is deleted.
- **Stopped halfway.** The message counts all items, for example "1 of 3 items moved to Trash / Recycle Bin", and Undo covers those that were moved. Subtitles that were not reached stay in the folder.
- **Undo not offered.** If the system doesn't tell where one of the items went, Undo isn't offered for the whole Delete, as today. This now also counts for the subtitle files.
- **Usage event.** One Delete stays one `asset_trash` event. No new event, and nothing about subtitles is reported.

## Changes

- `src/components/DeleteAssetsDialog.tsx`: takes the subtitle files, shows the checkbox, and builds the list, the counts and the text about tags and notes from everything that will be deleted.
- `src/components/MoveOutcome.tsx`: `SubtitleChoice` learns the action "delete", with its own line for the checkbox being off and without the names under the checkbox.
- `src/App.tsx`: finds the subtitles with `subtitlesOf` when the dialog opens, and closes the dialog when one of them changes meanwhile, as it does for the selected items. The row's menu, the details panel and the button for a selection all open the dialog this way.
- `src/deleteUndo.ts`: the two texts, also for what is left after an Undo that stopped halfway.
- Docs: README, `move-subtitles.md`, `undo-delete.md`, backlog, manual test plan, progress log, `CLAUDE.md`.
- No change to native code, the sidecar format, the content security policy or the capabilities.

## Tests

- Frontend: checkbox on and off; the list, counts and button follow it; changing it after the review step; shared, blocked and already selected files; several videos; a folder; the order of the items sent; the texts after Delete and Undo, also when either stopped halfway; no change for a video without subtitles.
- Rust: one new test for a video with two tagged subtitle files, deleted and brought back, with one sidecar write each way. The command itself doesn't change.
- In the real app on macOS and Windows, with throwaway files: delete a video with two subtitle files, undo, and play it with subtitles; the same with the checkbox off; a subtitle that two videos share.

## Risks

- One confirmation now deletes more files than the user selected. The dialog lists all of them, the button counts them, and Undo or the Trash brings them back.
- Someone who replaces a video with a better copy may want to keep the subtitles. They have to turn the checkbox off, or use Undo.
- Another video that was added to the folder after the last scan isn't known yet, so a subtitle it shares could go along. Undo brings it back.

## Left out

- Other subtitle formats (`.sub`, `.idx`; `.ass` and `.ssa` were [added later](ass-subtitles.md)), posters, `.nfo` files and other files that share a name.
- Finding subtitle files that are already left over from earlier Deletes.

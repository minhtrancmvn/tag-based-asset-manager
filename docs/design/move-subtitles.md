# Subtitles that go along with their video

Status: approved by the owner on 2026-12-25, built on `feature/move-subtitles`. It replaces the "Subtitles" item under "Left out" in [rename-move.md](rename-move.md).

## Problem

The player finds subtitles by name: `film.srt` or `film.en.srt` in the same folder as `film.mp4`. When the user renames or moves the video, the subtitles stay as they are and the player no longer finds them. Today both dialogs only warn about this. For a move the user can cancel and select the subtitle files as well. For a rename each file has to be renamed by hand with exactly the right name.

## Requirements

1. Renaming or moving a video can take its subtitle files along in the same step.
2. The user sees which files go along before confirming, and can leave them where they are.
3. The rules of rename and move stay: nothing is replaced, tags and notes go along, and if one file can't go, nothing changes.
4. Undo takes the subtitles back together with the video.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| On or off at first | A checkbox in both dialogs, on each time the dialog opens | Subtitles without their video are of no use, so taking them along is what is nearly always wanted. The files are named beside the checkbox |
| Which files | Exactly those the player would offer for this video: `.srt` and `.vtt`, the video's name, then at most two short parts such as `.en.forced` | One rule for showing and moving. The page's rule for today's warning is looser than the player's and is brought in line |
| Shared subtitles | A file that another video in the folder also uses, and that stays there, is left where it is | `film.srt` can belong to `film.mp4` and `film.mkv`. Taking it would break the other one |
| A subtitle's name is taken | Nothing is renamed or moved, and the message names the file. The user can turn the checkbox off | The same rule as for any selection |
| Choice remembered | No | One less setting; the checkbox is visible every time |

## Approaches

1. **Moves use the existing command; `rename_asset` gets a list of subtitle row IDs.** For a move the page adds the subtitle rows to the items. For a rename native works out the new names itself. The native code already checks and runs several items in one pass and writes each sidecar once, so a video and its subtitles are one step. **Selected.**
2. **The page renames one file after another with the existing command.** No native change, but every rename is its own step with its own refresh and sidecar write. A failure in the middle leaves the files with different names, and Undo would have to cover several steps.
3. **Native always takes subtitles along by itself.** The page could then not say reliably what will happen, and Undo and the result list would hold files the user never saw.

## What the user sees

- In the Rename and the Move dialog, in place of the warning: a checkbox "Also rename its subtitles" or "Also move its subtitles" with the file names below it, three at most and then "and 4 more". With several videos: "their subtitles".
- The Move button counts everything that will move, for example "Move 3 items".
- With the checkbox off, a warning says that the video will no longer find these files.
- Files that can't go along are named with the reason: "film.srt stays, because another video uses it" or "film.en.srt stays, because it has a metadata problem".
- In the Rename dialog a subtitle name that is already taken is shown while typing, like a taken name of the video.
- Afterwards the line below the list says "Renamed film.mp4 to trip.mp4 with 2 subtitle files" or "Moved film.mp4 to Trips with 2 subtitle files". With several selected items it says "Moved 5 items to Trips", as now.
- Nothing changes for a video without subtitles, for other files, or for a folder, which takes everything inside it along anyway.

## Rules

- **New names.** The part after the video's name is kept as it is: `film.en.srt` becomes `trip.en.srt`. The first part is the video's new name.
- **Upper and lower case.** The player ignores case, so `Film.srt` belongs to `film.mp4`. After a rename it follows the video's spelling, also when that rename is undone. It then reads `film.srt`.
- **Left out by themselves:** files marked Missing, files with a metadata problem, files with an unsaved typed tag or note, and shared files. They don't stop the video.
- **Already selected files** are moved as selected and not listed again. The checkbox doesn't affect them.
- **Closest name.** A file that also fits another video with a longer name belongs to that one, as in the player. It is not offered for the other.
- **Order.** The video is renamed first. If the run stops after that, the result lists the subtitles that were not renamed, as for any selection.
- **Native checks.** `rename_asset` accepts only row IDs of the last scan. Each one must be a file in the video's folder that the player's rule matches to the video; anything else is refused before a change. Every new name goes through the same name rules, and every file through the same checks as today.
- **A name that moves up.** Renaming `film.mp4` to `film.en.mp4` would turn `film.srt` into `film.en.srt`. If that file exists, the rename is refused, also when it would itself get a new name in the same step.
- **Undo.** It remembers the subtitles as items of the same action and checks them the same way. A rename is undone by renaming the video back with the same files.

## Changes

- `src-tauri/src/asset_move.rs`: `rename_asset` takes `subtitle_ids` and builds one request per file. `subtitles.rs`: a function for the part after the video's name, shared with `label_for`. Since [batch-rename.md](batch-rename.md) the command is `rename_assets`, with the subtitles listed per video.
- `src/assetName.ts`: `subtitlesLeftBehind` becomes a function that returns the files that can go along and those that stay, with the reason. It is pinned to native by a shared list of names in `fixtures/`.
- `RenameAssetDialog.tsx`, `MoveAssetsDialog.tsx`, `MoveOutcome.tsx`: the checkbox, the notes and the count.
- `src/App.tsx`, `src/useLibrary.ts`, `src/native.ts`, `src/moveUndo.ts`: pass the files on, the new texts, and undo for a rename of several files.
- Docs: README, `rename-move.md`, `undo-move.md`, backlog, manual test plan, CLAUDE.md.
- No change to the result's shape, sidecar format, CSP or capabilities. No new usage event.

## Tests

- Rust: names with none, one and two extra parts; other case and accents; a refused ID (another folder, not a subtitle, too many parts); a taken name; a failure after the video; one sidecar write; tags kept.
- Frontend: checkbox on and off in both dialogs, shared and blocked files, the count, the texts, Undo for both.
- In the real app on macOS: rename and move a video with two subtitle files, play it with subtitles afterwards, and undo.

## Risks

- `film.en.srt` fits the names of `film.mp4` and `film.en.mp4`. The player gives it to the closer name, `film.en.mp4`, and so does this, as long as both videos are in the folder and the last scan saw them.
- A rename now changes several files on one confirmation. The dialog names them, nothing is replaced, and Undo takes all of them back.

## Left out

- Other subtitle formats (`.ass`, `.sub`, `.idx`), which the player doesn't read.
- Posters, `.nfo` files and other files that share a name.
- Taking subtitles along on Delete. Added later, see [delete-subtitles.md](delete-subtitles.md).

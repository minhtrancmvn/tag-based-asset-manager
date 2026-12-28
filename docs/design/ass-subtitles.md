# `.ass` and `.ssa` subtitle files beside a video

Status: approved by the owner and built on 2026-12-28 on `feature/ass-subtitles`. The app test passed on one Mac; it was not run on Windows, see PREVIEW-32 in the [manual test plan](../manual-test-plan.md). It takes up part of "Other subtitle formats", which [delete-subtitles.md](delete-subtitles.md) left out.

## Problem

The player finds `film.srt` and `film.vtt` beside `film.mp4`, but not `film.ass` or `film.ssa`. These two are common for anime and for subtitles made by fans. The app already shows the same format when it is stored inside an MKV.

Rename, Move and Delete don't know these files either. `film.ass` stays behind under the old name or in the old folder, without its video.

## What the user sees

- The Subtitles list also offers `film.ass`, `film.en.ass` and the same with `.ssa`. The naming rules are those for `.srt`.
- Bold, italic and underline are kept. Colours, fonts, positions and effects are not, and drawings are left out, as inside an MKV.
- The remembered language works for them.
- If two files would have the same name in the list, such as `film.en.srt` and `film.en.ass`, the format is added: "English (SRT)" and "English (ASS)". This also helps with `.srt` and `.vtt` today, which can look the same.
- Rename, Move and Delete list these files with the video's other subtitles and take them along, with the same checkbox.
- A file that can't be read is named under the player, as today.

## Approaches

1. **Read the text and simple styles natively, with the code for MKV.** Small, looks like the subtitles inside an MKV, and adds nothing to the app's size. **Selected.**
2. **Draw the subtitles as their author designed them, with a library such as libass.** Signs and karaoke would look right. But it needs a large extra part in the page and the fonts of each film, and the player's own full screen would not show it.
3. **Only take the files along on Rename, Move and Delete.** Files would no longer be left behind, but still nothing could be shown.

## Rules

- **Which lines.** Only `Dialogue` lines in the `[Events]` part. `Comment` lines, styles, and stored fonts and pictures are passed over.
- **Order of the fields.** Taken from the file's own `Format` line. Without one, the usual order counts.
- **Doubled lines.** Authors often store a line twice, once for its shadow. Two equal lines with the same times are shown once.
- **Encoding.** UTF-8 or UTF-16, else Windows-1252, as for `.srt`.
- **Which file comes first.** For the same language, `.srt` and `.vtt` stand before `.ass` and `.ssa`. The remembered language then starts with the same file as today.
- **Limits.** 16 MiB for one file, because these can hold fonts; `.srt` and `.vtt` stay at 4 MiB. 20,000 lines as today, counted after empty lines and drawings are left out, and the earliest ones in the film are kept.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Bold or italic set for a whole style | Not shown, only marks inside a line | The same as inside an MKV |
| Lines with a fixed place, such as translated signs | Shown at the bottom with the others | The same as inside an MKV. Leaving them out could lose real text |
| When the files are read | When the video opens, like `.srt` | One rule for all files beside a video |
| Delete takes them along by default | Yes | One rule for all subtitles. The dialog lists every file, and Undo brings them back |
| Other formats (`.sub`, `.idx`, `.smi`) | No | Rare, and `.idx` with `.sub` holds pictures |
| Usage event | None | As for the other subtitles |

## Changes

**Native**

- `subtitles.rs`: knows the two extensions, reads the format, and gets the function for ASS text from `mkv_subtitles.rs`, which goes on using it. Each track also says its format.
- `asset_operations.rs`: the size limit for each format, and the order of the files.
- Rename and Move check each subtitle with the same name rule, so they accept the new files without a change of their own.

**Page**

- `assetName.ts`: the name rule, pinned with the native one to `fixtures/subtitle-names.json`. Rename, Move and Delete follow it.
- `subtitles.ts` and `VideoPlayer.tsx`: the format in names that would be equal.

No new command, no change to the content security policy, the capabilities or the tag files.

## Limits

- Signs and karaoke look plain, and many of them at once can cover the picture.
- A file with more than 20,000 lines loses its end. That can happen with effects that are stored picture by picture.
- Older Japanese or Chinese files that aren't UTF-8 or UTF-16 show wrong letters, as `.srt` files do today.

## Tests

- Native: a file made with FFmpeg and hand-written ones; `.ssa`; an unusual field order; commas in the text; comments; doubled lines; drawings; stored fonts; UTF-16; damaged times and cut-off files; both limits; the order of the files. The subtitles inside an MKV come out as before.
- Page: the name rule with the shared fixture, equal names in the list, the remembered language with both formats, and Rename, Move and Delete with a `.ass` file.
- In the app on macOS: play a video with `.srt` and `.ass` for the same language, and rename, move, delete and undo it with both. The same on Windows as soon as the PC can be reached.

No real `.ass` files made by fans were tried for this design. One or two should be part of the app test.

## Left out

- Colours, fonts, positions and karaoke.
- A text preview of subtitle files.
- Finding subtitle files whose name doesn't start with the video's name.

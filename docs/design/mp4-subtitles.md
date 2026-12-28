# Subtitles stored inside MP4 and MOV files

Status: approved by the owner and built on 2026-12-28 on `feature/mp4-subtitles`. The app test passed on one Mac; it was not run on Windows, see PREVIEW-31 in the [manual test plan](../manual-test-plan.md). It takes up "Subtitles inside MP4 and MOV files", which [mkv-subtitles.md](mkv-subtitles.md) left out.

## Problem

The Subtitles list under the player shows subtitle files beside the video and text subtitles inside an MKV, but not those inside an MP4, M4V or MOV.

- On Windows they should be out of reach completely. Google Chrome, which shares its engine with the web view there, found none in the two test films.
- On macOS the player's own controls offer those of an MP4 in a small menu. A choice made there isn't remembered for the next film. For a MOV made with FFmpeg there is no menu at all.

## What the user sees

- The Subtitles list also shows the text subtitles inside an MP4, M4V or MOV, after those from files, exactly as for an MKV. The names follow the same rules, such as "English (SDH)" or "Track 1". A track in which every line is marked as forced gets "forced" in its name.
- Choosing one shows it. While it is read, the line under the player says "Reading subtitles…".
- The remembered subtitle language works for these films too. They are read when the film is first played.
- Bold, italic and underline are kept. Colours, fonts and positions are not.
- There is never a question about reading a large file, because only the subtitles are read, not the whole film.
- Subtitles stored as pictures are counted, with the same line as for an MKV.
- On macOS the player's own menu stays, but it lists the app's tracks instead of the film's, so nothing appears twice.

## Approaches

1. **Read them natively on both systems, and hide the film's own tracks from the Mac's player.** One list, one behaviour, and the remembered language works everywhere. **Selected.**
2. **Read them on Windows only, and leave macOS to its player.** Less to change on the Mac, but MOV films stay without subtitles there, the language isn't remembered, and the two systems differ.
3. **On macOS, put the player's own tracks into the app's list.** Nothing to hide, but Windows still needs the native reading, so there would be two ways to do one thing.

## How one track is read

An MP4 has tables that give the time, size and position of every line. The app reads the tables, then only the lines.

1. When the film opens, only the headers are read, as for the sound tracks today: which tracks there are, their language, title and kind.
2. When a track is needed, its tables and lines are read. An empty line in the file means "nothing on the screen" and is skipped.
3. The times are moved by the track's start offset, so they match the picture.

**Hiding on macOS.** The app already changes a few bytes on their way to the player to choose a sound track. The same means marks a subtitle track as empty space. The file on disk never changes. Only tracks that the app lists itself are hidden, so anything it can't read stays in the player's own menu.

## Tried first

On 2026-12-28 on one Mac, with short films made with FFmpeg that hold English and Vietnamese subtitles:

| Question | Result |
|---|---|
| Does the Mac's player offer them? | MP4: yes, "English" and "Vietnamese" in its own menu, off at the start. English was chosen and shown, but at the right edge of the picture. MOV: no menu |
| Does Chrome's engine offer them? | No tracks found, in the MP4 or in the MOV |
| Can they be hidden from the Mac's player? | Yes. With both tracks marked as empty space the film played and the menu was gone |
| What does one track cost? | In a film of 2 hours with 1,440 lines: 40 KB of tables and 41 KB of text, in about 1,480 small reads. 5 ms, with the file already in the computer's memory |

Not tried: the web view on Windows itself, and films from other tools than FFmpeg, such as HandBrake or the iTunes Store. On a slow network drive 1,480 reads at 5 ms each would take about 7 seconds. That is why reading waits for the first play or the choice and can be stopped.

## Formats

| In the file | Shown |
|---|---|
| Timed text (`tx3g`), the usual kind in MP4 and M4V | Yes |
| QuickTime text (`text`) in MOV | Yes |
| Chapter names, which are stored as a text track too | No, never listed and never hidden |
| Pictures (`mp4s`, from DVDs) | No, counted in the message |
| WebVTT (`wvtt`), TTML (`stpp`) and closed captions (`c608`, `c708`) | No, counted as "can't be shown" on Windows. On macOS they are left to the player's own menu and not mentioned |
| Films stored in fragments, and tracks with several cuts in their time table | Not listed, and left to the player |

Text is read as UTF-8 or UTF-16, and as Windows-1252 if it is neither, as for `.srt` files.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Start with the default or forced track on | No | The same as for files and MKV. Only the remembered language turns one on |
| When to read | At the choice, or at the first play for a remembered language | The lines are spread over the film, so in a cloud folder even small reads can download it |
| Remember what was read | While the video stays open | As for MKV |
| A track's internal handler name | Not used as a title | It is nearly always a generic word such as "SubtitleHandler" |
| Preview window and details panel | Both | They share the player |
| Usage event | None | As for the other subtitles |

## Changes

**Native**

- `sound_tracks.rs`: its reader for MP4 boxes moved to `mp4_boxes.rs`, shared with the new module. The sound tracks behave as before.
- `mp4_subtitles.rs`, new: lists the tracks, reads one, and says which bytes hide them.
- `mkv_subtitles.rs`: its track and result types and its limits are shared.
- `load_subtitles` also lists the tracks in MP4, M4V and MOV. The command `load_inside_subtitles` accepts these files, with the same checks as today: approved library, no link, size and time as scanned, no lock held while reading. A newer request, or a cancel, stops it.
- `media_stream.rs`: on macOS the hiding bytes also apply when the film has only one sound track. Thumbnails are not affected.
- Limits as for MKV: 40 tracks, 20,000 lines, 64 KiB per line, 16 MiB of text per track. Every size and position is checked against the file.

**Page**

- `VideoPlayer.tsx` needed no change, because it already handles tracks inside the film.

No new command, no change to the content security policy or the capabilities, and nothing written to disk.

## Limits

- If a listed track turns out to be damaged, the line says "These subtitles couldn't be read.", and on macOS the player's own menu can't offer it either.
- Subtitles meant for a certain place on the picture appear at the bottom.
- Films with copy protection don't play in the app, so their subtitles don't matter here.

## Tests

- Native: `tx3g` and `text` give the right text, styles and times; UTF-16; empty lines; several lines stored together; a start offset; 64-bit positions; chapters and picture tracks; the header at the end of the file. Damaged tables, positions outside the file and cut-off files never panic or read too much. Cancel stops the reading.
- Native: the hiding bytes with one and with several sound tracks, also when they are cut by the edge of a requested part; tracks that aren't listed stay visible; the file on disk is unchanged.
- Page: nothing new. The tests for subtitles inside a film don't depend on its format.
- In the app on macOS: MP4, M4V and MOV with English and Vietnamese, no double entries in the player's menu, a film with chapters, one with two sound tracks, one whose picture starts late, and the text checked against the picture at several times. The same on Windows as soon as the PC can be reached.

## Left out

- Picture subtitles, closed captions, TTML and WebVTT inside MP4.
- Colours, fonts and positions.
- Saving the subtitles as a file.

# Subtitles stored inside MKV files

Status: approved by the owner and built on 2026-12-27 on `feature/mkv-subtitles`. Tried in the app on one Mac and one Windows 11 PC, see PREVIEW-26 in the [manual test plan](../manual-test-plan.md).

## Problem

The player offers subtitles only from `.srt` and `.vtt` files beside the video. Many MKV films carry their subtitles inside the file, and the app shows none of them, on macOS or on Windows.

## What the user sees

- The Subtitles list under the player also shows the text subtitles inside an MKV, after those from files. A name comes from the file: its title, its language, or both, such as "English (SDH)". One without either is called "Track 1", "Track 2" and so on.
- Choosing one shows it. If reading takes a moment, the line under the player says "Reading subtitles…". Choosing Off or something else stops the reading.
- Subtitles start off, as today, also when the file marks some as default.
- Bold, italic and underline are kept. Colours, fonts, positions and other effects are left out, as with `.srt` files.
- Subtitles stored as pictures, as on Blu-ray and DVD, can't be shown. When a film has them, one line says so: "2 subtitles in this film are pictures and can't be shown here."
- When reading fails, the line says "These subtitles couldn't be read." and the video plays on.

## Approaches

1. **List the tracks at once, read one when it is chosen.** **Selected.** Opening a film costs one small read, and only somebody who wants subtitles pays for them.
2. **Read all subtitles when the film opens.** The list would work without a wait, but every film selected in the details panel would cost thousands of small reads, or a pass over the whole file.
3. **Put the subtitles into the MP4 index on macOS.** They would appear in the player's own menu, but it does nothing for Windows and needs the text converted anyway.

## How one track is read

An MKV keeps each subtitle line as its own small block, spread over the whole film.

1. **Through the file's table (`Cues`).** The common tools list every subtitle block there: FFmpeg did in the test below, and [mkvmerge](https://mkvtoolnix.download/doc/mkvmerge.html) does by its default setting, though older versions did not. The app reads the table and then only those blocks.
2. **Through the whole film.** When the table doesn't list the chosen track, the app passes over the file once, as the macOS player's index does. For a file over 1 GiB it asks first, with a question like the player's own, because in a cloud folder this means downloading all of it.

## Tried first

A small script ran on 2026-12-27 on one Mac with a 1.27 GB film of 20 minutes made with FFmpeg, holding 990 subtitles in each of three formats.

| Step | Read | Time |
|------|------|------|
| List the tracks | 1 KB | Not measured |
| The table | 114 KB | Not measured |
| All 990 subtitles of one track, through the table | 4 MB in 1,980 small reads | 16 ms |
| Pass over the whole film | Nearly all of it | 0.14 s |

The SubRip track came out exactly as it went in, text and times. The file was already in the computer's memory, so a real disk will be slower, and a network drive much slower: 1,980 reads at 5 ms each would take about 10 seconds. That is why reading waits for the choice and can be stopped. A file made by mkvmerge was not tried, because the tool isn't installed here.

## Formats

| In the file | Shown |
|-------------|-------|
| SubRip (`S_TEXT/UTF8`, `S_TEXT/ASCII`) | Yes, with the rules for `.srt` files |
| ASS and SSA (`S_TEXT/ASS`, `S_TEXT/SSA`, `S_ASS`, `S_SSA`) | The text with bold, italic and underline. Drawings are left out. Signs and karaoke lose their placement |
| WebVTT (`S_TEXT/WEBVTT`, and FFmpeg's `D_WEBVTT/…`, which puts two extra lines before the text) | Yes, as for `.vtt` files, without positions |
| Pictures (`S_HDMV/PGS`, `S_VOBSUB`, `S_DVBSUB`) | No, counted in the message |
| Encrypted, or anything else | No, counted as "can't be shown" |

mkvmerge packs some subtitle types with zlib by default, so blocks packed with zlib are unpacked, and shared first bytes ("header stripping") are put back. Other packing isn't supported.

## Decisions

| Question | Decision | Why |
|----------|----------|-----|
| Start with the default or forced subtitles on | No | The same as for subtitle files. Since [the language is remembered](remember-language.md), a language chosen before is on, and its lines are read at the first play |
| Remember what was read | While the video stays open | Switching back and forth shouldn't read again |
| The player's own subtitle menu | Lists the same tracks; choosing there also starts the reading | Both already follow each other |
| Preview window and details panel | Both, as for subtitle files | They share the player |
| MP4 and MOV | Not part of this; [mp4-subtitles.md](mp4-subtitles.md) added them later | They store subtitles in another way |
| Usage event | None | As for subtitle files |

## Changes

**Native**

- `mkv_index.rs` shares its reader. A new module `mkv_subtitles.rs` lists the tracks and reads one, and `subtitles.rs` turns the text into cues.
- `load_subtitles` also returns the tracks inside the file: number, title, language, and how many can't be shown. A file that can't be read this way simply has none.
- One new command, `load_inside_subtitles`, takes the library, the row, the track number and whether a full pass is allowed. Without a track number it only stops a running read. It goes through `open_scanned_preview_file` like every preview: approved library, no link, size and time as scanned, no lock held while reading. A newer request, or a cancel, stops it.
- Limits: 40 tracks, 20,000 lines per track, 64 KiB for one line also after unpacking, 16 MiB of text for one track, and every position is checked against the file. Subtitle text only ever reaches the player's own cue parser, never HTML.

**Page**

- `VideoPlayer.tsx`: the extra entries, the reading line, the question for large files, and filling a track when it is chosen.
- On macOS the MP4 index moves the film's first picture or sound to zero, and the native part moves the subtitles by the same amount. On Windows the web view gets the MKV itself and keeps the file's times, so there they stay as they are.

No change to the content security policy, no new address, nothing written to disk.

## Limits

- Films from discs often have only picture subtitles, and then there is nothing to choose.
- ASS subtitles look plain, and several signs at once can cover the picture.
- Over a slow network drive the first choice can take many seconds.

## Tests

- Native: SubRip, ASS, SSA and both kinds of WebVTT give the right text and times; zlib and header stripping; with a table, without one, and with one that lists only the video; a damaged table, positions outside the file, a line that unpacks to more than the limit, and cut-off files never panic or read too much; cancel stops the pass; pictures and encrypted tracks are only counted.
- Page: the list with subtitles from files and from the film; nothing is read before a choice; a second choice of the same track doesn't read again; Off during reading; failure; the question over 1 GiB; choosing in the player's own menu.
- In the app on macOS and Windows: a film from FFmpeg and one from mkvmerge, with subtitles in English and Vietnamese, one over 1 GiB, one with picture subtitles, one whose picture doesn't start at zero, and the text checked against the picture at several times.

## Left out

- Picture subtitles.
- Choosing between several sound tracks.
- Fonts, colours and positions of ASS subtitles.
- Subtitles inside MP4 and MOV files. Added later, see [mp4-subtitles.md](mp4-subtitles.md).
- Saving the subtitles as a file.

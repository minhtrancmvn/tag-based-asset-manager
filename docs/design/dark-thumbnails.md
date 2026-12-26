# Better thumbnails for films that start black

Status: approved by the owner and built on 2026-12-27 on `feature/dark-thumbnails`. Tried in the app on one Mac and one Windows 11 PC, see CARDS-08 in the [manual test plan](../manual-test-plan.md).

## Problem

A video's card shows the frame one second in. Films often start black, or with white titles on black, so their cards are black and tell nothing. This concerns every video type, and MKV most of all, because MKV files are often films.

## What the user sees

- When the frame at one second is dark, the card shows a frame from further in: from 10% of the video, or 25%, or 50%, whichever is the first that isn't dark.
- A video whose first second is not dark keeps the picture it has today.
- When all four frames are dark, the card shows the brightest of them. It never falls back to the icon because of darkness.
- A folder's collage uses the same pictures.
- There is no setting, and no message.

"Dark" means that less than 5% of the picture is brighter than a very dark grey (brightness 32 of 255). White titles on black count as dark; a night scene usually doesn't. A wrong guess only means that the card shows another frame of the same video.

## Approaches

1. **Look further in only when the first frame is dark.** **Selected.** Most videos cost nothing extra, and their cards don't change.
2. **Always use a frame at 10%.** Simpler, but every card changes, and a film can still be dark there.
3. **Look at many frames and pick the best one.** The best pictures, but several seconds of reading and decoding for every video.

## MKV on macOS

On macOS an MKV is shown through an MP4 index of only its first two seconds, so there is nothing to look at further in. The player's full index would need a pass over the whole film.

Most MKV files hold a table of their key frames (`Cues`), usually at the end of the file. A key frame can be drawn by itself. So the thumbnail's index also gets one key frame for each of the three later moments: the last one at or before 10%, 25% and 50%. Each stays on screen until the next one, and the index states the film's full length. The page can then treat an MKV like any other video.

Without that table, or with a damaged one, the index holds the first two seconds as today, and the card may stay black.

On Windows the web view opens MKV itself, so nothing is needed there.

## Tried first

A prototype ran on 2026-12-27 on one Mac: the wider index in a small program of its own, and the app's steps for drawing a frame in a macOS web view outside the app. The files were made with FFmpeg.

| File | Frame at 1 s | First frame that isn't dark | Read natively for the index |
|------|--------------|-----------------------------|-----------------------------|
| MP4 and MKV, 3 s of black, 63 s long | Black | 10% | 1.0 MB |
| MP4 and MKV, 20 s of black, 80 s long | Black | 25% | 0.8 MB |
| MKV with H.265, 20 s of black, 80 s long | Black | 50% (the key frame before 25% is still black) | 0.8 MB |
| MKV, 6 s of white titles on black, 66 s long | 0.5% bright | 10% | 1.0 MB |
| MKV, 6 s of faint noise on black, 66 s long | 0% bright | 10% | 2.6 MB |
| MKV, 1.2 GB, 20 minutes, 20 s of black | Black | 10% | 1.1 MB |
| MKV, 90 s of black, 150 s long | Black | None, all four are black | 0.5 MB |
| MP4, dark blue night-like picture | 96% bright | Not needed | None |

The index took at most 2 ms on this Mac's own disk, with files that had just been written. Each further look took about half a second, or one second when the frame was completely black. No real film was tried; the 5% limit rests on these made-up pictures.

On a Windows 11 PC the released steps ran in the app's own web view, with files served by the app: the same MP4 and MKV files gave the same frames, the 1.2 GB one included. Each look took 0.5 to 0.7 seconds.

## Decisions

| Question | Decision | Why |
|----------|----------|-----|
| Which moments | 1 second, then 10%, 25% and 50% | They fit a short clip and a long film alike. Later ones could give away the end |
| Very short clips | The middle first, as today, then the same steps | One rule |
| All frames dark | The brightest one | A dark picture still says more than an icon |
| Time runs out | The brightest frame seen so far, or the icon if there is none | The limit of ten seconds per video stays |
| Completely black first frame | Drawn again as today, then the next moment | macOS sometimes draws black before the frame is ready |
| Where the choice is made | In the page | Only the web view can decode the picture |
| Later frames in an MKV | Always part of the index, not asked for separately | It costs a few small reads and saves a second command |

## Changes

**Native**, `mkv_index.rs` only, and only for the thumbnail's index:

- Read the position of `Cues` from the file's list of contents (`SeekHead`) and the film's length from `Info`.
- Read `Cues` (at most 16 MiB, like the other headers), choose the three key frames, and check at each place that the cluster and the frame are really there. Anything that doesn't fit is left out.
- Give the last frame the rest of the film's length.
- The player's index stays byte for byte the same.

**Page**, `videoThumbnail` in `src/thumbnailLoaders.ts`: measure the drawn frame, seek to the next moment while it is dark, and keep the brightest. A video that fails later on also shows the brightest frame seen before that.

No new command, no change to the content security policy, nothing written to disk, no usage event.

## Limits

- A film with a dark first second takes longer to get its picture: up to about four seconds, and more on a slow drive.
- Reading `Cues` means reading near the end of the file. In a cloud folder this can make the service download more of a film that is only online. The web view already reads parts of the other video types in the same way.
- A film that is dark at all four moments keeps a dark card.
- A file that doesn't state its length, such as a recording written as a live stream, has no 10% to look at. Its card stays as it was: black when the video starts black.

## Tests

- Native: the index holds the first two seconds and the three key frames, with the film's full length; an empty or damaged table, a position outside the file and a position that points at something else each give today's index; a film shorter than two seconds is unchanged; the player's index is unchanged.
- Page: a bright first frame asks for nothing more; a dark one moves on; titles on black count as dark; all dark gives the brightest; when time runs out the best frame so far is used.
- In the app on macOS and Windows: MP4, MOV, WebM and MKV files with a black start, one with titles, one that is black throughout, and a folder of ordinary videos whose cards must not change.

## Left out

- Choosing the picture by hand.
- Skipping logos and other bright openings.
- Subtitles and extra sound tracks stored inside a video.

# Thumbnails for MKV videos

Status: approved by the owner and built on 2026-12-26 on `feature/mkv-thumbnails`. Tried in the app on one Mac and, on 2026-12-27, on one Windows PC. The frame for films that start black has changed since, see [dark-thumbnails.md](dark-thumbnails.md). See CARDS-07 in the [manual test plan](../manual-test-plan.md).

## Problem

In Cards, MP4, M4V, MOV and WebM videos show a frame. An MKV shows only its icon, although the app plays it. On macOS the player first passes over the whole file to build an MP4 index (see [preview-extensions.md](preview-extensions.md)), and doing that for every card in a folder of films would read far too much. So MKV was left out.

## What the user sees

- An MKV card shows a frame from one second in, or from the middle of a very short clip. This is the same rule as for the other videos.
- A folder card may use an MKV's frame in its collage, like any other video.
- A video that can't be drawn keeps its icon, without a message, as today.
- Size doesn't matter: a film over 1 GiB gets its picture without the question the player asks, because only its beginning is read.

## Approaches

1. **Index only the beginning (macOS).** **Selected.** The app builds the same MP4 index as for playing, but stops after the first two seconds of video. To the web view it is a two-second clip.
2. **Build the full index in the background.** The picture would be the same, but every film on screen would be passed over from start to end, which is slow on network drives.
3. **Decode a frame in Rust.** This needs an H.264 and H.265 decoder in the app: a large new dependency with patent and licence questions, for something the web view already does.

On Windows the web view opens MKV itself, so there the app only has to stop leaving it out.

## Tried first

A prototype of approach 1 ran on 2026-12-26 on one Mac, outside the app, with files made by FFmpeg and the app's own steps for drawing a frame (seek to one second, wait for the frame, draw it).

| File | File size | Read for the index | Time for the index | Result in the macOS web view |
|------|-----------|--------------------|--------------------|------------------------------|
| H.264 with AAC, 1080p, 30 s | 47 MB | 2.4 MB | under 1 ms | Right picture |
| H.265 with AC-3, 1080p, 30 s | 44 MB | 2.9 MB | under 1 ms | Right picture |
| The first one repeated to 12.5 minutes | 1.17 GB | 2.4 MB | under 1 ms | Right picture |
| H.264 that starts with 3 s of black | 5 MB | 0.3 MB | under 1 ms | Black picture |

The web view then loaded about 1 MB more per file. The times are for this Mac's own disk with files that had just been written; a slow drive will take longer. WebView2 was not tried.

## Decisions

| Question | Decision | Why |
|----------|----------|-----|
| Which frame | One second in, as for other videos | One rule for all videos |
| A film that starts black | The card is black, as for an MP4 today | Looking further into the film would help every video type, so it should be a change of its own |
| How much is indexed | Two seconds of video, and at most 64 MiB counted from the first block of film data | Two seconds cover the wanted frame. The limit stops a file that has no picture for a long time |
| Sound | Left out of the thumbnail's index | It isn't needed. A film whose sound can't be played here, such as DTS or E-AC-3, still gets a picture |
| Video types on macOS | H.264 and H.265, as in the player. Others, such as VP9, keep the icon | The index supports only these |
| Video types on Windows | Whatever WebView2 opens | The file is served as it is |
| STEP, AVI and others | Unchanged | Not part of this |

## Changes

**Native**

- `mkv_index.rs`: the pass over the file takes an optional limit (duration and bytes) and can leave out the sound. A new function returns the short index for a thumbnail. The player's index must stay byte for byte the same.
- `prepare_video_thumbnail_domain` in `asset_operations.rs`: on macOS it builds the short index instead of refusing, and registers the file with it in the thumbnail list. The existing checks stay: approved item, no link, size and time as scanned.

**Page**

- `src/thumbnails.ts`: `mkv` joins the videos that can give a frame. Nothing else changes; the queue, the ten-second limit and the drawing steps are shared.

No new command, no change to the content security policy, nothing written to disk, no usage event.

## Limits

- In a cloud folder a file that is only online may be downloaded when its thumbnail is read. This is already so for the other video types, but films are often larger.
- The first seconds of a film are often dark or show a logo.

## Tests

- Native: the short index of the sample file holds only the first two seconds and no sound; a file with unsupported sound still gives one; VP9, a damaged file and an empty file give none; the byte limit stops the pass; a file over 1 GiB is not read to its end; the player's index is unchanged.
- Page: an MKV asks for a video thumbnail, an AVI still doesn't.
- In the app on macOS: a folder with H.264, H.265, VP9 and damaged MKV files, one over 1 GiB, and a video playing while the cards load. On Windows the same once a test there is possible.

## Left out

- A better frame for films that start black, for all video types.
- Subtitles and extra sound tracks stored inside a video.
- Keeping thumbnails after the app is closed. Added later, see [keep-thumbnails.md](keep-thumbnails.md).

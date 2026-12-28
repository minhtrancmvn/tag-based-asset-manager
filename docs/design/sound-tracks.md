# Choosing the sound track of a video

Status: approved by the owner and built on 2026-12-27 on `feature/sound-tracks`. Tried in the app on one Mac and one Windows 11 PC, see PREVIEW-27 in the [manual test plan](../manual-test-plan.md).

## Problem

A film can hold several sound tracks, such as the original language, a dubbed one and a commentary. The app plays one of them and offers no choice of its own. Which one plays also differs: in the trial below, the Windows kind of player took the first track of an MKV, while the app's macOS index takes the one the file marks as default.

## What the user sees

- A video with two or more sound tracks gets a **Sound** list under the player, beside Subtitles. With one track, nothing changes.
- A name comes from the file: its title, its language, or both, such as "English (Commentary)". One without either is called "Track 1", "Track 2" and so on. These are the rules for subtitles inside a film.
- Choosing a track goes on from the same moment, playing or paused as before, with the same volume, speed and subtitles. There is a short gap, about 0.1 to 0.3 seconds in the trial with small local files.
- A film starts with the track it marks as default. If that one can't be played on this computer, the first playable one is used.
- Tracks this computer can't play are left out of the list, and one line names them: "1 sound track can't be played here: DTS."
- When switching fails, the line says "This sound track couldn't be played." and the player goes back to the one before.

## Approaches

1. **The app hides the other tracks while it sends the film to the player.** **Selected.** The native part already sends every byte of the video. It changes a few bytes on the way so that the player finds only the chosen track. The file on disk is never changed. It works the same way on both systems, and the trial confirmed it by the tone that came out.
2. **The web view's own switch (`audioTracks`).** It would switch without loading the video again. WebKit has it. The Windows kind of player has it only behind an experimental flag, and with the flag on it still didn't switch the sound in an MKV or WebM.
3. **Play the sound in a second, hidden player.** Picture and sound would drift apart, and pausing, seeking and speed would all have to be copied.

## Tried first

Small films of 20 seconds, made with FFmpeg and mkvmerge on 2026-12-27, each with three sound tracks of a different tone. A page measured the tone that came out. Google Chrome stood in for WebView2, which is built on the same engine; WebKit ran in a small window of its own on one Mac.

| File | Chrome | WebKit |
|------|--------|--------|
| MP4 and MOV | All three tracks right | All three tracks right |
| MKV from FFmpeg and from mkvmerge | All three right, also with AAC, MP3 and Opus in one film | Not opened by WebKit; there the app's own index is used |
| WebM | All three right | Only the chosen track is left, but the tone couldn't be measured this way |

| Switching to another track | Gap |
|----------------------------|-----|
| Chrome, MP4, MKV and WebM | About 0.3 seconds |
| WebKit, MP4 | About 0.13 seconds |

Subtitles added by script were still there and showing after a switch, in both.

Two simpler ways failed and must not be used:

- Turning a hidden MKV track into empty space made the sound stop or the film jump to its end, because the player still meets that track's blocks. Changing the track's type works.
- Hiding the other MP4 tracks alone left silence when the chosen one was marked "off" in the file. The chosen one must also be marked "on".

## What is changed on the way

| Format | Hidden tracks | Chosen track |
|--------|---------------|--------------|
| MP4, M4V, MOV | The name of the track's box, `trak`, becomes `free` (4 bytes) | The "enabled" bit is set (1 byte) |
| MKV on Windows, WebM | The track's type changes from sound to subtitle (1 byte) | Nothing |
| MKV on macOS | As for MP4, but in the app's own index in memory | As for MP4 |

The length stays the same, so every position in the film stays right.

On macOS the index of an MKV holds one sound track today. It will hold all that play, collected in the same single pass, so a switch never reads the film again.

## Decisions

| Question | Decision | Why |
|----------|----------|-----|
| Remember the choice or a favourite language | Left out at first, built afterwards | See [Remembering the sound and subtitle language](remember-language.md) |
| Preview window and details panel | Both | They share the player |
| Card thumbnails | Unchanged | They have no sound |
| Which tracks can be played | On macOS, the index decides for MKV. The page also asks the web view about each track's format | What Windows plays depends on the computer |
| Only one of several can be played | It is used, without a list | There is nothing to choose, and the line names the others |
| Usage event | None | As for subtitles |

## Changes

**Native**

- A new module, `sound_tracks.rs`, lists the sound tracks of an MP4, MOV, MKV or WebM (number, title, language, format, default) and works out the bytes to change for a chosen one. It reads only the headers, with limits on size and count, and checks every position against the file. A file it can't read this way has no list and plays as today.
- `prepare_video` also returns the list.
- No new command. The number of the chosen track stands after the token in the video's private address, as in `<token>-2`. The details panel and the preview window share one token, so each can play another track. A number the video doesn't have is answered with "not found".
- `MediaEntry` keeps the positions of the few bytes to change, and `respond` puts them in wherever a requested part covers them.
- `mkv_index.rs` keeps the frames of all playable sound tracks. If that goes over the limit for one index, only the default track is kept and no list is shown.
- All sound tracks count when the index moves the film's start to zero, so `mkv_subtitles.rs` uses the same start: the first picture, or the first sound that plays.

**Page**

- `VideoPlayer.tsx`: the Sound list and the switch. A new address for the same film must keep position, volume, speed and subtitles, where today it resets everything.

No change to the content security policy or the frontend's permissions, no new kind of address, nothing written to disk.

## Limits

- DTS and Dolby TrueHD, common on Blu-ray, don't play in either web view, and AC-3 didn't on the Windows PC. A film with only those stays as it is today.
- After a switch the player loads the start of the film again, so over a slow network the gap is longer.

## Tests

- Native: the list and the changed bytes for each format; a chosen track marked "off"; the header at the end of an MP4; changed bytes cut by the edge of a requested part; damaged and cut-off files never panic or read too much; the file on disk is unchanged; subtitles still fit when a hidden sound track starts first.
- Page: no list for one track; position, playing or paused, volume, speed and subtitles after a switch; two quick choices; failure goes back; tracks that can't be played.
- In the app on macOS and Windows: MP4, MOV, MKV from both tools and WebM with a different tone per track, checked by the tone, or by ear for WebM on macOS; one MKV over 1 GiB; one with AC-3; subtitles against the picture after a switch.

## Left out

- Remembering a language. Built afterwards, see [the design](remember-language.md).
- Playing two tracks at once.
- Decoding DTS or TrueHD.
- Choosing between several pictures in one film.

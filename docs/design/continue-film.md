# Continuing a film where you stopped

Status: approved by the owner and built on 2026-12-28 on `feature/continue-film`. The app test passed on one Mac; it was not run on Windows. It takes up "the position", which [remember-language.md](remember-language.md) left out.

## Problem

Every video opens at its beginning. Somebody who stops a film after 50 minutes has to remember the time and look for the place again. This also happens within one session: selecting another file and coming back is enough.

## What the user sees

- Stop a film anywhere, by pausing it, selecting another file, closing the preview or closing the app. The next time it opens, the player already stands there and shows that picture. It doesn't start by itself.
- A line under the player says "Continues at 42:10" with a button **Start from the beginning**. The button goes to 0:00 and forgets the place.
- The film continues 5 seconds before the place where it stopped, to help find the way back in.
- A film watched to the end starts at the beginning again.
- Videos shorter than 5 minutes always start at the beginning.
- Pressing Space for the larger preview continues at the place reached in the details panel. After closing it, the details panel stands where the window stopped.
- A film keeps its place when it is renamed or moved inside the library, in the app or outside it.
- There is no setting.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Go there at once, or ask first | At once, with a button to start over | Continuing is what most people want. The timeline and the picture show the place before anything plays |
| Which videos | 5 minutes or longer | A clip or a screen recording is watched from the start |
| When a place counts | After the video has played in this opening, from 1 minute after the start until the last 5% | Just selecting a film or looking at its first seconds changes nothing. The last 5% are usually the credits |
| Before 1 minute, or in the last 5% | The place is forgotten | Both mean "from the beginning next time" |
| How a film is recognized | By a code calculated from the library, the file's size and its last-changed time, and by its length | It survives renaming and moving without any further work, and no name or path is written down |
| How many films | The 200 watched most recently, all libraries together | It keeps the file small. Older places go first |
| Where it is kept | On this computer, in the app's data folder | Never in the library, where other people could see it |
| In the JSON backup | No | It says what somebody watched, and backups are given to others |
| A mark on the cards or in the list | Not now | It can follow if the owner wants it |
| Usage event | None | As for the rest of the player |

## Approaches

1. **A small file of its own in the app's data folder, found by a code.** It uses the file handling that `player.json` and `layout.json` already share, waits for nothing and touches no library. **Selected.**
2. **By the path of the file.** Simple, but every rename and move would have to be followed, and the names of watched films would be on disk in clear text.
3. **In the tag file.** The place would follow the library to other computers, but everybody who uses the library would share one place, every pause would write to the library, and cloud folders would sync it each time.

## Rules

- **Saving.** While a film plays, its place is saved every 10 seconds, and also when it is paused or closed. If the app or the computer stops suddenly, at most about 10 seconds are lost.
- **Recognizing.** The code must fit, and the film's length must be the same within a second. Otherwise the film starts at the beginning. Saving the file again gives it a new time, so its place is lost. Two exact copies with the same time share one place.
- **No length.** A video whose length the web view can't tell is not remembered.
- **Changing the sound track** loads the film again. It goes on at the current moment, as today, and not at the remembered place.
- **Subtitles** inside an MKV are still read only at the first play. Going to the place doesn't count as playing.
- **Large MKV files on macOS** still ask before the whole file is read. The place is used after that.
- **Reading.** Going to the place reads a small part of the file there, in addition to its start. No film is read as a whole for this.
- **Two players.** The details panel and the preview window can show the same film. The one that played last decides the place. The details panel follows after the window closes, unless it is playing itself.
- **Removing a library** deletes the places of its films. The app also deletes places of unknown libraries when it starts.
- **Failures.** If the file can't be read or written, places hold until the app is closed. Nothing is reported.

## Privacy

The file holds, for each film: the app's ID for the library, the code, the place, the length and when it was last watched. It holds no name and no path. Somebody who has both this file and the film can still find out that it was watched, and how far. The privacy policy will say so, with a new date. Nothing leaves the computer.

There is no button to clear all places. **Start from the beginning** forgets one film, and removing a library forgets all of its films.

## Changes

- `src-tauri/src/watch_places.rs`, new: the file `watch-places.json`, the code, the limit of 200, and the commands `load_watch_place` and `save_watch_place`. It has its own lock and is never used with the app's main lock held. Removing a library and starting the app call it, as they do for the kept thumbnails.
- `src/watchPlace.ts`, new: whether a place counts, where to continue, and the places of this session, all without React.
- `src/components/VideoPlayer.tsx`: going to the place when the length is known, saving, the line and the button. It gets the film's identity from `AssetPreview.tsx`.
- Privacy policy, README, backlog, manual test plan, progress log, `CLAUDE.md`.
- No change to libraries, tag files, the content security policy or the capabilities.

## Tests

- Rust: save, load and forget; the code changes with size, time and library, and not with the name; the limit drops the oldest; removing a library drops only its films, also when a save arrives late; a missing, damaged, too large or newer file; no name or path in the file.
- Frontend: the limits at 5 minutes, 1 minute and 5%; nothing is saved without playing; the 5 seconds back; another length; the button; changing the sound track; both players; a save that fails.
- In the real app on macOS and Windows, with made-up films as MP4, MOV, MKV and WebM: pause, another file, closing the preview, closing the app while it plays, a rename, a move, watching to the end, and an MKV with a remembered language.

## Found while building

- WebKit shows the picture at the new place before the first play, for MP4, MOV, MKV and WebM. WebView2 was not tried.
- Before this change the details panel went on playing behind the preview window. It is now paused when the window opens, for every video.
- For a WebM, WebKit reports a shorter length once it plays. The app therefore goes by the length the film had when it opened.
- On macOS a WebM over 4 MiB stopped early. The cause was older than this feature and was fixed afterwards on `fix/webm-stops-early`.

## Risks

- Somebody who shares the computer can see in the player that a film was started. This is the reason for keeping the list short and out of the library and the backup.
- Some sync programs change a file's time when they download it. Then the film starts at the beginning, as today.

## Left out

- A progress bar on the cards; it was built afterwards, see [card-progress.md](card-progress.md). A "watched" mark and a list of films to continue.
- A setting to turn it off, and a button to clear all places. A single film can be forgotten from its right-click menu since the cards show the bar.
- Sharing the place between computers.
- Remembering volume, speed, sound track or subtitles for each single film.
- The page of a PDF or the view of a model.

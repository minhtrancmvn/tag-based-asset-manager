# Remembering the sound and subtitle language

Status: approved by the owner and built on 2026-12-28 on `feature/remember-language`. The app test passed on one Mac; it was not run on Windows. It takes up "Remembering a language", which [sound-tracks.md](sound-tracks.md) left out.

## Problem

Every film starts with the sound track it marks as default and with subtitles off. Somebody who always wants the Vietnamese sound, or English subtitles, chooses them again for every film, and again when they open the same film a second time.

## What the user sees

- Choose the Vietnamese sound for one film, and the next film that has Vietnamese sound starts with it.
- Choose English subtitles for one film, and the next film that has them shows them from the start.
- This also works after the app was closed, in every library, in the details panel and in the preview window.
- A film without that language starts as today. The app still remembers the language for the next one.
- **To end it:** choose **Off** for subtitles. For the sound, choose the track that the film itself would start with. After that, every film starts with its own default again.
- There is no setting and no message. The two lists under the player always show what is on.

## Decisions

| Question | Decision | Why |
|---|---|---|
| What is remembered | One language for sound and one for subtitles, the last ones chosen | A list of favourites would need a settings page |
| Choosing the film's own default sound | Ends the remembered language | Otherwise a language could never be switched off. It also keeps "always the original language" possible, which is what most films mark as default |
| Per library or for all | For all libraries on this computer | The language belongs to the person, not to the folder |
| A file without a language, `film.srt` | Remembered as "without a language", and only turns on other files of that kind | It is the most common name for a single subtitle file |
| Regions, such as `pt-BR` and `pt-PT` | The same region first, then any track of that language | A near match is better than none |
| Several tracks in the language | Sound: the film's default if it is one of them, else the first. Subtitles: the first without an addition such as "forced" or "SDH", else the first. Files beside the video come before tracks inside it | The plain track is the usual one. Commentary usually comes later in a film |
| Subtitles inside an MKV | Shown as chosen at once, but read only when the video is first played | Reading can pass over the whole file and, in a cloud folder, download it. Selecting a film must not cause that |
| A setting to turn it off | None | Off and the default track do that |
| In the JSON backup | No | Like the theme and the window layout, it isn't part of a library |
| Usage event | None | As for the lists themselves |

## Approaches

1. **A small file of its own in the app's data folder, like the window layout.** Saving waits for nothing, touches no library and can't disturb the settings. **Selected.**
2. **In the app's settings file.** It is guarded by the app's main lock, and every write there counts as a library change.
3. **In the web view's own storage.** No native code, but nothing else in the app is kept there, and it is lost when the web view's data is cleared.

## Rules

- **Language codes.** `en`, `eng` and `en-US` are the same language, and so are `ger` and `deu`. "Unknown" and "several languages" count as no language. A name part that isn't a language, as in `film.director.srt`, doesn't either.
- **What counts as a choice.** Only what the user picks in the two lists under the player. A track that the app or the web view turns on or off by itself is never remembered, for example when reading fails.
- **A track with no known language** can be chosen as today. What is remembered then stays as it is, except for the plain `film.srt` case above.
- **The remembered sound can't be played.** The player goes back to the film's own default and says "This sound track couldn't be played.", as after a failed switch. What is remembered stays.
- **A film that is already open** in the details panel doesn't change when another choice is made in the preview window. The next film that is opened follows it.
- **Large MKV files.** If the remembered subtitles need a pass over a file above 1 GiB, the app asks first, as today, once the video is played.
- **Failures.** If the file can't be read or written, the choice holds until the app is closed. Nothing is reported.

## Changes

- `src-tauri/src/player_prefs.rs`, new: the file `player.json` and the commands `load_player_prefs` and `save_player_prefs`. Reading, checking and writing through a temporary file is shared with `layout_prefs.rs`. It holds two short values and accepts only language codes.
- `src/playerPrefs.ts`, new: comparing languages, picking the track to start with, and what a choice means for the memory, all without React.
- `src/components/VideoPlayer.tsx`: the start values, telling the memory about a choice, reading inside subtitles at the first play, and going back when the remembered sound fails.
- Privacy policy: "App settings" also names the sound and subtitle language last chosen, with a new date.
- Docs: README, `sound-tracks.md`, `mkv-subtitles.md`, backlog, manual test plan, progress log, `CLAUDE.md`.
- No change to libraries, tag files, the content security policy or the capabilities.

## Tests

- Rust: save and load; a missing, damaged, too large or newer file; a value that is no language code is refused; no temporary file is left.
- Frontend: the language comparison, regions included; which track starts; what each choice does to the memory; a film without the language; a failed read or a failed sound track; inside subtitles are not read before the first play; nothing changes for a video without choices.
- In the real app on macOS and Windows, with made-up films: sound and subtitles in two films, after a restart, both ways of ending it, and an MKV with subtitles inside.

## The player's own menu

The web view's own player menu can switch subtitles too, which matters in full screen. It looks the same to the app as a track that the web view turned on by itself because of a system setting. A choice there would be remembered only if neither web view ever does that. On one Mac with the standard settings the web view turned nothing on. A Mac with captions switched on in the system settings, and Windows, were not tried. So only the list under the player counts, and a choice in the player's own menu holds for the open film only.

## Risks

- Somebody who picks a track once out of curiosity finds the next film in that language. The list under the player shows it, and one choice ends it.
- Many films carry a wrong language or none. The app can only go by what the file says.

## Left out

- A settings page, and a list of languages in order of preference.
- Remembering "SDH", "forced" or commentary.
- Remembering a choice or the volume for each single film. The position followed in [continue-film.md](continue-film.md).
- Taking the languages from the system settings.

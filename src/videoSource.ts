import { insideLabel } from "./subtitles";

/** A video prepared for playback (`prepare_video` in src-tauri/src/media_stream.rs, with the token turned into its address). */
export type VideoSource =
  /**
   * `url` is the app's private `tam-media` address for this one video; the webview plays it in byte ranges. `sounds`
   * holds the sound tracks of a video that has more than one, else nothing. `onlyStart` is set for a WebM so large that
   * only its beginning plays (macOS).
   */
  | { kind: "playable"; url: string; mimeType: string; sounds: SoundTrack[]; onlyStart?: boolean }
  /** An MKV file so large that it is read for playback only when the person asks. */
  | { kind: "needsFullRead"; bytes: number }
  | { kind: "unsupported"; message: string };

/** One sound track of a video (`src-tauri/src/sound_tracks.rs`). */
export interface SoundTrack {
  title: string;
  /** A code such as `en` or `eng`, empty when the file doesn't know. */
  language: string;
  /** In words, such as "DTS". */
  format: string;
  /** What to ask the webview about; empty when the track can't be played. */
  mimeType: string;
  /** The file marks it as the one to start with. */
  preferred: boolean;
}

/** One entry of the sound list: its place among the video's sound tracks, and its name. */
export interface SoundChoice { index: number; name: string }

export interface SoundChoices {
  /** The tracks this computer plays. */
  choices: SoundChoice[];
  /** Place of the track to start with, or null when the video is played as it is. */
  first: number | null;
  /** What is said about the others, or null. */
  unplayable: string | null;
}

export function soundChoices(sounds: SoundTrack[], plays: (mimeType: string) => boolean): SoundChoices {
  const playable = sounds.map((sound, index) => ({ sound, index })).filter(({ sound }) => sound.mimeType !== "" && plays(sound.mimeType));
  const rest = sounds.filter((sound) => !playable.some((one) => one.sound === sound));
  const formats = [...new Set(rest.map((sound) => sound.format))].join(", ");
  return {
    choices: playable.map(({ sound, index }) => ({ index, name: insideLabel(sound, index + 1) })),
    first: (playable.find(({ sound }) => sound.preferred) ?? playable[0])?.index ?? null,
    unplayable: rest.length ? `${rest.length} sound ${rest.length === 1 ? "track" : "tracks"} can't be played here: ${formats}.` : null,
  };
}

/** Where the video is served with only one of its sound tracks (`parse_address` in src-tauri/src/media_stream.rs). */
export function soundAddress(url: string, sound: number | null): string {
  return sound === null ? url : `${url}-${sound}`;
}

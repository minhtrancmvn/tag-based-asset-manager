/** Subtitles beside a video (`load_subtitles` in src-tauri/src/subtitles.rs). Cue text is WebVTT cue markup, never HTML. */
export interface SubtitleTrack {
  /** What stands between the video's name and the extension: `en` for `film.en.srt`, empty for `film.srt`. */
  label: string;
  cues: { start: number; end: number; text: string }[];
}

export interface Subtitles {
  tracks: SubtitleTrack[];
  /** Names of matching files that could not be read. */
  failed: string[];
}

/** `en` as "English", `en.forced` as "English (forced)"; anything that isn't a language code stays as written. */
export function subtitleLabel(label: string): string {
  if (!label) return "Subtitles";
  const [first, ...rest] = label.split(".");
  let name = first;
  if (/^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(first)) {
    try {
      name = new Intl.DisplayNames(["en"], { type: "language" }).of(first.replace(/_/g, "-")) ?? first;
    } catch {
      // Not a language code after all.
    }
  }
  return rest.length ? `${name} (${rest.join(" ")})` : name;
}

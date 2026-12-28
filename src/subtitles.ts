/** Subtitles beside a video (`load_subtitles` in src-tauri/src/subtitles.rs). Cue text is WebVTT cue markup, never HTML. */
export interface SubtitleCue { start: number; end: number; text: string }

export interface SubtitleTrack {
  /** What stands between the video's name and the extension: `en` for `film.en.srt`, empty for `film.srt`. */
  label: string;
  /** The file's extension in lower case. */
  format: "srt" | "vtt" | "ass" | "ssa";
  cues: SubtitleCue[];
}

export interface Subtitles {
  tracks: SubtitleTrack[];
  /** Names of matching files that could not be read. */
  failed: string[];
  /** Text subtitles stored in the video file itself, each read only when chosen, and how many others can't be shown. */
  inside: { tracks: InsideTrack[]; pictures: number; unsupported: number };
}

/** `language` is a code such as `en` or `eng`, empty when the file doesn't know. */
export interface InsideTrack { number: number; title: string; language: string }

/** The answer to reading one track inside the video (`load_inside_subtitles`, src-tauri/src/mkv_subtitles.rs, mp4_subtitles.rs). */
export type InsideSubtitles =
  | { kind: "cues"; cues: SubtitleCue[] }
  | { kind: "needsFullRead"; bytes: number }
  | { kind: "stopped" };

/** Older three-letter codes video files use, which `Intl` doesn't know. */
const OLDER_CODES: Record<string, string> = {
  alb: "sq", arm: "hy", baq: "eu", bur: "my", chi: "zh", cze: "cs", dut: "nl", fre: "fr", geo: "ka", ger: "de",
  gre: "el", ice: "is", mac: "mk", mao: "mi", may: "ms", per: "fa", rum: "ro", slo: "sk", tib: "bo", wel: "cy",
};

function languageName(code: string): string {
  if (!/^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(code)) return code;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code.replace(/_/g, "-")) ?? code;
  } catch {
    return code; // Not a language code after all.
  }
}

/** The usual form of a language code (`eng` and `ENG` as `en`), or null for one that names no single language. */
export function languageTag(code: string): string | null {
  try {
    const { language, baseName } = new Intl.Locale(OLDER_CODES[code.toLowerCase()] ?? code.replace(/_/g, "-"));
    if (/^(?:und|mis|mul|zxx)$/.test(language)) return null;
    return new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(language) ? baseName : null;
  } catch {
    return null;
  }
}

/** "English (SDH)" for a subtitle or sound track inside the video; `position` counts from 1 and names a track that says nothing. */
export function insideLabel({ title, language }: Omit<InsideTrack, "number"> & Partial<InsideTrack>, position: number): string {
  const name = language && languageName(OLDER_CODES[language.toLowerCase()] ?? language);
  if (!name) return title || `Track ${position}`;
  if (!title) return name;
  return title.toLowerCase().includes(name.toLowerCase()) ? title : `${name} (${title})`;
}

/** What is said about subtitles inside the video that can't be shown. */
export function unshownSubtitles({ pictures, unsupported }: Subtitles["inside"]): string[] {
  const count = (n: number) => `${n} ${n === 1 ? "subtitle" : "subtitles"} in this film`;
  return [
    ...(pictures ? [`${count(pictures)} ${pictures === 1 ? "is a picture" : "are pictures"} and can't be shown here.`] : []),
    ...(unsupported ? [`${count(unsupported)} can't be shown here.`] : []),
  ];
}

/** `en` as "English", `en.forced` as "English (forced)"; anything that isn't a language code stays as written. */
export function subtitleLabel(label: string): string {
  if (!label) return "Subtitles";
  const [first, ...rest] = label.split(".");
  const name = languageName(first);
  return rest.length ? `${name} (${rest.join(" ")})` : name;
}

/** The names of the files in the list. Those that would look the same also say their format: "English (ASS)". */
export function subtitleFileNames(tracks: readonly Pick<SubtitleTrack, "label" | "format">[]): string[] {
  const names = tracks.map(({ label }) => subtitleLabel(label));
  return names.map((name, index) => {
    const { format } = tracks[index]!;
    if (!names.some((other, at) => other === name && tracks[at]!.format !== format)) return name;
    return name.endsWith(")") ? `${name.slice(0, -1)}, ${format.toUpperCase()})` : `${name} (${format.toUpperCase()})`;
  });
}

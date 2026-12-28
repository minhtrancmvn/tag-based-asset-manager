import { invoke, isTauri } from "@tauri-apps/api/core";
import { languageTag, type InsideTrack, type SubtitleTrack } from "./subtitles";
import type { SoundChoices, SoundTrack } from "./videoSource";

/**
 * The languages last chosen in the video player (docs/design/remember-language.md). Mirrors native `PlayerPrefs`, pinned
 * by fixtures/player-prefs.json. Null: each video starts its own way, without subtitles.
 */
export interface PlayerPrefs {
  sound: string | null;
  /** Empty for a subtitle file that names no language, `film.srt`. */
  subtitles: string | null;
}

/** The language of one entry of the subtitle list: empty for a file that names none, null when it can't be told. */
export interface SubtitleLanguage {
  language: string | null;
  /** Nothing is added to the language, such as "forced" or "SDH". */
  plain: boolean;
}

export function fileLanguage({ label }: Pick<SubtitleTrack, "label">): SubtitleLanguage {
  const [first = "", ...rest] = label.split(".");
  return { language: first === "" ? "" : languageTag(first), plain: rest.length === 0 };
}

export function insideLanguage({ title, language }: Pick<InsideTrack, "title" | "language">): SubtitleLanguage {
  const tag = languageTag(language);
  const name = tag && new Intl.DisplayNames(["en"], { type: "language" }).of(tag);
  return { language: tag, plain: title === "" || title.toLowerCase() === name?.toLowerCase() };
}

/** Places of the tracks in the wanted language: those of the same region when there are any, else all of them. */
function inLanguage(tags: readonly (string | null)[], wanted: string): number[] {
  const places = (fits: (tag: string) => boolean) => tags.flatMap((tag, place) => tag !== null && fits(tag) ? [place] : []);
  const same = places((tag) => tag === wanted);
  const base = wanted.split("-")[0];
  return same.length > 0 ? same : places((tag) => tag.split("-")[0] === base);
}

/** The sound track to start with: the video's own unless it has another in the remembered language. */
export function startSound(sounds: readonly SoundTrack[], { choices, first }: SoundChoices, wanted: string | null): number | null {
  if (wanted === null) return first;
  const found = inLanguage(choices.map(({ index }) => languageTag(sounds[index]!.language)), wanted).map((place) => choices[place]!.index);
  return first !== null && found.includes(first) ? first : found[0] ?? first;
}

/** What to remember once `picked` plays. The track the video starts with by itself ends the remembered language. */
export function soundAfterChoice(sounds: readonly SoundTrack[], { first }: SoundChoices, picked: number, before: string | null): string | null {
  return picked === first ? null : languageTag(sounds[picked]?.language ?? "") ?? before;
}

/** Index of the subtitles to start with, or -1 for none. */
export function startSubtitles(entries: readonly SubtitleLanguage[], wanted: string | null): number {
  if (wanted === null) return -1;
  const found = inLanguage(entries.map(({ language }) => language), wanted);
  return found.find((index) => entries[index]!.plain) ?? found[0] ?? -1;
}

/** What to remember after a choice in the list; `null` is Off. */
export function subtitlesAfterChoice(picked: SubtitleLanguage | null, before: string | null): string | null {
  return picked === null ? null : picked.language ?? before;
}

let current: PlayerPrefs = { sound: null, subtitles: null };
let chosen = false;
let saving: Promise<unknown> = Promise.resolve();

export function playerPrefs(): PlayerPrefs {
  return current;
}

/** Reads what the last start remembered. A choice made before it arrives wins. Failures are silent, as for the layout. */
export async function loadPlayerPrefs(): Promise<void> {
  if (!isTauri()) return;
  const saved = await invoke<PlayerPrefs | null>("load_player_prefs").catch(() => null);
  if (saved && !chosen) current = saved;
}

export function rememberLanguage(change: Partial<PlayerPrefs>): void {
  const next = { ...current, ...change };
  chosen = true;
  if (next.sound === current.sound && next.subtitles === current.subtitles) return;
  current = next;
  if (!isTauri()) return;
  // One after the other, so the last choice is the one that stays.
  saving = saving.then(() => invoke("save_player_prefs", { player: next })).catch(() => {});
}

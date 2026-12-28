import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * Where films were stopped (docs/design/continue-film.md). Native keeps the places in `watch-places.json`; this module
 * decides which ones count and holds those of this session.
 */

/** What a film is known by: its library, and the size and time the scan gave it. */
export interface Film { libraryId: string; sizeBytes: number; modifiedAt: string }

/** Mirrors native `WatchPlace`, in seconds; pinned by fixtures/watch-place.json. */
export interface WatchPlace { at: number; length: number }

const SHORTEST_FILM = 5 * 60;
const BEGINNING = 60;
/** The part of a film after which only the credits are left. */
const NEAR_THE_END = 0.95;
/** Going back a little helps to find the way in. */
const STEP_BACK = 5;
/** How far a film plays between two saves, in seconds of the film. */
export const SAVE_EVERY = 10;

/** The place worth keeping for a film stopped at `at`; null forgets it, and undefined means this video has none. */
export function placeAt(at: number, length: number): WatchPlace | null | undefined {
  if (!Number.isFinite(length) || length < SHORTEST_FILM) return undefined;
  return at < BEGINNING || at > length * NEAR_THE_END ? null : { at, length };
}

/** Where a film of this length continues, or null for its beginning. */
export function continueAt(place: WatchPlace | null | undefined, length: number): number | null {
  if (!place || !(Math.abs(place.length - length) <= 1)) return null;
  return Math.max(0, place.at - STEP_BACK);
}

export function filmKey({ libraryId, sizeBytes, modifiedAt }: Film): string {
  return [libraryId, sizeBytes, modifiedAt].join("\u0000");
}

const places = new Map<string, WatchPlace | null>();
let saving: Promise<unknown> = Promise.resolve();

/** The place of this session, without asking native. */
export function knownPlace(film: Film): WatchPlace | null | undefined {
  return places.get(filmKey(film));
}

/** Failures are silent: the film then starts at its beginning. */
export async function loadPlace(film: Film): Promise<WatchPlace | null> {
  const key = filmKey(film);
  if (!places.has(key) && isTauri()) {
    const { libraryId, sizeBytes, modifiedAt } = film;
    const saved = await invoke<WatchPlace | null>("load_watch_place", { libraryId, sizeBytes, modifiedAt }).catch(() => null);
    // A place noted meanwhile is newer.
    if (!places.has(key)) places.set(key, saved ?? null);
  }
  return places.get(key) ?? null;
}

export function keepPlace(film: Film, place: WatchPlace | null): void {
  const before = knownPlace(film);
  if (before !== undefined && before?.at === place?.at && before?.length === place?.length) return;
  places.set(filmKey(film), place);
  if (!isTauri()) return;
  const { libraryId, sizeBytes, modifiedAt } = film;
  // One after the other, so the last place is the one that stays.
  saving = saving.then(() => invoke("save_watch_place", { libraryId, sizeBytes, modifiedAt, place })).catch(() => {});
}

/** The details panel and the preview window can show the same film; the window comes and goes in front of the panel. */
export interface OpenPlayer {
  /** Another player opened in front of this one. */
  covered: () => void;
  /** The player in front closed, after `film` was watched there. */
  uncovered: (film: Film) => void;
}

const open = new Set<OpenPlayer>();

export function openPlayer(player: OpenPlayer, inFront: boolean): void {
  if (inFront) for (const other of open) other.covered();
  open.add(player);
}

/** `watched` is the film whose place this player may have changed. */
export function closePlayer(player: OpenPlayer, watched: Film | null): void {
  open.delete(player);
  if (watched) for (const other of open) other.uncovered(watched);
}

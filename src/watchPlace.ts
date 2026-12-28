import { invoke, isTauri } from "@tauri-apps/api/core";
import { thumbnailKind } from "./thumbnails";
import type { Asset } from "./types";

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

/** The film in a catalog row, or null for anything the player doesn't play. */
export function filmOf(libraryId: string | null | undefined, asset: Asset): Film | null {
  if (!libraryId || asset.sizeBytes === null || asset.modifiedAt === null || thumbnailKind(asset) !== "video") return null;
  return { libraryId, sizeBytes: asset.sizeBytes, modifiedAt: asset.modifiedAt };
}

/** How much of the film was watched, in percent; a place shows as at least 1. */
export function percentWatched(place: WatchPlace): number {
  return Math.max(1, Math.round((place.at / place.length) * 100));
}

export function filmKey({ libraryId, sizeBytes, modifiedAt }: Film): string {
  return [libraryId, sizeBytes, modifiedAt].join("\u0000");
}

const places = new Map<string, WatchPlace | null>();
/** Questions to native that aren't answered yet. */
const asking = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let saving: Promise<unknown> = Promise.resolve();

/** Calls `listener` whenever a film's place appears, changes or goes away. */
export function subscribePlaces(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setPlace(key: string, place: WatchPlace | null): void {
  const visible = Boolean(place ?? places.get(key));
  places.set(key, place);
  if (visible) for (const listener of [...listeners]) listener();
}

/** The place of this session, without asking native. */
export function knownPlace(film: Film): WatchPlace | null | undefined {
  return places.get(filmKey(film));
}

/** Failures are silent: the film then starts at its beginning. */
export async function loadPlace(film: Film): Promise<WatchPlace | null> {
  const key = filmKey(film);
  if (!places.has(key) && isTauri()) {
    let answer = asking.get(key);
    if (!answer) {
      const { libraryId, sizeBytes, modifiedAt } = film;
      answer = invoke<WatchPlace | null>("load_watch_place", { libraryId, sizeBytes, modifiedAt }).catch(() => null).then((saved) => {
        asking.delete(key);
        // A place noted meanwhile is newer.
        if (!places.has(key)) setPlace(key, saved ?? null);
      });
      asking.set(key, answer);
    }
    await answer;
  }
  return places.get(key) ?? null;
}

export function keepPlace(film: Film, place: WatchPlace | null): void {
  const before = knownPlace(film);
  if (before !== undefined && before?.at === place?.at && before?.length === place?.length) return;
  setPlace(filmKey(film), place);
  if (!isTauri()) return;
  const { libraryId, sizeBytes, modifiedAt } = film;
  // One after the other, so the last place is the one that stays.
  saving = saving.then(() => invoke("save_watch_place", { libraryId, sizeBytes, modifiedAt, place })).catch(() => {});
}

/** The details panel and the preview window can show the same film; the window comes and goes in front of the panel. */
export interface OpenPlayer {
  /** Another player opened in front of this one. */
  covered: () => void;
  /** The place of `film` was changed elsewhere: in the player in front, which closed, or by forgetting it. */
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

/** The film starts at its beginning next time. A paused player that shows it goes there now; one that plays saves a new place. */
export function forgetPlace(film: Film): void {
  keepPlace(film, null);
  for (const player of open) player.uncovered(film);
}

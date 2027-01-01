import type { SearchFilters } from "./types";

/** A folder that was open, with the filters it had. */
export interface FolderVisit { folder: string; filters: SearchFilters }

/** Where Back and Forward go; the nearest place comes last. Only in memory, and only for the open library. */
export interface FolderHistory { back: readonly FolderVisit[]; forward: readonly FolderVisit[] }

export const NO_HISTORY: FolderHistory = { back: [], forward: [] };
const LIMIT = 100;

/** Another folder is opened from `left`; what was ahead is dropped, as in a browser. */
export function visitFolder(history: FolderHistory, left: FolderVisit): FolderHistory {
  return { back: [...history.back, left].slice(-LIMIT), forward: [] };
}

/** One step back or forward from `current`, past folders that are gone. Null when there is nowhere to go. */
export function stepHistory(history: FolderHistory, direction: "back" | "forward", current: FolderVisit, exists: (folder: string) => boolean): { history: FolderHistory; visit: FolderVisit } | null {
  const places = history[direction];
  let index = places.length - 1;
  while (index >= 0 && (places[index]!.folder === current.folder || !exists(places[index]!.folder))) index -= 1;
  if (index < 0) return null;
  const rest = places.slice(0, index);
  const visit = places[index]!;
  return direction === "back"
    ? { visit, history: { back: rest, forward: [...history.forward, current] } }
    : { visit, history: { back: [...history.back, current], forward: rest } };
}

/** The same places after folders were renamed or moved. */
export function followHistory(history: FolderHistory, follow: (folder: string) => string): FolderHistory {
  const all = (places: readonly FolderVisit[]) => places.map((place) => ({ ...place, folder: follow(place.folder) }));
  return { back: all(history.back), forward: all(history.forward) };
}

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { filmKey, knownPlace, loadPlace, subscribePlaces, type Film, type WatchPlace } from "./watchPlace";

/** Where `film` was stopped, asked for once and followed while the calling component is mounted. */
export function useWatchPlace(film: Film | null): WatchPlace | null {
  const key = film && filmKey(film);
  // The key names everything a film is known by.
  const getSnapshot = useCallback(() => (film && knownPlace(film)) ?? null, [key]);
  useEffect(() => { if (film) void loadPlace(film); }, [key]);
  return useSyncExternalStore(subscribePlaces, getSnapshot);
}

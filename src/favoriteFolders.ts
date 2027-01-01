import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { compareText } from "./catalog";
import { followMoves } from "./folderBrowse";

/** Favorite folders by library ID (docs/design/favorite-folders.md). Mirrors native `Favorites`, pinned by fixtures/favorite-folders.json. */
export type FavoriteFolders = Record<string, string[]>;

const NONE: readonly string[] = [];
let current: FavoriteFolders = {};
/** Why they can't be read; nothing is saved then, so the file keeps what it has. */
let unreadable: string | null = null;
const listeners = new Set<() => void>();

const reasonOf = (error: unknown) => typeof error === "string" ? error : error instanceof Error ? error.message : "The favorite folders could not be saved";

function show(next: FavoriteFolders): void {
  current = next;
  for (const listener of listeners) listener();
}

const reading: Promise<void> = isTauri()
  ? Promise.resolve(invoke<FavoriteFolders>("load_favorite_folders")).then((saved) => show(saved ?? {})).catch((error: unknown) => { unreadable = reasonOf(error); })
  : Promise.resolve();
/** One change after the other, each from what the one before left. */
let changing: Promise<unknown> = reading;

/** Saves what `change` makes of the favorites, and answers why that failed, or null. The page shows only what is saved. */
function update(change: (now: FavoriteFolders) => FavoriteFolders): Promise<string | null> {
  const done = changing.then(async () => {
    if (unreadable !== null) return unreadable;
    const next = change(current);
    if (next === current) return null;
    try {
      if (isTauri()) await invoke("save_favorite_folders", { folders: next });
      show(next);
      return null;
    } catch (error) {
      return reasonOf(error);
    }
  });
  changing = done;
  return done;
}

const withFolders = (now: FavoriteFolders, libraryId: string, folders: string[]): FavoriteFolders => {
  const { [libraryId]: _, ...others } = now;
  return folders.length === 0 ? others : { ...others, [libraryId]: folders };
};

/** Adds or removes a folder. */
export function setFavorite(libraryId: string, folder: string, favorite: boolean): Promise<string | null> {
  return update((now) => {
    const folders = now[libraryId] ?? [];
    if (folders.includes(folder) === favorite) return now;
    return withFolders(now, libraryId, favorite ? [...folders, folder].sort(compareText) : folders.filter((path) => path !== folder));
  });
}

/** Folders that the app just renamed or moved stay favorites. */
export function followFavorites(libraryId: string, moves: readonly { from: string; to: string }[]): Promise<string | null> {
  return update((now) => {
    const folders = now[libraryId] ?? [];
    const next = [...new Set(folders.map((path) => followMoves(path, moves)))];
    return next.every((path, index) => path === folders[index]) ? now : withFolders(now, libraryId, next.sort(compareText));
  });
}

/** Forgets libraries that were removed. */
export function keepFavoritesOf(libraryIds: readonly string[]): Promise<string | null> {
  return update((now) => {
    const kept = Object.entries(now).filter(([id]) => libraryIds.includes(id));
    return kept.length < Object.keys(now).length ? Object.fromEntries(kept) : now;
  });
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The favorite folders of a library, sorted by path. */
export function useFavorites(libraryId: string | null): readonly string[] {
  return useSyncExternalStore(subscribe, () => (libraryId === null ? undefined : current[libraryId]) ?? NONE);
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Names for the sidebar. Folders with the same name also show the folder they are in. */
export function favoriteLabels(folders: readonly string[]): { path: string; name: string; within: string }[] {
  const counts = new Map<string, number>();
  for (const path of folders) counts.set(nameOf(path), (counts.get(nameOf(path)) ?? 0) + 1);
  return folders
    .map((path) => ({ path, name: nameOf(path), within: counts.get(nameOf(path))! > 1 ? nameOf(path.slice(0, Math.max(0, path.lastIndexOf("/")))) || "library folder" : "" }))
    .sort((a, b) => compareText(a.name, b.name) || compareText(a.path, b.path));
}

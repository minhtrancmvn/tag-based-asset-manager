import { compareText } from "./catalog";
import { followMoves } from "./folderBrowse";
import { keptByLibrary } from "./keptByLibrary";

/** Favorite folders by library ID (docs/design/favorite-folders.md). Mirrors native `Favorites`, pinned by fixtures/favorite-folders.json. */
const kept = keptByLibrary<string[]>({ load: "load_favorite_folders", save: "save_favorite_folders", argument: "folders", failed: "The favorite folders could not be saved" });

const NONE: readonly string[] = [];

const orNone = (folders: string[]) => folders.length === 0 ? null : folders;

/** Adds or removes a folder. Answers why it could not be saved, or null. */
export function setFavorite(libraryId: string, folder: string, favorite: boolean): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    const folders = now ?? [];
    if (folders.includes(folder) === favorite) return now;
    return orNone(favorite ? [...folders, folder].sort(compareText) : folders.filter((path) => path !== folder));
  });
}

/** Adds or removes several folders in one save. Counts only those that were not as wanted already. */
async function changeFavorites(libraryId: string, next: (now: readonly string[]) => string[]): Promise<{ done: number; error: string | null }> {
  let done = 0;
  const error = await kept.change(libraryId, (now = []) => {
    const folders = next(now);
    done = Math.abs(folders.length - now.length);
    return done === 0 ? now : orNone(folders);
  });
  return { done: error === null ? done : 0, error };
}

export const addFavorites = (libraryId: string, folders: readonly string[]) => changeFavorites(libraryId, (now) => [...new Set([...now, ...folders])].sort(compareText));
export const removeFavorites = (libraryId: string, folders: readonly string[]) => changeFavorites(libraryId, (now) => now.filter((path) => !folders.includes(path)));

/** Folders that the app just renamed or moved stay favorites. */
export function followFavorites(libraryId: string, moves: readonly { from: string; to: string }[]): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    if (!now) return now;
    const next = [...new Set(now.map((path) => followMoves(path, moves)))];
    return next.every((path, index) => path === now[index]) ? now : next.sort(compareText);
  });
}

/** Forgets libraries that were removed. */
export const keepFavoritesOf = kept.keepOnly;

/** The favorite folders of a library, sorted by path. */
export function useFavorites(libraryId: string | null): readonly string[] {
  return kept.useLibrary(libraryId) ?? NONE;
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

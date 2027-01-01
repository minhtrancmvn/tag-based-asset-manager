import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * The folder each library was left in, by library ID (docs/design/quality-of-life.md). Mirrors native `Folders`, pinned
 * by fixtures/last-folders.json. The library folder itself has no entry.
 */
export type LastFolders = Record<string, string>;

let current: LastFolders = {};
let saving: Promise<unknown> = Promise.resolve();

function save(next: LastFolders): void {
  current = next;
  if (!isTauri()) return;
  // One after the other, so the last folder is the one that stays. A failed save is silent, as for the layout.
  saving = saving.then(() => invoke("save_last_folders", { folders: next })).catch(() => {});
}

const reading: Promise<void> = isTauri()
  ? Promise.resolve(invoke<LastFolders | null>("load_last_folders")).then((saved) => { current = { ...saved, ...current }; }).catch(() => {})
  : Promise.resolve();

/** The folder to open a library in, once it is known what the last start remembered; empty for the library folder. */
export async function lastFolder(libraryId: string): Promise<string> {
  await reading;
  return current[libraryId] ?? "";
}

export function rememberFolder(libraryId: string, folder: string): void {
  void reading.then(() => {
    if ((current[libraryId] ?? "") === folder) return;
    const { [libraryId]: _, ...others } = current;
    save(folder === "" ? others : { ...others, [libraryId]: folder });
  });
}

/** Forgets libraries that were removed. */
export function keepFoldersOf(libraryIds: readonly string[]): void {
  void reading.then(() => {
    const kept = Object.entries(current).filter(([id]) => libraryIds.includes(id));
    if (kept.length < Object.keys(current).length) save(Object.fromEntries(kept));
  });
}

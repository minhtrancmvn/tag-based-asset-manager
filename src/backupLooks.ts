import { addFavorites, removeFavorites } from "./favoriteFolders";
import { plural } from "./plural";
import { isTagColor, replaceTagColors, type TagColorChange, type TagColors } from "./tagColors";
import type { BackupLooks } from "./types";

/** Tag colors and favorite folders of a backup, compared with those of now (docs/design/backup-looks.md). */
export interface LooksPlan {
  newColors: TagColorChange[];
  /** Tags that have another color already. Only Replace changes them. */
  differing: TagColorChange[];
  newFavorites: string[];
  /** The same already. */
  upToDate: number;
  /** Tags whose color this version doesn't know. */
  unknownColors: string[];
  /** Favorites of the backup that are not in this library. */
  absentFolders: string[];
}

/** What an import gives, and what its Undo takes back. */
export interface LooksChange { colors: TagColorChange[]; folders: string[] }

/** What was done. With `left`, something waits because an earlier step or a save failed; `error` says why a save did. */
export interface LooksDone { colors: number; folders: number; left: boolean; error: string | null }

export const NO_LOOKS: LooksChange = { colors: [], folders: [] };
export const NO_LOOKS_DONE: LooksDone = { colors: 0, folders: 0, left: false, error: null };

export function planLooks(backup: BackupLooks, colors: TagColors, favorites: readonly string[], folderExists: (folder: string) => boolean): LooksPlan {
  const plan: LooksPlan = { newColors: [], differing: [], newFavorites: [], upToDate: 0, unknownColors: [], absentFolders: [] };
  const now = new Map(Object.entries(colors));
  for (const [tag, after] of new Map(Object.entries(backup.tagColors).map(([tag, color]) => [tag.trim().toLowerCase(), color]))) {
    const before = now.get(tag) ?? null;
    if (!tag || !isTagColor(after)) plan.unknownColors.push(tag);
    else if (before === after) plan.upToDate += 1;
    else (before === null ? plan.newColors : plan.differing).push({ tag, before, after });
  }
  for (const folder of new Set(backup.favoriteFolders)) {
    if (favorites.includes(folder)) plan.upToDate += 1;
    else if (folder === "" || !folderExists(folder)) plan.absentFolders.push(folder);
    else plan.newFavorites.push(folder);
  }
  return plan;
}

/** What one mode would change. */
export const looksChange = (plan: LooksPlan, replace: boolean): LooksChange => ({ colors: replace ? [...plan.newColors, ...plan.differing] : plan.newColors, folders: plan.newFavorites });

export const hasLooks = ({ colors, folders }: LooksChange): boolean => colors.length + folders.length > 0;

/** Colors and favorites in words, without those that are zero. */
export const looksParts = (colors: number, folders: number): string[] => [
  ...(colors > 0 ? [plural(colors, "tag color")] : []),
  ...(folders > 0 ? [plural(folders, "favorite folder")] : []),
];

/** Saves the change, or takes it back. What was changed since then stays and isn't counted. */
export async function saveLooks(libraryId: string, { colors, folders }: LooksChange, back = false): Promise<LooksDone> {
  const colored = await replaceTagColors(libraryId, back ? colors.map(({ tag, before, after }) => ({ tag, before: after, after: before })) : colors);
  const listed = await (back ? removeFavorites : addFavorites)(libraryId, folders);
  const error = colored.error ?? listed.error;
  return { colors: colored.done, folders: listed.done, left: error !== null, error };
}

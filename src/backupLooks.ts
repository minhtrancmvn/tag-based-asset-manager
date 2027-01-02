import { addFavorites, removeFavorites } from "./favoriteFolders";
import { plural } from "./plural";
import { addSingleGroups, removeSingleGroups } from "./singleGroups";
import { isTagColor, replaceTagColors, type TagColorChange, type TagColors } from "./tagColors";
import type { BackupLooks } from "./types";

/** Tag colors, favorite folders and groups with one tag per item of a backup, compared with those of now (docs/design/backup-looks.md). */
export interface LooksPlan {
  newColors: TagColorChange[];
  /** Tags that have another color already. Only Replace changes them. */
  differing: TagColorChange[];
  newFavorites: string[];
  /** Groups that get one tag per item, written `status:`. */
  newGroups: string[];
  /** The same already. */
  upToDate: number;
  /** Tags whose color this version doesn't know. */
  unknownColors: string[];
  /** Favorites of the backup that are not in this library. */
  absentFolders: string[];
}

/** What an import gives, and what its Undo takes back. */
export interface LooksChange { colors: TagColorChange[]; folders: string[]; groups: string[] }

/** What was done. With `left`, something waits because an earlier step or a save failed; `error` says why a save did. */
export interface LooksDone { colors: number; folders: number; groups: number; left: boolean; error: string | null }

export const NO_LOOKS: LooksChange = { colors: [], folders: [], groups: [] };
export const NO_LOOKS_DONE: LooksDone = { colors: 0, folders: 0, groups: 0, left: false, error: null };

export function planLooks(backup: BackupLooks, colors: TagColors, favorites: readonly string[], singles: readonly string[], folderExists: (folder: string) => boolean): LooksPlan {
  const plan: LooksPlan = { newColors: [], differing: [], newFavorites: [], newGroups: [], upToDate: 0, unknownColors: [], absentFolders: [] };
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
  // Anything else than a group would never do anything.
  for (const group of new Set(backup.singleGroups.map((text) => text.trim().toLowerCase()).filter((text) => text.indexOf(":") === text.length - 1 && text.length > 1))) {
    if (singles.includes(group)) plan.upToDate += 1;
    else plan.newGroups.push(group);
  }
  return plan;
}

/** What one mode would change. */
export const looksChange = (plan: LooksPlan, replace: boolean): LooksChange => ({ colors: replace ? [...plan.newColors, ...plan.differing] : plan.newColors, folders: plan.newFavorites, groups: plan.newGroups });

export const hasLooks = ({ colors, folders, groups }: LooksChange): boolean => colors.length + folders.length + groups.length > 0;

/** All three in words, without those that are zero. */
export const looksParts = ({ colors, folders, groups }: Pick<LooksDone, "colors" | "folders" | "groups">): string[] => [
  ...(colors > 0 ? [plural(colors, "tag color")] : []),
  ...(folders > 0 ? [plural(folders, "favorite folder")] : []),
  ...(groups > 0 ? [plural(groups, "group with one tag per item", "groups with one tag per item")] : []),
];

/** Saves the change, or takes it back. What was changed since then stays and isn't counted. */
export async function saveLooks(libraryId: string, { colors, folders, groups }: LooksChange, back = false): Promise<LooksDone> {
  const colored = await replaceTagColors(libraryId, back ? colors.map(({ tag, before, after }) => ({ tag, before: after, after: before })) : colors);
  const listed = await (back ? removeFavorites : addFavorites)(libraryId, folders);
  const single = await (back ? removeSingleGroups : addSingleGroups)(libraryId, groups);
  const error = colored.error ?? listed.error ?? single.error;
  return { colors: colored.done, folders: listed.done, groups: single.done, left: error !== null, error };
}

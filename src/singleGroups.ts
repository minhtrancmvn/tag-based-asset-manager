import { createContext, useContext } from "react";
import { keptByLibrary } from "./keptByLibrary";
import type { TagChangeRequest } from "./tagUndo";
import type { RenameMapping } from "./tagRename";

/** Tag groups of which an item has one tag at most, each written `status:` (docs/design/single-groups.md). By library; mirrors native `SingleGroups`, pinned by fixtures/single-groups.json. */
const kept = keptByLibrary<string[]>({ load: "load_single_groups", save: "save_single_groups", argument: "groups", failed: "The setting of the tag group could not be saved" });

const NONE: readonly string[] = [];

const normalized = (tag: string) => tag.trim().toLowerCase();

/** The tag's group written `status:`, when an item has only one tag of it; else null. */
export function singleGroupOf(singles: readonly string[], tag: string): string | null {
  const colon = tag.indexOf(":");
  const group = `${tag.slice(0, Math.max(0, colon)).trim().toLowerCase()}:`;
  return colon > 0 && singles.includes(group) ? group : null;
}

/** Of several tags of such a group only the last stays. */
export function oneOfEach(singles: readonly string[], tags: readonly string[]): string[] {
  const last = new Map(tags.map((tag) => [singleGroupOf(singles, tag), tag]));
  return tags.filter((tag) => { const group = singleGroupOf(singles, tag); return group === null || last.get(group) === tag; });
}

/** The tags of these items that have to go when they get `added`. All get them, so the list holds for each. */
export function replacedTags(singles: readonly string[], items: readonly { tags: readonly string[] }[], added: readonly string[]): string[] {
  const groups = new Set(added.map((tag) => singleGroupOf(singles, tag)));
  groups.delete(null);
  if (groups.size === 0) return [];
  const stay = new Set(added.map(normalized));
  return [...new Set(items.flatMap((item) => item.tags.map(normalized)))].filter((tag) => groups.has(singleGroupOf(singles, tag)) && !stay.has(tag));
}

/** The same for changes that differ from item to item. */
export function withReplaced(singles: readonly string[], changes: readonly TagChangeRequest[]): TagChangeRequest[] {
  return changes.map(({ asset, addTags, removeTags }) => {
    const added = oneOfEach(singles, addTags);
    return { asset, addTags: added, removeTags: [...new Set([...removeTags, ...replacedTags(singles, [asset], added)])] };
  });
}

/** Answers why it could not be saved, or null. */
export function setSingleGroup(libraryId: string, group: string, single: boolean): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    const groups = now ?? [];
    if (groups.includes(group) === single) return now;
    const next = single ? [...groups, group].sort() : groups.filter((other) => other !== group);
    return next.length === 0 ? null : next;
  });
}

/** Turns it on or off for several groups in one save. Counts only those that were not as wanted already. */
async function changeGroups(libraryId: string, next: (now: readonly string[]) => string[]): Promise<{ done: number; error: string | null }> {
  let done = 0;
  const error = await kept.change(libraryId, (now = []) => {
    const groups = next(now);
    done = Math.abs(groups.length - now.length);
    return done === 0 ? now : groups.length === 0 ? null : groups;
  });
  return { done: error === null ? done : 0, error };
}

export const addSingleGroups = (libraryId: string, groups: readonly string[]) => changeGroups(libraryId, (now) => [...new Set([...now, ...groups])].sort());
export const removeSingleGroups = (libraryId: string, groups: readonly string[]) => changeGroups(libraryId, (now) => now.filter((group) => !groups.includes(group)));

/** A renamed group stays one of these. The old name does too, for Undo. */
export async function followGroupRename(libraryId: string, mapping: RenameMapping): Promise<string | null> {
  if (mapping.mode !== "prefix") return null;
  return kept.change(libraryId, (now) => now?.includes(`${mapping.source}:`) && !now.includes(`${mapping.destination}:`) ? [...now, `${mapping.destination}:`].sort() : now);
}

/** Forgets libraries that were removed. */
export const keepSingleGroupsOf = kept.keepOnly;

export const useSingleGroups = (libraryId: string | null): readonly string[] => kept.useLibrary(libraryId) ?? NONE;

/** Those of the open library, for the dialogs that add tags. */
export const SingleGroupsContext = createContext<readonly string[]>(NONE);
export const useSingleGroupsHere = () => useContext(SingleGroupsContext);

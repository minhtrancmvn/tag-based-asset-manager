import { compareText } from "./catalog";
import { keptByLibrary } from "./keptByLibrary";
import type { RenameMapping } from "./tagRename";
import type { Asset, SortDirection } from "./types";

/** More would make every column too narrow to read. */
export const MAX_GROUP_COLUMNS = 4;

/** Tag groups with a column of their own, each written `status:`, in the order they were chosen (docs/design/group-columns.md). By library; mirrors native, pinned by fixtures/group-columns.json. */
const kept = keptByLibrary<string[]>({ load: "load_group_columns", save: "save_group_columns", argument: "groups", failed: "The column could not be saved" });

const NONE: readonly string[] = [];

/** Answers why it could not be saved, or null. */
export function setGroupColumn(libraryId: string, group: string, shown: boolean): Promise<string | null> {
  return kept.change(libraryId, (now) => {
    const groups = now ?? [];
    if (groups.includes(group) === shown || shown && groups.length >= MAX_GROUP_COLUMNS) return now;
    const next = shown ? [...groups, group] : groups.filter((other) => other !== group);
    return next.length === 0 ? null : next;
  });
}

/** The column goes on with a renamed group. */
export function followColumnRename(libraryId: string, { mode, source, destination }: RenameMapping): Promise<string | null> {
  const [from, to] = [`${source.trim().toLowerCase()}:`, `${destination.trim().toLowerCase()}:`];
  return kept.change(libraryId, (now) => mode === "prefix" && now?.includes(from) ? [...new Set(now.map((group) => group === from ? to : group))] : now);
}

/** Forgets libraries that were removed. */
export const keepGroupColumnsOf = kept.keepOnly;

export const useGroupColumns = (libraryId: string | null): readonly string[] => kept.useLibrary(libraryId) ?? NONE;

/** What an item has of a group, without the group's name. */
export function groupValues(asset: Pick<Asset, "tags">, group: string): string[] {
  const values = asset.tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag.startsWith(group) && tag.length > group.length).map((tag) => tag.slice(group.length).trim());
  return [...new Set(values)].sort(compareText);
}

/** Folders first, as always. Items without a value come last in both directions, and equal ones go by name. */
export function sortByGroup(assets: readonly Asset[], group: string, direction: SortDirection): Asset[] {
  const values = new Map(assets.map((asset) => [asset, groupValues(asset, group).join(", ")]));
  return [...assets].sort((a, b) => {
    const [first, second] = [values.get(a)!, values.get(b)!];
    return Number(a.kind !== "folder") - Number(b.kind !== "folder")
      || Number(first === "") - Number(second === "")
      || (direction === "asc" ? compareText(first, second) : compareText(second, first))
      || compareText(a.name, b.name);
  });
}

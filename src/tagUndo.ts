import type { Asset, BulkTagResult } from "./types";

/** A finished tag edit that can be taken back: the latest one, only in memory (docs/design/undo-tags.md). */
export interface TagUndo {
  kind: "tags";
  /** The items that changed, what must still be true of them, and what the edit did to each. */
  items: { id: string; name: string; kind: Asset["kind"]; metadataId: string | null; added: string[]; removed: string[] }[];
  /** Said once it is undone. */
  doneText: string;
}

/** One item and the tags to add to it and remove from it. */
export interface TagChangeRequest {
  asset: Asset;
  addTags: string[];
  removeTags: string[];
}

const normalized = (tags: readonly string[]) => new Set(tags.map((tag) => tag.trim().toLowerCase()));
const without = (tags: Set<string>, others: Set<string>) => [...tags].filter((tag) => !others.has(tag));

/** What to say, and to remember, after a tag edit; null when no item changed. `before` may hold more items than `after`. */
export function tagNotice(before: readonly Asset[], after: readonly Asset[]): { text: string; undo: TagUndo } | null {
  const old = new Map(before.map((asset) => [asset.id, normalized(asset.tags)]));
  const items = after.flatMap((asset) => {
    const had = old.get(asset.id);
    if (!had) return [];
    const has = normalized(asset.tags);
    const added = without(has, had);
    const removed = without(had, has);
    return added.length + removed.length > 0 ? [{ id: asset.id, name: asset.name, kind: asset.kind, metadataId: asset.metadataId ?? null, added, removed }] : [];
  });
  if (items.length === 0) return null;
  const added = new Set(items.flatMap((item) => item.added));
  const removed = new Set(items.flatMap((item) => item.removed));
  const where = items.length === 1 ? items[0]!.name : `${items.length} items`;
  const what = (tags: Set<string>) => tags.size === 1 ? [...tags][0]! : `${tags.size} tags`;
  const swapped = added.size === 1 && removed.size === 1 && items.every((item) => item.added.length === 1 && item.removed.length === 1);
  const [verb, rest] = swapped ? ["Replaced", `${what(removed)} with ${what(added)} on ${where}`]
    : added.size > 0 && removed.size > 0 ? ["Changed", `the tags of ${where}`]
    : added.size > 0 ? ["Added", `${what(added)} to ${where}`]
    : ["Removed", `${what(removed)} from ${where}`];
  return { text: `${verb} ${rest}`, undo: { kind: "tags", items, doneText: `Undone: ${verb!.toLowerCase()} ${rest}` } };
}

/** What to change on each item to take the edit back, without what is already back, or why that isn't safe any more. */
export function planTagUndo(undo: TagUndo, assetsById: ReadonlyMap<string, Asset>): { changes: TagChangeRequest[] } | { problem: string } {
  const changes: TagChangeRequest[] = [];
  for (const item of undo.items) {
    const asset = assetsById.get(item.id);
    if (!asset || asset.status === "missing") return { problem: `“${item.name}” is no longer where it was.` };
    if (asset.metadataState === "blocked" || !asset.metadataRevision) return { problem: `“${item.name}” has a metadata problem. Fix it first.` };
    if (asset.kind !== item.kind || (item.metadataId !== null && asset.metadataId !== item.metadataId)) return { problem: `Another item is now in the place of “${item.name}”.` };
    const has = normalized(asset.tags);
    const addTags = item.removed.filter((tag) => !has.has(tag));
    const removeTags = item.added.filter((tag) => has.has(tag));
    if (addTags.length + removeTags.length > 0) changes.push({ asset, addTags, removeTags });
  }
  return { changes };
}

/** What is left to undo after `result` stopped halfway: the items that were asked for but not changed back. */
export function remainingTagUndo(undo: TagUndo, changes: readonly TagChangeRequest[], result: BulkTagResult): TagUndo | null {
  const left = new Set(changes.map(({ asset }) => asset.id));
  for (const asset of result.assets) left.delete(asset.id);
  const items = undo.items.filter((item) => left.has(item.id));
  return items.length > 0 ? { ...undo, items } : null;
}

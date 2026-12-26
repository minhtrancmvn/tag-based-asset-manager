import { normalizeTagName } from "./tagRename";
import type { RenameMapping } from "./tagRename";
import type { TagChangeRequest } from "./tagUndo";
import type { Asset, BulkTagResult, SearchFilters } from "./types";

/** A saved search the rename rewrote. */
export interface RenamedSearch {
  id: string;
  name: string;
  before: SearchFilters;
  after: SearchFilters;
}

/** What one tag rename wrote, also one that stopped halfway. */
export interface RenameChange {
  mapping: RenameMapping;
  /** The rows from before the rename; may hold more items than `after`. */
  before: readonly Asset[];
  after: readonly Asset[];
  searches: RenamedSearch[];
  /** The current filter's query, if the rename rewrote it. */
  query: { before: string; after: string } | null;
  /** `moved`: the pin went to the new name. `merged`: both names were pinned, so the old one lost its pin. */
  pin: "moved" | "merged" | null;
}

interface RenamedItem {
  id: string;
  name: string;
  relativePath: string;
  kind: Asset["kind"];
  metadataId: string | null;
  added: string[];
  removed: string[];
}

/** A finished tag rename that can be taken back: the latest one, only in memory (docs/design/undo-rename-tag.md). */
export interface RenameUndo {
  kind: "tag-rename";
  mapping: RenameMapping;
  /** Names the whole rename, such as "renamed todo to open on 312 items". */
  what: string;
  /** How many items the rename changed; `items` holds only those not taken back yet. */
  total: number;
  items: RenamedItem[];
  searches: RenamedSearch[];
  query: RenameChange["query"];
  pin: RenameChange["pin"];
}

/** An item that Undo leaves as it is, and why. */
export interface LeftOut {
  id: string;
  relativePath: string;
  reason: string;
}

export interface RenameUndoPlan {
  changes: TagChangeRequest[];
  leftOut: LeftOut[];
}

const normalized = (tags: readonly string[]) => new Set(tags.map(normalizeTagName).filter((tag) => tag !== ""));

function renamedItems({ before, after }: RenameChange): RenamedItem[] {
  const old = new Map(before.map((asset) => [asset.id, normalized(asset.tags)]));
  return after.flatMap((asset) => {
    const had = old.get(asset.id);
    if (!had) return [];
    const has = normalized(asset.tags);
    const added = [...has].filter((tag) => !had.has(tag));
    const removed = [...had].filter((tag) => !has.has(tag));
    if (added.length + removed.length === 0) return [];
    return [{ id: asset.id, name: asset.name, relativePath: asset.relativePath, kind: asset.kind, metadataId: asset.metadataId ?? null, added, removed }];
  });
}

function describe({ mode, source, destination }: RenameMapping, count: number, items: readonly { name: string }[], searches: number): string {
  const names = mode === "prefix" ? `${source}: to ${destination}:` : `${source} to ${destination}`;
  if (count === 1) return `renamed ${names} on ${items[0]?.name ?? "1 item"}`;
  if (count > 1) return `renamed ${names} on ${count} items`;
  return `renamed ${names} in ${searches} saved ${searches === 1 ? "search" : "searches"}`;
}

const sameMapping = (left: RenameMapping, right: RenameMapping) => left.mode === right.mode && left.source === right.source && left.destination === right.destination;

/**
 * What to say, and to remember, after a tag rename; null when it changed no item and no search. `finishes` says that an
 * earlier part of the same rename stopped halfway: its undo, if it is still on offer in `current`, gets this part too,
 * and otherwise there is none, because it could only take back a part.
 */
export function renameTagNotice(change: RenameChange, finishes: boolean, current: { kind: string } | null | undefined): { text: string; undo: RenameUndo | null } | null {
  const items = renamedItems(change);
  if (items.length === 0 && change.searches.length === 0) return null;
  const notice = (all: RenamedItem[], searches: RenamedSearch[], earlier: RenameUndo | null) => {
    const what = describe(change.mapping, all.length, all, searches.length);
    const undo: RenameUndo = { kind: "tag-rename", mapping: change.mapping, what, total: all.length, items: all, searches, query: change.query ?? earlier?.query ?? null, pin: change.pin ?? earlier?.pin ?? null };
    return { text: what[0]!.toUpperCase() + what.slice(1), undo };
  };
  if (!finishes) return notice(items, change.searches, null);
  const earlier = current?.kind === "tag-rename" ? current as RenameUndo : null;
  if (!earlier || !sameMapping(earlier.mapping, change.mapping)) return { ...notice(items, change.searches, null), undo: null };
  const again = new Set(items.map((item) => item.id));
  return notice([...earlier.items.filter((item) => !again.has(item.id)), ...items], [...earlier.searches, ...change.searches], earlier);
}

/** What to change on each item to take the rename back, without what is already back, and the items to leave as they are. */
export function planRenameUndo(undo: RenameUndo, assetsById: ReadonlyMap<string, Asset>): RenameUndoPlan | { problem: string } {
  const changes: TagChangeRequest[] = [];
  const leftOut: LeftOut[] = [];
  for (const item of undo.items) {
    const asset = assetsById.get(item.id);
    const leave = (reason: string) => { leftOut.push({ id: item.id, relativePath: item.relativePath, reason }); };
    if (!asset || asset.status === "missing") { leave("No longer there"); continue; }
    if (asset.metadataState === "blocked" || !asset.metadataRevision) { leave("Has a metadata problem"); continue; }
    if (asset.kind !== item.kind || (item.metadataId !== null && asset.metadataId !== item.metadataId)) { leave("Another item is now in its place"); continue; }
    const has = normalized(asset.tags);
    const addTags = item.removed.filter((tag) => !has.has(tag));
    const removeTags = item.added.filter((tag) => has.has(tag));
    if (addTags.length + removeTags.length > 0) changes.push({ asset, addTags, removeTags });
  }
  // With no item to take back, the searches would go back to a name that nothing has.
  if (undo.total > 0 && leftOut.length === undo.total) {
    return { problem: "None of the renamed items can be changed back. They are no longer there, were replaced, or have a metadata problem." };
  }
  return { changes, leftOut };
}

/** The undo without the items that the plan leaves as they are. */
export function withoutLeftOut(undo: RenameUndo, leftOut: readonly LeftOut[]): RenameUndo {
  if (leftOut.length === 0) return undo;
  const ids = new Set(leftOut.map((item) => item.id));
  const items = undo.items.filter((item) => !ids.has(item.id));
  const total = undo.total - leftOut.length;
  return { ...undo, items, total, what: describe(undo.mapping, total, items, undo.searches.length) };
}

/** What is left to undo after the tags of only some items went back. */
export function remainingRenameItems(undo: RenameUndo, changes: readonly TagChangeRequest[], result: BulkTagResult): RenameUndo {
  const left = new Set(changes.map(({ asset }) => asset.id));
  for (const asset of result.assets) left.delete(asset.id);
  return { ...undo, items: undo.items.filter((item) => left.has(item.id)) };
}

export const sameFilters = (left: SearchFilters, right: SearchFilters): boolean => (
  left.query === right.query && left.view === right.view && left.matchMode === right.matchMode && left.kind === right.kind
);

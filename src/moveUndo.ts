import { nameProblem, splitName } from "./assetName";
import { parentFolder } from "./folderBrowse";
import type { Asset, AssetMoveResult } from "./types";

/** A finished rename or move that can be taken back: the latest one, only in memory (docs/design/undo-move.md). */
export interface MoveUndo {
  kind: "rename" | "move";
  /** Where the items are now, and what must still be true of them. */
  items: { id: string; name: string; kind: Asset["kind"]; metadataId: string | null }[];
  /** The old folder's path (`.` is the library folder), or for a rename the old name without its extension. */
  backTo: string;
  /** Said once it is undone. */
  doneText: string;
}

/** The line below the list. Without `undo` it only says what happened. */
export interface MoveNotice {
  text: string;
  undo: MoveUndo | null;
}

export type UndoPlan =
  | { targets: Asset[]; folder: Asset | null }
  | { problem: string };

const count = (items: readonly { name: string }[]) => items.length === 1 ? items[0]!.name : `${items.length} items`;
const folderName = (path: string, libraryName: string) => path === "." ? libraryName : path;

/** What to say, and to remember, after a rename or move; null when it can't be taken back in one step. */
export function moveNotice(kind: MoveUndo["kind"], targets: readonly Asset[], result: AssetMoveResult, libraryName: string): MoveNotice | null {
  const first = result.moved[0];
  // Tags that didn't go along would make the way back refuse or lose them from view.
  if (!first || result.leftElsewhere.length > 0 || result.oldEntriesLeft) return null;
  const byId = new Map(targets.map((asset) => [asset.id, asset]));
  const items = result.moved.flatMap((moved) => {
    const asset = byId.get(moved.assetId);
    return asset ? [{ id: moved.newId, name: moved.to.slice(moved.to.lastIndexOf("/") + 1), kind: asset.kind, metadataId: asset.metadataId ?? null }] : [];
  });
  if (items.length !== result.moved.length) return null;
  if (kind === "rename") {
    const old = byId.get(first.assetId)!;
    if (nameProblem(old.name)) return null;
    return {
      text: `Renamed ${old.name} to ${items[0]!.name}`,
      undo: { kind, items, backTo: splitName(old).stem, doneText: `Renamed ${items[0]!.name} back to ${old.name}` },
    };
  }
  const from = parentFolder(first.from) || ".";
  if (result.moved.some((moved) => (parentFolder(moved.from) || ".") !== from)) return null;
  return {
    text: `Moved ${count(items)} to ${folderName(parentFolder(first.to) || ".", libraryName)}`,
    undo: { kind, items, backTo: from, doneText: `Moved ${count(items)} back to ${folderName(from, libraryName)}` },
  };
}

/** The rows to send back, or why that isn't safe any more. Native checks the disk afterwards. */
export function planUndo(undo: MoveUndo, assetsById: ReadonlyMap<string, Asset>): UndoPlan {
  const targets: Asset[] = [];
  for (const item of undo.items) {
    const row = assetsById.get(item.id);
    if (!row || row.status === "missing") return { problem: `“${item.name}” is no longer where it was put.` };
    if (row.metadataState === "blocked") return { problem: `“${item.name}” has a metadata problem. Fix it first.` };
    if (row.kind !== item.kind || (item.metadataId !== null && row.metadataId !== item.metadataId)) return { problem: `Another item is now in the place of “${item.name}”.` };
    targets.push(row);
  }
  if (undo.kind === "rename") return { targets, folder: null };
  const folder = assetsById.get(`path:${undo.backTo}`);
  if (!folder || folder.kind !== "folder" || folder.status === "missing") return { problem: `The folder “${undo.backTo}” is no longer in the library.` };
  return { targets, folder };
}

/** What is left to undo after `result`: the items that didn't go back, or null. */
export function remainingUndo(undo: MoveUndo, result: AssetMoveResult): MoveUndo | null {
  if (result.leftElsewhere.length > 0 || result.oldEntriesLeft) return null;
  const items = undo.items.filter((item) => result.notMoved.includes(item.id));
  return items.length > 0 ? { ...undo, items } : null;
}

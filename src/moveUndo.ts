import { nameProblem, splitName } from "./assetName";
import { parentFolder } from "./folderBrowse";
import type { TagUndo } from "./tagUndo";
import type { Asset, AssetMoveResult } from "./types";

/** A finished rename or move that can be taken back: the latest one, only in memory (docs/design/undo-move.md). */
export interface MoveUndo {
  kind: "rename" | "move";
  /** Where the items are now, and what must still be true of them. For a rename the first is the renamed item, and the others are its subtitles. */
  items: { id: string; name: string; kind: Asset["kind"]; metadataId: string | null }[];
  /** The old folder's path (`.` is the library folder), or for a rename the old name without its extension. */
  backTo: string;
  /** Said once it is undone. */
  doneText: string;
}

/** The line below the list about the latest rename, move or tag edit. Without `undo` it only says what happened. */
export interface UndoNotice {
  text: string;
  undo: MoveUndo | TagUndo | null;
}

export type UndoPlan =
  | { targets: Asset[]; folder: Asset | null }
  | { problem: string };

const count = (items: readonly { name: string }[]) => items.length === 1 ? items[0]!.name : `${items.length} items`;
const folderName = (path: string, libraryName: string) => path === "." ? libraryName : path;

/** What to say, and to remember, after a rename or move; null when it can't be taken back in one step. `subtitles` went along with a video in `targets`. */
export function moveNotice(kind: MoveUndo["kind"], targets: readonly Asset[], subtitles: readonly Asset[], result: AssetMoveResult, libraryName: string): { text: string; undo: MoveUndo } | null {
  const first = result.moved[0];
  // Tags that didn't go along would make the way back refuse or lose them from view.
  if (!first || result.leftElsewhere.length > 0 || result.oldEntriesLeft) return null;
  const byId = new Map([...targets, ...subtitles].map((asset) => [asset.id, asset]));
  const items = result.moved.flatMap((moved) => {
    const asset = byId.get(moved.assetId);
    return asset ? [{ id: moved.newId, name: moved.to.slice(moved.to.lastIndexOf("/") + 1), kind: asset.kind, metadataId: asset.metadataId ?? null }] : [];
  });
  if (items.length !== result.moved.length) return null;
  // One item is named, and its subtitles are only counted.
  const extra = result.moved.filter((moved) => subtitles.some((asset) => asset.id === moved.assetId)).length;
  const named = extra === 0 || items.length - extra !== 1 ? null : items[0]!.name;
  const along = extra === 0 || named === null ? "" : ` with ${extra} subtitle ${extra === 1 ? "file" : "files"}`;
  if (kind === "rename") {
    const old = byId.get(first.assetId)!;
    if (nameProblem(old.name)) return null;
    return {
      text: `Renamed ${old.name} to ${items[0]!.name}${along}`,
      undo: { kind, items, backTo: splitName(old).stem, doneText: `Renamed ${items[0]!.name} back to ${old.name}${along}` },
    };
  }
  const from = parentFolder(first.from) || ".";
  if (result.moved.some((moved) => (parentFolder(moved.from) || ".") !== from)) return null;
  return {
    text: `Moved ${named ?? count(items)} to ${folderName(parentFolder(first.to) || ".", libraryName)}${along}`,
    undo: { kind, items, backTo: from, doneText: `Moved ${named ?? count(items)} back to ${folderName(from, libraryName)}${along}` },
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
  // Subtitles get their name from the video, so they can't go back without it.
  if (undo.kind === "rename" && items[0] !== undo.items[0]) return null;
  return items.length > 0 ? { ...undo, items } : null;
}

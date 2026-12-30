import { isInsideFolder } from "./folderBrowse";
import type { AddedItem, Asset } from "./types";

/** Items just added from outside, which Undo puts in the Trash: the latest ones, only in memory (docs/design/drag-in.md). */
export interface AddUndo {
  kind: "added";
  items: { id: string; name: string; signature: string }[];
  /** Said once it is undone. */
  doneText: string;
}

const count = (items: readonly { name: string }[]) => items.length === 1 ? items[0]!.name : `${items.length} items`;

/** What an added item is and holds, so that Undo never deletes something that came or changed later. A folder's own time changes by itself. */
function signatureOf(item: Asset, assets: readonly Asset[]): string {
  const below = item.kind === "folder" ? assets.filter((asset) => isInsideFolder(asset.relativePath, item.relativePath)) : [];
  return JSON.stringify([item, ...below].map(({ id, kind, sizeBytes, modifiedAt }) => kind === "folder" ? [id] : [id, sizeBytes, modifiedAt]).sort((a, b) => String(a[0]) < String(b[0]) ? -1 : 1));
}

function withDoneText(items: AddUndo["items"]): AddUndo {
  return { kind: "added", items, doneText: `Moved ${count(items)} to Trash / Recycle Bin` };
}

/** What to say, and to remember, after adding. Without the new rows there is nothing to compare with later, so no undo. */
export function addedNotice(added: readonly AddedItem[], assets: readonly Asset[] | null, folderName: string): { text: string; undo: AddUndo | null } | null {
  if (added.length === 0) return null;
  const byId = new Map(assets?.map((asset) => [asset.id, asset]));
  const items = added.flatMap(({ id, name }) => { const row = byId.get(id); return row && assets ? [{ id, name, signature: signatureOf(row, assets) }] : []; });
  return { text: `Added ${count(added)} to ${folderName}`, undo: items.length === added.length ? withDoneText(items) : null };
}

/** The rows to delete, or why that isn't safe any more. */
export function planAddUndo(undo: AddUndo, assets: readonly Asset[]): { targets: Asset[] } | { problem: string } {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const targets: Asset[] = [];
  for (const { id, name, signature } of undo.items) {
    const row = byId.get(id);
    if (!row || row.status === "missing") return { problem: `“${name}” is no longer where it was added.` };
    if (row.metadataState === "blocked") return { problem: `“${name}” has a metadata problem. Fix it first.` };
    if (signatureOf(row, assets) !== signature) return { problem: `“${name}” has changed since it was added.` };
    targets.push(row);
  }
  return { targets };
}

/** What is left to undo once `moved` are in the Trash, or null. */
export function remainingAddUndo(undo: AddUndo, moved: readonly Asset[]): AddUndo | null {
  const gone = new Set(moved.map((asset) => asset.id));
  const items = undo.items.filter((item) => !gone.has(item.id));
  return items.length > 0 ? withDoneText(items) : null;
}

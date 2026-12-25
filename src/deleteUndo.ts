import type { Asset, UndoDeleteResult } from "./types";

/** An item a Delete moved. */
export interface DeletedItem {
  id: string;
  name: string;
  relativePath: string;
}

/** A finished Delete that can be taken back: the latest one, only in memory (docs/design/undo-delete.md). */
export interface DeleteUndo {
  kind: "delete";
  /** Native's name for it. Only native knows where the items are in the Trash. */
  undoId: string;
  items: DeletedItem[];
  /** Said once it is undone. */
  doneText: string;
}

/** What to say, and to remember, after a Delete; null when nothing was moved. Without `undoId` native can't bring every item back. */
export function deleteNotice(moved: readonly Asset[], undoId: string | null): { text: string; undo: DeleteUndo | null } | null {
  if (moved.length === 0) return null;
  const what = moved.length === 1 ? moved[0]!.name : `${moved.length} items`;
  const items = moved.map(({ id, name, relativePath }) => ({ id, name, relativePath }));
  return {
    text: `Moved ${what} to Trash / Recycle Bin`,
    undo: undoId === null ? null : { kind: "delete", undoId, items, doneText: `Brought back ${what}` },
  };
}

/** What is left to undo after `result` stopped halfway: the items still in the Trash. */
export function remainingDeleteUndo(undo: DeleteUndo, result: UndoDeleteResult): DeleteUndo | null {
  const left = new Set(result.notRestored);
  const items = undo.items.filter((item) => left.has(item.id));
  return items.length > 0 ? { ...undo, items, doneText: `Brought back ${items.length === 1 ? items[0]!.name : `${items.length} items`}` } : null;
}

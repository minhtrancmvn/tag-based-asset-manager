import type { Asset, UndoDeleteResult } from "./types";

/** An item a Delete moved. */
export interface DeletedItem {
  id: string;
  name: string;
  relativePath: string;
  /** Went along with its video. */
  isSubtitle: boolean;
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

/** Names one item and only counts the subtitles that went along with it; several items are counted together. */
function describe(items: readonly DeletedItem[]): { what: string; along: string } {
  const main = items.filter((item) => !item.isSubtitle);
  const extra = items.length - main.length;
  if (items.length === 1) return { what: items[0]!.name, along: "" };
  if (main.length !== 1) return { what: `${items.length} items`, along: "" };
  return { what: main[0]!.name, along: ` with ${extra} subtitle ${extra === 1 ? "file" : "files"}` };
}

/**
 * What to say, and to remember, after a Delete; null when nothing was moved. `subtitles` were deleted along with a video.
 * Without `undoId` native can't bring every item back.
 */
export function deleteNotice(moved: readonly Asset[], subtitles: readonly Asset[], undoId: string | null): { text: string; undo: DeleteUndo | null } | null {
  if (moved.length === 0) return null;
  const isSubtitle = new Set(subtitles.map((asset) => asset.id));
  const items = moved.map(({ id, name, relativePath }) => ({ id, name, relativePath, isSubtitle: isSubtitle.has(id) }));
  const { what, along } = describe(items);
  return {
    text: `Moved ${what} to Trash / Recycle Bin${along}`,
    undo: undoId === null ? null : { kind: "delete", undoId, items, doneText: `Brought back ${what}${along}` },
  };
}

/** What is left to undo after `result` stopped halfway: the items still in the Trash. */
export function remainingDeleteUndo(undo: DeleteUndo, result: UndoDeleteResult): DeleteUndo | null {
  const left = new Set(result.notRestored);
  const items = undo.items.filter((item) => left.has(item.id));
  if (items.length === 0) return null;
  const { what, along } = describe(items);
  return { ...undo, items, doneText: `Brought back ${what}${along}` };
}

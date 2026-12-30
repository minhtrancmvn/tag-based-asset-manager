import { parentFolder } from "./folderBrowse";
import type { Asset, LibraryMoveProgress, LibraryMoveResult } from "./types";

/** A finished move to another library that can be taken back: the latest one (docs/design/move-library.md). */
export interface LibraryMoveUndo {
  kind: "library-move";
  /** Native's name for it. Native remembers which folder each item came from. */
  undoId: string;
  /** Row IDs in the other library, and the old paths. */
  items: { id: string; relativePath: string }[];
  /** Said once it is undone. */
  doneText: string;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** What to say, and to remember, after a move to another library; null when nothing left this one. `subtitles` went along with a video. */
export function libraryMoveNotice(subtitles: readonly Asset[], result: LibraryMoveResult, libraryName: string): { text: string; undo: LibraryMoveUndo | null } | null {
  const first = result.moved[0];
  if (!first) return null;
  const isSubtitle = new Set(subtitles.map((asset) => asset.id));
  const main = result.moved.filter((item) => !isSubtitle.has(item.assetId));
  const extra = result.moved.length - main.length;
  const what = main.length === 1 ? `${nameOf(main[0]!.from)}${extra > 0 ? ` with ${extra} subtitle ${extra === 1 ? "file" : "files"}` : ""}` : `${result.moved.length} items`;
  const folder = parentFolder(first.to);
  return {
    text: `Moved ${what} to ${folder ? `${libraryName} / ${folder}` : libraryName}`,
    undo: result.undoId === null ? null : {
      kind: "library-move",
      undoId: result.undoId,
      items: result.moved.map((item) => ({ id: `path:${item.to}`, relativePath: item.from })),
      doneText: `Moved ${what} back from ${libraryName}`,
    },
  };
}

/** What is left to undo after `result`, or null. */
export function remainingLibraryUndo(undo: LibraryMoveUndo, result: LibraryMoveResult): LibraryMoveUndo | null {
  const left = new Set(result.notMoved);
  const items = undo.items.filter((item) => left.has(item.id));
  return result.undoId === null || items.length === 0 ? null : { ...undo, items };
}

/** Whether everything went as asked, so there is nothing left to tell. */
export function isLibraryMoveComplete(result: LibraryMoveResult): boolean {
  return result.error === null && result.notMoved.length === 0 && result.inBoth.length === 0 && result.tagsLeftThere.length === 0 && !result.oldEntriesLeft;
}

/** Whole percent of the copying and comparing; 100 only at the end. */
export function movePercent({ doneBytes, totalBytes, finishing }: LibraryMoveProgress): number {
  if (finishing) return 100;
  return totalBytes === 0 ? 0 : Math.min(99, Math.floor((doneBytes / totalBytes) * 100));
}

import type { LeftOut } from "./renameUndo";
import type { BackupImportItem, BackupImportResult, UndoImportReason, UndoImportResult } from "./types";

/** A finished backup import that can be taken back: the latest one, only in memory (docs/design/undo-import.md). */
export interface ImportUndo {
  kind: "import";
  /** Native's name for it. Only native knows the whole old entries. */
  undoId: string;
  /** The items it still covers. */
  items: BackupImportItem[];
}

const describe = (items: readonly BackupImportItem[]) => {
  const only = items.length === 1 ? items[0]! : null;
  return `a backup into ${only === null ? `${items.length} items` : only.path === "." ? "the library folder" : only.path.slice(only.path.lastIndexOf("/") + 1)}`;
};

/** What to say, and to remember, after an import; null when it wrote nothing. */
export function importNotice(result: BackupImportResult): { text: string; undo: ImportUndo | null } | null {
  if (result.written.length === 0) return null;
  return {
    text: `Imported ${describe(result.written)}`,
    undo: result.undoId === null ? null : { kind: "import", undoId: result.undoId, items: result.written },
  };
}

/** What to say once these items have their old entries back. */
export const importUndoneText = (undone: readonly BackupImportItem[]) => `Undone: imported ${describe(undone)}`;

/** What is left to undo after `result` stopped halfway, or null. */
export function remainingImportUndo(undo: ImportUndo, result: UndoImportResult): ImportUndo | null {
  return result.notUndone.length > 0 ? { ...undo, items: result.notUndone } : null;
}

const reasonText: Record<UndoImportReason, string> = {
  changed: "Changed since the import",
  gone: "Its metadata is no longer there",
  unreadable: "Its metadata can't be read",
};

export const importLeftOut = (result: UndoImportResult): LeftOut[] => (
  result.leftAlone.map(({ path, reason }) => ({ id: `path:${path}`, relativePath: path === "." ? "Library folder" : path, reason: reasonText[reason] }))
);

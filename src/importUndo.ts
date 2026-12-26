import type { LeftOut } from "./renameUndo";
import { plural } from "./plural";
import type { BackupImportItem, BackupImportResult, UndoImportReason, UndoImportResult } from "./types";

/** A finished backup import that can be taken back: the latest one, only in memory (docs/design/undo-import.md). */
export interface ImportUndo {
  kind: "import";
  /** Native's name for it. Only native knows the whole old entries. */
  undoId: string;
  /** The items it still covers. */
  items: BackupImportItem[];
  /** How many saved searches and pinned categories it still covers. */
  searches: number;
  categories: number;
}

type Covered = Pick<ImportUndo, "items" | "searches" | "categories">;

/** Saved searches and pinned categories in words, without those that are zero. */
export const settingsParts = (searches: number, categories: number): string[] => [
  ...(searches > 0 ? [plural(searches, "saved search", "saved searches")] : []),
  ...(categories > 0 ? [plural(categories, "pinned category", "pinned categories")] : []),
];

const describe = ({ items, searches, categories }: Covered) => {
  const settings = settingsParts(searches, categories);
  if (settings.length > 0) return `a backup: ${[...(items.length > 0 ? [plural(items.length, "item")] : []), ...settings].join(", ")}`;
  const only = items.length === 1 ? items[0]! : null;
  return `a backup into ${only === null ? `${items.length} items` : only.path === "." ? "the library folder" : only.path.slice(only.path.lastIndexOf("/") + 1)}`;
};

const coveredCount = ({ items, searches, categories }: Covered) => items.length + searches + categories;

/** What to say, and to remember, after an import; null when it wrote nothing. */
export function importNotice(result: BackupImportResult): { text: string; undo: ImportUndo | null } | null {
  const covered: Covered = { items: result.written, searches: result.settings.searches, categories: result.settings.categories };
  if (coveredCount(covered) === 0) return null;
  return {
    text: `Imported ${describe(covered)}`,
    undo: result.undoId === null ? null : { kind: "import", undoId: result.undoId, ...covered },
  };
}

/** What to say once this much is taken back; null when nothing was. */
export function importUndoneText({ undone, settings }: UndoImportResult): string | null {
  const covered: Covered = { items: undone, searches: settings.searches, categories: settings.categories };
  return coveredCount(covered) === 0 ? null : `Undone: imported ${describe(covered)}`;
}

/** What is left to undo after `result` stopped halfway, or null. */
export function remainingImportUndo(undo: ImportUndo, result: UndoImportResult): ImportUndo | null {
  const { notUndone, settings } = result;
  if (notUndone.length === 0 && !settings.left) return null;
  return { ...undo, items: notUndone, ...(settings.left ? {} : { searches: 0, categories: 0 }) };
}

const reasonText: Record<UndoImportReason, string> = {
  changed: "Changed since the import",
  gone: "Its metadata is no longer there",
  unreadable: "Its metadata can't be read",
};

export const importLeftOut = (result: UndoImportResult): LeftOut[] => (
  result.leftAlone.map(({ path, reason }) => ({ id: `path:${path}`, relativePath: path === "." ? "Library folder" : path, reason: reasonText[reason] }))
);

import { useCallback, useState } from "react";
import type { UndoNotice } from "./moveUndo";

/** The line below the list, and the changes before it that can still be taken back, newest first (docs/design/undo-steps.md). */
export interface UndoHistory {
  now: UndoNotice | null;
  earlier: UndoNotice[];
}

export const NO_HISTORY: UndoHistory = { now: null, earlier: [] };
export const MAX_EARLIER = 20;

/**
 * Kinds that can wait below a newer change: they check every item against the rows of now and touch no file.
 * A rename or move must be the latest change, or a key press could move files nobody has in mind any more, and the others live in native memory, which keeps only the latest of each.
 */
const LASTING: ReadonlySet<string> = new Set(["tags", "notes"]);

/** A new change. `joins` when it takes over what the line before it said, such as a second try of the same dialog. */
export function noteChange(history: UndoHistory, notice: UndoNotice, joins = false): UndoHistory {
  // Steps before one that stays would come back in the wrong order.
  if (!notice.undo) return { now: notice, earlier: [] };
  const { now, earlier } = history;
  if (joins || !now) return { now: notice, earlier };
  if (!now.undo || !LASTING.has(now.undo.kind)) return { now: notice, earlier: [] };
  return { now: notice, earlier: [{ text: now.next ?? now.text, undo: now.undo }, ...earlier].slice(0, MAX_EARLIER) };
}

/** The latest change is taken back: says so, and offers the one before it. */
export function finishUndo({ earlier: [before, ...earlier] }: UndoHistory, text: string): UndoHistory {
  return before ? { now: { text, undo: before.undo, next: before.text }, earlier } : { now: { text, undo: null }, earlier: [] };
}

/** Changes the line itself, such as to what is left of an undo; without a line there is nothing to take back either. */
export function replaceNotice(history: UndoHistory, now: UndoNotice | null): UndoHistory {
  return now === history.now ? history : now ? { ...history, now } : NO_HISTORY;
}

/** Tags have new names: an edit of the old ones can't be taken back, unless the rename is taken back first. `failed` when nobody knows how far it got. */
export function afterTagRename(history: UndoHistory, failed: boolean): UndoHistory {
  const kind = history.now?.undo?.kind;
  if (kind === "tags" || (failed && kind === "tag-rename")) return NO_HISTORY;
  return kind === "tag-rename" ? history : { ...history, earlier: [] };
}

type Update<T> = T | ((notice: UndoNotice | null) => T);
const resolve = <T,>(update: Update<T>, notice: UndoNotice | null) => typeof update === "function" ? (update as (notice: UndoNotice | null) => T)(notice) : update;

export function useUndoHistory() {
  const [history, setHistory] = useState(NO_HISTORY);
  const setUndoNotice = useCallback((update: Update<UndoNotice | null>) => setHistory((current) => replaceNotice(current, resolve(update, current.now))), []);
  /** Null from `update` leaves everything as it is: nothing changed. */
  const noteUndo = useCallback((update: Update<UndoNotice | null>, joins = false) => setHistory((current) => {
    const notice = resolve(update, current.now);
    return notice ? noteChange(current, notice, joins) : current;
  }), []);
  const undone = useCallback((text: string) => setHistory((current) => finishUndo(current, text)), []);
  const tagsRenamed = useCallback((failed: boolean) => setHistory((current) => afterTagRename(current, failed)), []);
  return { undoNotice: history.now, setUndoNotice, noteUndo, undone, tagsRenamed };
}

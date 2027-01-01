import type { LeftOut } from "./renameUndo";
import type { AddUndo } from "./dropAdd";
import { planTagUndo, type TagChangeRequest, type TagUndo } from "./tagUndo";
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
  /** Tags that staying copies got before their duplicates were deleted. */
  added: TagUndo | null;
  /** What Undo offers once these are back: the unpacked items, when the ZIP files went right after unpacking. */
  then?: AddUndo;
  /** Said once it is undone. */
  doneText: string;
}

/** Names the added tags and where they are. */
function addedWords({ items }: TagUndo): { what: string; where: string } {
  const tags = new Set(items.flatMap((item) => item.added));
  return { what: tags.size === 1 ? [...tags][0]! : `${tags.size} tags`, where: items.length === 1 ? items[0]!.name : `${items.length} copies` };
}

/** Both tag edits as one, when the tags were added in more than one try. */
export function joinAdded(first: TagUndo | null, second: TagUndo | null): TagUndo | null {
  if (!first || !second) return first ?? second;
  const again = new Set(second.items.map((item) => item.id));
  const merged = second.items.map((item) => ({ ...item, added: [...new Set([...first.items.find((other) => other.id === item.id)?.added ?? [], ...item.added])] }));
  return { ...second, items: [...first.items.filter((item) => !again.has(item.id)), ...merged] };
}

/** What to take off each copy, and the copies where that isn't safe any more. One such copy doesn't stop the others. */
export function planAddedUndo(added: TagUndo, assetsById: ReadonlyMap<string, Asset>): { changes: TagChangeRequest[]; leftOut: LeftOut[] } {
  const changes: TagChangeRequest[] = [];
  const leftOut: LeftOut[] = [];
  for (const item of added.items) {
    const plan = planTagUndo({ ...added, items: [item] }, assetsById);
    if ("problem" in plan) leftOut.push({ id: item.id, relativePath: item.id.slice("path:".length), reason: plan.problem });
    else changes.push(...plan.changes);
  }
  return { changes, leftOut };
}

/** What to say, and to offer, when the files are back and `left` tags are still on their copies. */
export function addedLeftNotice(undo: DeleteUndo, left: TagUndo): { text: string; undo: TagUndo } {
  const { what, where } = addedWords(left);
  return { text: `${broughtBack(undo)}. Still added: ${what} to ${where}`, undo: { ...left, doneText: `Removed ${what} from ${where}` } };
}

/** Said when the files are back and nothing is said about the tags. */
export function broughtBack(undo: DeleteUndo): string {
  const { what, along } = describe(undo.items);
  return `Brought back ${what}${along}`;
}

function withDoneText(undo: Omit<DeleteUndo, "doneText">): DeleteUndo {
  const back = broughtBack({ ...undo, doneText: "" });
  if (!undo.added) return { ...undo, doneText: back };
  const { what, where } = addedWords(undo.added);
  return { ...undo, doneText: `${back} and removed ${what} from ${where}` };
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
 * Without `undoId` native can't bring every item back, and then the `added` tags get no undo either: removing them would lose them.
 */
export function deleteNotice(moved: readonly Asset[], subtitles: readonly Asset[], undoId: string | null, added: TagUndo | null = null): { text: string; undo: DeleteUndo | null } | null {
  if (moved.length === 0) return null;
  const isSubtitle = new Set(subtitles.map((asset) => asset.id));
  const items = moved.map(({ id, name, relativePath }) => ({ id, name, relativePath, isSubtitle: isSubtitle.has(id) }));
  const { what, along } = describe(items);
  const tags = added && addedWords(added);
  return {
    text: `Moved ${what} to Trash / Recycle Bin${along}${tags ? ` and added ${tags.what} to ${tags.where}` : ""}`,
    undo: undoId === null ? null : withDoneText({ kind: "delete", undoId, items, added }),
  };
}

/** After unpacking, when the ZIP files went to the Trash. Undo first brings them back, and then offers to take the unpacked items away. */
export function unpackedNotice(text: string, zips: readonly Asset[], undoId: string | null, then: AddUndo | null): { text: string; undo: DeleteUndo | null } {
  const undo = deleteNotice(zips, [], undoId)?.undo ?? null;
  return { text: `${text} and moved ${zips.length === 1 ? "it" : "them"} to Trash / Recycle Bin`, undo: undo && { ...undo, ...(then ? { then } : {}) } };
}

/** What is left to undo after `result` stopped halfway: the items still in the Trash. */
export function remainingDeleteUndo(undo: DeleteUndo, result: UndoDeleteResult): DeleteUndo | null {
  const left = new Set(result.notRestored);
  const items = undo.items.filter((item) => left.has(item.id));
  return items.length === 0 ? null : withDoneText({ ...undo, items });
}

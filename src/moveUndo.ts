import { nameProblem, splitName } from "./assetName";
import { parentFolder } from "./folderBrowse";
import type { RenameRequest } from "./batchRename";
import type { DeleteUndo } from "./deleteUndo";
import type { AddUndo } from "./dropAdd";
import type { ImportUndo } from "./importUndo";
import type { LibraryMoveUndo } from "./libraryMove";
import type { NotesUndo } from "./notesUndo";
import type { RenameUndo } from "./renameUndo";
import type { TagUndo } from "./tagUndo";
import type { Asset, AssetMoveResult } from "./types";

/** Where an item is now, and what must still be true of it. */
interface Item {
  id: string;
  name: string;
  kind: Asset["kind"];
  metadataId: string | null;
}

/** A finished rename or move that can be taken back: the latest one, only in memory (docs/design/undo-move.md). `doneText` is said once it is undone. */
export type MoveUndo =
  /** `backTo` is the old folder's path, `.` for the library folder. */
  | { kind: "move"; items: Item[]; backTo: string; doneText: string }
  /** `oldStem` is the item's old name without a file's extension. */
  | { kind: "rename"; items: (Item & { oldStem: string })[]; doneText: string };

/** The line below the list about the latest rename, move, move to another library, tag edit, tag rename, notes edit, Delete, adding of files or backup import. Without `undo` it only says what happened. */
export interface UndoNotice {
  text: string;
  undo: MoveUndo | LibraryMoveUndo | TagUndo | RenameUndo | NotesUndo | DeleteUndo | AddUndo | ImportUndo | null;
  /** What `undo` takes back, when `text` is about the change after it, which is undone already. */
  next?: string;
}

export type UndoPlan =
  | { kind: "move"; targets: Asset[]; folder: Asset }
  | { kind: "rename"; targets: Asset[]; renames: RenameRequest[] }
  | { problem: string };

const count = (items: readonly { name: string }[]) => items.length === 1 ? items[0]!.name : `${items.length} items`;
const folderName = (path: string, libraryName: string) => path === "." ? libraryName : path;

/** What to say, and to remember, after a rename or move; null when it can't be taken back in one step. `subtitles` went along with a video in `targets`. */
export function moveNotice(kind: MoveUndo["kind"], targets: readonly Asset[], subtitles: readonly Asset[], result: AssetMoveResult, libraryName: string): { text: string; undo: MoveUndo | null } | null {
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
  const isSubtitle = new Set(subtitles.map((asset) => asset.id));
  const main = result.moved.filter((moved) => !isSubtitle.has(moved.assetId));
  const extra = items.length - main.length;
  const named = extra > 0 && main.length === 1 ? items.find((item) => item.id === main[0]!.newId)!.name : null;
  const along = named === null ? "" : ` with ${extra} subtitle ${extra === 1 ? "file" : "files"}`;
  if (kind === "rename") {
    const olds = result.moved.map((moved) => byId.get(moved.assetId)!);
    const [from, to] = main.length === 1 ? [byId.get(main[0]!.assetId)!.name, named ?? items[0]!.name] : [null, null];
    return {
      text: from === null ? `Renamed ${items.length} items` : `Renamed ${from} to ${to}${along}`,
      // An old name the app wouldn't accept can't be given back.
      undo: olds.some((old) => nameProblem(old.name)) ? null : {
        kind,
        items: items.map((item, index) => ({ ...item, oldStem: splitName(olds[index]!).stem })),
        doneText: from === null ? `Renamed ${items.length} items back` : `Renamed ${to} back to ${from}${along}`,
      },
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
  // Every item has its own old name, so subtitles go back without their video's help.
  if (undo.kind === "rename") return { kind: "rename", targets, renames: undo.items.map((item, index) => ({ asset: targets[index]!, newName: item.oldStem, subtitles: [] })) };
  const folder = assetsById.get(`path:${undo.backTo}`);
  if (!folder || folder.kind !== "folder" || folder.status === "missing") return { problem: `The folder “${undo.backTo}” is no longer in the library.` };
  return { kind: "move", targets, folder };
}

/** What is left to undo after `result`: the items that didn't go back, or null. */
export function remainingUndo(undo: MoveUndo, result: AssetMoveResult): MoveUndo | null {
  if (result.leftElsewhere.length > 0 || result.oldEntriesLeft) return null;
  const left = new Set(result.notMoved);
  const rest = undo.kind === "move"
    ? { ...undo, items: undo.items.filter((item) => left.has(item.id)) }
    : { ...undo, items: undo.items.filter((item) => left.has(item.id)) };
  return rest.items.length > 0 ? rest : null;
}

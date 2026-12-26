import type { Asset } from "./types";

/** Native refuses longer notes; a longer text can only have been written by another program. */
const MAX_NOTES_BYTES = 64 * 1024;

/** A saved notes edit that can be taken back: the latest one, only in memory (docs/design/undo-notes.md). */
export interface NotesUndo {
  kind: "notes";
  /** The item, what must still be true of it, and its notes on both sides of the edit. */
  item: { id: string; name: string; kind: Asset["kind"]; metadataId: string | null; before: string; after: string };
  /** Said once it is undone. */
  doneText: string;
}

/** An item without notes and one with empty notes are the same. */
const notesOf = (asset: Asset) => asset.notes ?? "";

/** What to say, and to remember, after a notes edit; null when the text stayed the same. */
export function notesNotice(before: Asset, after: Asset): { text: string; undo: NotesUndo | null } | null {
  const [old, now] = [notesOf(before), notesOf(after)];
  if (old === now) return null;
  const [verb, rest] = old === "" ? ["Added", `notes to ${after.name}`]
    : now === "" ? ["Removed", `the notes of ${after.name}`]
    : ["Changed", `the notes of ${after.name}`];
  return {
    text: `${verb} ${rest}`,
    undo: new TextEncoder().encode(old).length > MAX_NOTES_BYTES ? null : {
      kind: "notes",
      item: { id: after.id, name: after.name, kind: after.kind, metadataId: after.metadataId ?? null, before: old, after: now },
      doneText: `Undone: ${verb!.toLowerCase()} ${rest}`,
    },
  };
}

/** The row to give its old notes back, null when they are already back, or why that isn't safe any more. */
export function planNotesUndo({ item }: NotesUndo, assetsById: ReadonlyMap<string, Asset>): { asset: Asset | null } | { problem: string } {
  const asset = assetsById.get(item.id);
  if (!asset || asset.status === "missing") return { problem: `“${item.name}” is no longer where it was.` };
  if (asset.metadataState === "blocked" || !asset.metadataRevision) return { problem: `“${item.name}” has a metadata problem. Fix it first.` };
  if (asset.kind !== item.kind || (item.metadataId !== null && asset.metadataId !== item.metadataId)) return { problem: `Another item is now in the place of “${item.name}”.` };
  const now = notesOf(asset);
  if (now === item.before) return { asset: null };
  // Notes are one text: what someone else wrote can't be kept beside the old one.
  if (now !== item.after) return { problem: `The notes of “${item.name}” have changed since.` };
  return { asset };
}

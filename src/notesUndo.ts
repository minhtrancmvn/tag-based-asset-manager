import type { Asset, BulkTagResult } from "./types";

/** Native refuses longer notes; a longer text can only have been written by another program. */
export const MAX_NOTES_BYTES = 64 * 1024;
export const notesBytes = (notes: string) => new TextEncoder().encode(notes).length;

/** One item and its complete new notes. */
export interface NotesChangeRequest {
  asset: Asset;
  notes: string;
}

/** Saved notes that can be taken back: the latest edit, of one item or several, only in memory (docs/design/undo-notes.md, bulk-notes.md). */
export interface NotesUndo {
  kind: "notes";
  /** The items that changed, what must still be true of them, and their notes on both sides of the edit. */
  items: { id: string; name: string; kind: Asset["kind"]; metadataId: string | null; before: string; after: string }[];
  /** Said once it is undone. */
  doneText: string;
}

/** An item without notes and one with empty notes are the same. */
export const notesOf = (asset: Asset) => asset.notes ?? "";

/**
 * What to say, and to remember, after a notes edit; null when every text stayed the same. `before` may hold more items than `after`.
 * `earlier` is what the same dialog already saved before it stopped, so that one Undo takes back all of it.
 */
export function notesNotice(before: readonly Asset[], after: readonly Asset[], earlier: NotesUndo | null = null): { text: string; undo: NotesUndo | null } | null {
  const old = new Map(before.map((asset) => [asset.id, notesOf(asset)]));
  const items = new Map(earlier?.items.map((item) => [item.id, item]));
  let changed = false;
  for (const asset of after) {
    const had = old.get(asset.id);
    const now = notesOf(asset);
    if (had === undefined || had === now) continue;
    changed = true;
    const first = items.get(asset.id);
    items.set(asset.id, { id: asset.id, name: asset.name, kind: asset.kind, metadataId: asset.metadataId ?? null, before: first?.after === had ? first.before : had, after: now });
  }
  if (!changed) return null;
  const all = [...items.values()];
  const { name, before: was, after: is } = all[0]!;
  // Several items only ever get a text added.
  const [verb, rest] = all.length > 1 ? ["Added", `notes to ${all.length} items`]
    : was === "" ? ["Added", `notes to ${name}`]
    : is === "" ? ["Removed", `the notes of ${name}`]
    : ["Changed", `the notes of ${name}`];
  return {
    text: `${verb} ${rest}`,
    undo: all.some((item) => notesBytes(item.before) > MAX_NOTES_BYTES) ? null : { kind: "notes", items: all, doneText: `Undone: ${verb!.toLowerCase()} ${rest}` },
  };
}

/** The rows to give their old notes back, without those that have them already, or why that isn't safe any more. */
export function planNotesUndo(undo: NotesUndo, assetsById: ReadonlyMap<string, Asset>): { changes: NotesChangeRequest[] } | { problem: string } {
  const changes: NotesChangeRequest[] = [];
  for (const item of undo.items) {
    const asset = assetsById.get(item.id);
    if (!asset || asset.status === "missing") return { problem: `“${item.name}” is no longer where it was.` };
    if (asset.metadataState === "blocked" || !asset.metadataRevision) return { problem: `“${item.name}” has a metadata problem. Fix it first.` };
    if (asset.kind !== item.kind || (item.metadataId !== null && asset.metadataId !== item.metadataId)) return { problem: `Another item is now in the place of “${item.name}”.` };
    const now = notesOf(asset);
    if (now === item.before) continue;
    // Notes are one text: what someone else wrote can't be kept beside the old one.
    if (now !== item.after) return { problem: `The notes of “${item.name}” have changed since.` };
    changes.push({ asset, notes: item.before });
  }
  return { changes };
}

/** What is left to undo after `result` stopped halfway: the items that were asked for but not changed back. */
export function remainingNotesUndo(undo: NotesUndo, changes: readonly NotesChangeRequest[], result: BulkTagResult): NotesUndo | null {
  const left = new Set(changes.map(({ asset }) => asset.id));
  for (const asset of result.assets) left.delete(asset.id);
  const items = undo.items.filter((item) => left.has(item.id));
  return items.length > 0 ? { ...undo, items } : null;
}

import { planNotesAddition } from "./bulkNotes";
import { canEditTags } from "./catalog";
import { parentFolders } from "./folderBrowse";
import { notesOf, type NotesChangeRequest } from "./notesUndo";
import type { TagChangeRequest } from "./tagUndo";
import type { AddedItem, Asset } from "./types";

/** Unpacking ZIP files that are in the library (docs/design/unpack-in-library.md). */

export const isZip = (asset: Asset) => asset.kind === "file" && /\.zip$/i.test(asset.name);

/** Why these ZIP files can't be unpacked, or null. */
export function unpackBlock(zips: readonly Asset[]): string | null {
  if (zips.some((zip) => zip.status === "missing")) return "Missing items can't be unpacked";
  if (zips.some((zip) => zip.metadataState === "blocked")) return "Fix the metadata problem first";
  return parentFolders(zips).size > 1 ? "Only ZIP files of one folder can be unpacked together" : null;
}

export const hasTagsOrNotes = (asset: Asset) => asset.tags.length > 0 || notesOf(asset) !== "";

/** The ZIP of each new item that has something to hand on, with the item's row. Without a row that can be changed, only the name. */
function receivers(added: readonly AddedItem[], zips: readonly Asset[], rows: readonly Asset[]): { given: { zip: Asset; row: Asset }[]; left: string[] } {
  const zipsById = new Map(zips.map((zip) => [zip.id, zip]));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const given: { zip: Asset; row: Asset }[] = [];
  const left: string[] = [];
  for (const { id, name, source } of added) {
    const zip = source === null ? undefined : zipsById.get(source);
    if (!zip || !hasTagsOrNotes(zip)) continue;
    const row = rowsById.get(id);
    if (row && canEditTags(row)) given.push({ zip, row });
    else left.push(name);
  }
  return { given, left };
}

/** The tags that each new item gets from its ZIP. Its own stay. `left` names items that can't get any. */
export function planTagCopy(added: readonly AddedItem[], zips: readonly Asset[], rows: readonly Asset[]): { changes: TagChangeRequest[]; left: string[] } {
  const { given, left } = receivers(added, zips, rows);
  const changes = given
    .map(({ zip, row }) => ({ asset: row, addTags: zip.tags.filter((tag) => !row.tags.includes(tag)), removeTags: [] }))
    .filter(({ addTags }) => addTags.length > 0);
  return { changes, left };
}

/** The same for notes. They go below the item's own. */
export function planNotesCopy(added: readonly AddedItem[], zips: readonly Asset[], rows: readonly Asset[]): { changes: NotesChangeRequest[]; left: string[] } {
  const { given, left } = receivers(added, zips, rows);
  const plans = given.map(({ zip, row }) => planNotesAddition(notesOf(zip), [row]));
  return { changes: plans.flatMap((plan) => plan.changes), left: [...left, ...plans.flatMap((plan) => plan.tooLong.map(({ name }) => name))] };
}

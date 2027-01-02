import { planNotesAddition } from "./bulkNotes";
import { canEditTags } from "./catalog";
import { parentFolders } from "./folderBrowse";
import { notesOf, type NotesChangeRequest } from "./notesUndo";
import { replacedTags } from "./singleGroups";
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

/** Each new item that gets something, with its row and the ZIP that hands something on. Without a row that can be changed, only the name. */
function receivers(added: readonly AddedItem[], zips: readonly Asset[], rows: readonly Asset[], all: boolean): { given: { zip: Asset | null; row: Asset }[]; left: string[] } {
  const zipsById = new Map(zips.map((zip) => [zip.id, zip]));
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const given: { zip: Asset | null; row: Asset }[] = [];
  const left: string[] = [];
  for (const { id, name, source } of added) {
    const from = source === null ? undefined : zipsById.get(source);
    const zip = from && hasTagsOrNotes(from) ? from : null;
    if (!zip && !all) continue;
    const row = rowsById.get(id);
    if (row && canEditTags(row)) given.push({ zip, row });
    else left.push(name);
  }
  return { given, left };
}

/** The tags that each new item gets: `tags`, and those of its ZIP. Its own stay. `left` names items that can't get any. */
export function planNewTags(added: readonly AddedItem[], zips: readonly Asset[], rows: readonly Asset[], tags: readonly string[], singles: readonly string[] = []): { changes: TagChangeRequest[]; left: string[] } {
  const { given, left } = receivers(added, zips, rows, tags.length > 0);
  const changes = given
    .map(({ zip, row }) => {
      // A typed tag comes before one of the ZIP in a group of which an item has only one.
      const replaced = replacedTags(singles, [row, ...(zip ? [zip] : [])], tags);
      const addTags = [...new Set([...(zip?.tags ?? []).filter((tag) => !replaced.includes(tag)), ...tags])].filter((tag) => !row.tags.includes(tag));
      return { asset: row, addTags, removeTags: row.tags.filter((tag) => replaced.includes(tag)) };
    })
    .filter(({ addTags, removeTags }) => addTags.length + removeTags.length > 0);
  return { changes, left };
}

/** The notes that each new item gets from its ZIP. They go below the item's own. */
export function planNotesCopy(added: readonly AddedItem[], zips: readonly Asset[], rows: readonly Asset[]): { changes: NotesChangeRequest[]; left: string[] } {
  const { given, left } = receivers(added, zips, rows, false);
  const plans = given.map(({ zip, row }) => planNotesAddition(zip ? notesOf(zip) : "", [row]));
  return { changes: plans.flatMap((plan) => plan.changes), left: [...left, ...plans.flatMap((plan) => plan.tooLong.map(({ name }) => name))] };
}

import { canEditTags } from "./catalog";
import { MAX_NOTES_BYTES, notesBytes, notesOf, type NotesChangeRequest } from "./notesUndo";
import { plural } from "./plural";
import type { Asset } from "./types";

/** What adding one text to the notes of several items would do (docs/design/bulk-notes.md). */
export interface NotesAddition {
  /** The items that get the text, each with its complete new notes. */
  changes: NotesChangeRequest[];
  /** How many of them had no notes. */
  first: number;
  /** How many items already have the text. */
  skipped: number;
  /** Items whose notes would get too long. */
  tooLong: Asset[];
  /** Items whose metadata can't be changed. */
  blocked: Asset[];
}

const lines = (text: string) => text.split(/\r\n|\r|\n/);

/** Whether the lines of `text` stand in `notes` one after the other, each as a whole line. */
function hasLines(notes: string, text: readonly string[]): boolean {
  if (!notes.includes(text[0]!)) return false;
  const there = lines(notes);
  return there.some((_, start) => text.every((line, index) => there[start + index] === line));
}

/** Works out the new notes of every item. The old notes stay as they are, with the text on a new line below them. */
export function planNotesAddition(typed: string, assets: readonly Asset[]): NotesAddition {
  const text = typed.trim();
  const plan: NotesAddition = { changes: [], first: 0, skipped: 0, tooLong: [], blocked: assets.filter((asset) => !canEditTags(asset)) };
  if (text === "") return plan;
  const textLines = lines(text);
  for (const asset of assets) {
    if (!canEditTags(asset)) continue;
    const old = notesOf(asset);
    if (hasLines(old, textLines)) { plan.skipped += 1; continue; }
    const notes = old === "" || /[\r\n]$/.test(old) ? old + text : `${old}\n${text}`;
    // A character takes at most 3 bytes, so most texts need no exact count.
    if (notes.length * 3 > MAX_NOTES_BYTES && notesBytes(notes) > MAX_NOTES_BYTES) { plan.tooLong.push(asset); continue; }
    plan.changes.push({ asset, notes });
    if (old === "") plan.first += 1;
  }
  return plan;
}

/** Says what will happen to how many items. */
export function additionSummary({ changes, first, skipped }: NotesAddition): string {
  const below = changes.length - first;
  return [
    first > 0 && `${plural(first, "item gets its", "items get their")} first notes.`,
    below > 0 && `${plural(below, "item keeps its", "items keep their")} notes and ${below === 1 ? "gets" : "get"} this text below them.`,
    skipped > 0 && `${plural(skipped, "item already has", "items already have")} this text and ${skipped === 1 ? "stays as it is" : "stay as they are"}.`,
  ].filter(Boolean).join(" ");
}

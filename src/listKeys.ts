import type { Asset } from "./types";

/** A pause this long starts a new word when names are typed to jump to them. */
export const TYPING_PAUSE_MS = 1000;

/** Row IDs from one row to another, both included, in list order. Empty when either isn't listed. */
export function rangeIds(rows: readonly Pick<Asset, "id">[], from: string, to: string): string[] {
  const start = rows.findIndex((row) => row.id === from);
  const end = rows.findIndex((row) => row.id === to);
  if (start < 0 || end < 0) return [];
  return rows.slice(Math.min(start, end), Math.max(start, end) + 1).map((row) => row.id);
}

/** Without accents or case, so a name can be typed on any keyboard: `den` finds "Đèn lồng". */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d");
}

/**
 * The row whose name starts with what was typed, looking from `from` down and then from the top. One letter, also typed
 * several times, goes to the next such name; more letters stay on the row they already fit.
 */
export function typedMatch<T extends Pick<Asset, "name">>(rows: readonly T[], from: number, typed: string): T | null {
  const letters = [...plain(typed)];
  if (letters.length === 0) return null;
  const same = letters.every((letter) => letter === letters[0]);
  const find = (start: string, first: number) => {
    for (let step = 0; step < rows.length; step += 1) {
      const row = rows[(first + step) % rows.length]!;
      if (plain(row.name).startsWith(start)) return row;
    }
    return null;
  };
  const here = Math.max(0, from);
  const next = from < 0 ? 0 : from + 1;
  if (letters.length === 1) return find(letters[0]!, next);
  return find(letters.join(""), here) ?? (same ? find(letters[0]!, next) : null);
}

import { safeWebLink } from "./webLink";

/** A piece of a note: plain text, or an address as written with the full one that opens. */
export type NotePart = { text: string; url?: string };

/** Full stops, commas and quotes after an address belong to the sentence, and so does a bracket that the address didn't open. */
function withoutSentenceEnd(address: string): string {
  let end = address;
  for (;;) {
    const last = end[end.length - 1];
    const opening = last === ")" ? "(" : last === "]" ? "[" : null;
    if (last && ".,;:!?'’”»*".includes(last)) end = end.slice(0, -1);
    else if (opening && end.split(last!).length > end.split(opening).length) end = end.slice(0, -1);
    else return end;
  }
}

/** Splits a note so that its web addresses can be shown as links. Joined again, the texts are the note, unchanged. */
export function noteParts(notes: string): NotePart[] {
  const parts: NotePart[] = [];
  let shown = 0;
  for (const match of notes.matchAll(/\bhttps?:\/\/[^\s<>"“”«»]+/gi)) {
    const text = withoutSentenceEnd(match[0]);
    const url = safeWebLink(text);
    if (!url) continue;
    if (match.index > shown) parts.push({ text: notes.slice(shown, match.index) });
    parts.push({ text, url });
    shown = match.index + text.length;
  }
  if (shown < notes.length) parts.push({ text: notes.slice(shown) });
  return parts;
}

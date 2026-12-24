/** Finding text in PDF pages. Pure: the viewer supplies the text and draws the matches. */

/** One run of text on a page, as pdf.js reports it. */
export interface PdfTextItem {
  str: string;
  /** Whether a line ends after this run. */
  hasEOL: boolean;
}

/** A character position: which run, and how far into it. */
export interface PdfTextPosition {
  item: number;
  offset: number;
}

/** `end` is the position just after the match's last character. */
export interface PdfMatch {
  start: PdfTextPosition;
  end: PdfTextPosition;
}

/** Matches counted in one file; the rest are not listed. */
export const MAX_PDF_MATCHES = 500;

interface FoldedText {
  text: string;
  /** For each character of `text`, the original characters it came from. */
  from: PdfMatch[];
}

/** Lowercase, with joined letters such as "ﬁ" split and every run of spaces or line ends as one space. */
function fold(items: readonly PdfTextItem[]): FoldedText {
  let text = "";
  const from: PdfMatch[] = [];
  const space = (at: PdfMatch) => { if (text !== "" && !text.endsWith(" ")) { text += " "; from.push(at); } };
  items.forEach(({ str, hasEOL }, item) => {
    let offset = 0;
    for (const character of str) {
      const at = { start: { item, offset }, end: { item, offset: offset + character.length } };
      offset += character.length;
      if (/\s/.test(character)) { space(at); continue; }
      const folded = character.normalize("NFKC").toLowerCase();
      text += folded;
      for (let index = 0; index < folded.length; index += 1) from.push(at);
    }
    if (hasEOL) space({ start: { item, offset }, end: { item, offset } });
  });
  return { text, from };
}

/** Whether a page has any text to find. */
export function hasPdfText(items: readonly PdfTextItem[]): boolean {
  return items.some(({ str }) => str.trim() !== "");
}

/** Places `query` occurs on a page, first to last, without overlaps, at most `limit`. */
export function findInPdfPage(items: readonly PdfTextItem[], query: string, limit = MAX_PDF_MATCHES): PdfMatch[] {
  const wanted = fold([{ str: query.trim(), hasEOL: false }]).text;
  if (wanted === "") return [];
  const { text, from } = fold(items);
  const matches: PdfMatch[] = [];
  for (let at = text.indexOf(wanted); at !== -1 && matches.length < limit; at = text.indexOf(wanted, at + wanted.length)) {
    matches.push({ start: from[at].start, end: from[at + wanted.length - 1].end });
  }
  return matches;
}

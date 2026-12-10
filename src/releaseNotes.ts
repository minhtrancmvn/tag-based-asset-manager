import DOMPurify from "dompurify";
import { Marked } from "marked";

/** Longer notes are cut before parsing: the dialog shows a short scrolling box, and it bounds parser work. */
export const MAX_NOTES_LENGTH = 20_000;

/** Formatting only. No links (a click would navigate the app window away), images, media, forms or tables. */
const ALLOWED_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "ul", "ol", "li", "strong", "em", "del", "code", "pre", "blockquote", "hr"];

// Own instance, so the app never changes marked's shared defaults. `breaks` keeps single line breaks, as the plain-text notes did.
const markdown = new Marked({ async: false, gfm: true, breaks: true });

/**
 * Turns release notes (Markdown from the update feed, which comes from the GitHub release body) into HTML that is
 * safe to insert: marked renders it, then DOMPurify keeps only formatting elements, with no attributes at all.
 * Text inside removed elements (link text, for example) is kept; script, style and similar contents are not.
 */
export function renderReleaseNotes(notes: string): string {
  if (!notes.trim()) return "";
  const source = notes.length > MAX_NOTES_LENGTH ? `${notes.slice(0, MAX_NOTES_LENGTH)}…` : notes;
  const html = markdown.parse(source) as string;
  return DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR: [], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
}

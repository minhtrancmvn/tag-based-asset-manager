import type { SearchExcerpt } from "../catalog";

/** Where a search found a word: in an item's notes, or in a ZIP file. Plain text only. */
export function NotesLine({ excerpt, className }: { excerpt: SearchExcerpt; className: string }) {
  return <span className={className} title={excerpt.where === "zip" ? `In ZIP: ${excerpt.before}${excerpt.match}${excerpt.after}` : undefined}>{excerpt.where === "zip" ? "In ZIP: " : <span className="sr-only">Notes: </span>}{excerpt.before}<mark>{excerpt.match}</mark>{excerpt.after}</span>;
}

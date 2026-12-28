import type { NotesExcerpt } from "../catalog";

/** Where a search found a word in an item's notes. Plain text only. */
export function NotesLine({ excerpt, className }: { excerpt: NotesExcerpt; className: string }) {
  return <span className={className}><span className="sr-only">Notes: </span>{excerpt.before}<mark>{excerpt.match}</mark>{excerpt.after}</span>;
}

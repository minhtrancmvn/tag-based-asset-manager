import { useRef, useState, type ReactNode } from "react";

const PAGE_SIZE = 25;

interface PagedListProps<T> {
  label: string;
  noun: string;
  items: readonly T[];
  /** Draws at least this many, so that an item further down is there. */
  atLeast?: number;
  render: (item: T, index: number) => ReactNode;
}

/** A bounded list in a focusable scroll region, revealed one page at a time. */
export function PagedList<T>({ label, noun, items, atLeast = 0, render }: PagedListProps<T>) {
  const [revealed, setRevealed] = useState(PAGE_SIZE);
  const shown = Math.max(revealed, atLeast);
  const regionRef = useRef<HTMLDivElement>(null);
  const visible = items.slice(0, shown);
  const remaining = items.length - visible.length;
  return (
    <div className="rename-list">
      <div ref={regionRef} className="rename-list-scroll" role="region" aria-label={label} tabIndex={0}>
        <ul>{visible.map(render)}</ul>
      </div>
      {remaining > 0 && (
        <button
          className="secondary-button" type="button"
          onClick={() => { if (remaining <= PAGE_SIZE) regionRef.current?.focus(); setRevealed(shown + PAGE_SIZE); }}
        >Show {Math.min(PAGE_SIZE, remaining)} more {noun}</button>
      )}
    </div>
  );
}

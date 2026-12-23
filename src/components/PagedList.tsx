import { useRef, useState, type ReactNode } from "react";

const PAGE_SIZE = 25;

interface PagedListProps<T> {
  label: string;
  noun: string;
  items: readonly T[];
  render: (item: T, index: number) => ReactNode;
}

/** A bounded list in a focusable scroll region, revealed one page at a time. */
export function PagedList<T>({ label, noun, items, render }: PagedListProps<T>) {
  const [shown, setShown] = useState(PAGE_SIZE);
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
          onClick={() => { if (remaining <= PAGE_SIZE) regionRef.current?.focus(); setShown((count) => count + PAGE_SIZE); }}
        >Show {Math.min(PAGE_SIZE, remaining)} more {noun}</button>
      )}
    </div>
  );
}

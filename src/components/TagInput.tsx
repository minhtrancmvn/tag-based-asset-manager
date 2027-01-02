import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { suggestTags } from "../tagSuggestions";

interface TagInputProps {
  id?: string;
  className?: string;
  /** Accessible name of the box. */
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  /** The ones worth offering before anything is typed come first. */
  availableTags: readonly string[];
  /** Tags that make no sense here, because the item or the list already has them. */
  exclude: readonly string[];
  /** Enter or a click: the highlighted suggestion, or the typed text when none is highlighted. */
  onSubmit: (tag: string) => void;
  /** Escape while no suggestions are shown. Without it the key goes on to whatever is around the box. */
  onEscape?: (input: HTMLInputElement) => void;
  placeholder: string;
  disabled: boolean;
}

const GAP = 4;
const EDGE = 8;
const MIN_WIDTH = 200;

/** A text box that lists matching tags while the user types, and the first of `availableTags` after a click or an arrow key in the empty box. The list is drawn over the page, so no row cuts it off. */
export function TagInput({ id, className, label, value, onValueChange, availableTags, exclude, onSubmit, onEscape, placeholder, disabled }: TagInputProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = useMemo(() => open && !disabled ? suggestTags(value, availableTags, exclude) : [], [open, disabled, value, availableTags, exclude]);
  const shown = suggestions.length > 0;
  const activeIndex = active < suggestions.length ? active : -1;
  const typed = value.trim().toLowerCase();

  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      const list = listRef.current;
      const box = inputRef.current?.getBoundingClientRect();
      if (!list || !box) return;
      const width = Math.max(MIN_WIDTH, box.width);
      list.style.minWidth = `${width}px`;
      const below = window.innerHeight - box.bottom - GAP - EDGE;
      const above = box.top - GAP - EDGE;
      const height = list.offsetHeight;
      list.style.top = `${height > below && above > below ? Math.max(EDGE, box.top - GAP - height) : box.bottom + GAP}px`;
      list.style.left = `${Math.max(EDGE, Math.min(box.left, window.innerWidth - Math.max(width, list.offsetWidth) - EDGE))}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [shown, suggestions]);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  function submit(tag: string): void {
    setOpen(false);
    setActive(-1);
    onSubmit(tag);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    // Enter and the arrows belong to the input method while it composes a word.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit(activeIndex >= 0 ? suggestions[activeIndex]! : value);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!shown) { setOpen(true); return; }
      // -1 is the typed text itself, so the arrows can go back to it.
      const count = suggestions.length + 1;
      setActive((activeIndex + 1 + (event.key === "ArrowDown" ? 1 : count - 1)) % count - 1);
    } else if (event.key === "Escape") {
      if (shown) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setActive(-1);
      } else if (onEscape) {
        event.preventDefault();
        event.stopPropagation();
        onEscape(event.currentTarget);
      }
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        className={className}
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => { setOpen(true); setActive(-1); onValueChange(event.target.value); }}
        onClick={() => { if (!typed) setOpen(true); }}
        onKeyDown={handleKeyDown}
        onBlur={() => { setOpen(false); setActive(-1); }}
      />
      {shown && createPortal(
        <ul ref={listRef} id={listId} className="tag-suggestions" role="listbox" aria-label={typed ? "Matching tags" : "Recent and frequent tags"} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
          {suggestions.map((tag, index) => {
            const start = tag.indexOf(typed);
            return (
              // The press must not take the focus from the box, or its blur would close the list before the click.
              <li key={tag} id={`${listId}-${index}`} role="option" aria-selected={index === activeIndex} aria-label={tag} title={tag} onMouseDown={(event) => event.preventDefault()} onClick={(event) => { event.stopPropagation(); submit(tag); }}>
                {tag.slice(0, start)}<mark>{tag.slice(start, start + typed.length)}</mark>{tag.slice(start + typed.length)}
              </li>
            );
          })}
        </ul>,
        document.body,
      )}
    </>
  );
}

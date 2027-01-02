import { useId, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { Plus, X } from "lucide-react";
import { useTagColorAttribute } from "../tagColors";
import { TagInput } from "./TagInput";

interface TagEditorProps {
  tags: string[];
  availableTags: string[];
  disabled?: boolean;
  busy?: boolean;
  compact?: boolean;
  onFilter?: (tag: string) => void;
  onAdd: (tag: string) => Promise<boolean>;
  onRemove: (tag: string) => Promise<boolean>;
  /** Escape in the field. Without it the focus goes back to the row. */
  onCancel?: () => void;
  /** The typed draft. App owns it, keyed by asset, so it survives the row remounting after a refresh. */
  value: string;
  onValueChange: (value: string) => void;
}

function stopRowEvent(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>): void {
  event.stopPropagation();
}

export function TagEditor({ tags, availableTags, disabled = false, busy = false, compact = false, onFilter, onAdd, onRemove, onCancel, value, onValueChange }: TagEditorProps) {
  const inputId = useId();
  const colorOf = useTagColorAttribute();
  const addPending = useRef(false);

  async function addTag(rawTag: string): Promise<void> {
    const tag = rawTag.trim().toLowerCase();
    if (!tag || tags.some((current) => current.toLowerCase() === tag) || disabled || busy || addPending.current) return;
    addPending.current = true;
    try {
      if (await onAdd(tag)) {
        onValueChange("");
      }
    } finally {
      addPending.current = false;
    }
  }

  async function removeTag(tag: string): Promise<void> {
    if (!disabled && !busy) await onRemove(tag);
  }

  /** Gives up the typed text and goes back to the row. */
  function cancel(input: HTMLInputElement): void {
    onValueChange("");
    if (onCancel) { onCancel(); return; }
    const row = input.closest<HTMLElement>("[data-asset-id]");
    if (row) row.focus({ preventScroll: true });
    else input.blur();
  }

  return (
    <div className={`tag-editor ${compact ? "tag-editor-compact" : ""}`} onClick={stopRowEvent} onKeyDown={stopRowEvent}>
      <div className="tags-content">
        {tags.map((tag) => (
          <span className={`tag-chip ${compact ? "tag-small" : ""}`} key={tag} title={tag} {...colorOf(tag)}>
            <button type="button" className="tag-label-button" disabled={!onFilter} onClick={(event) => { stopRowEvent(event); onFilter?.(tag); }} onKeyDown={stopRowEvent}>{tag}</button>
            <button type="button" className="tag-remove" aria-label={`Remove tag ${tag}`} title={`Remove ${tag}`} disabled={disabled || busy} onClick={(event) => { stopRowEvent(event); void removeTag(tag); }} onKeyDown={stopRowEvent}>
              <X size={compact ? 11 : 12} aria-hidden="true" />
            </button>
          </span>
        ))}
        <div className="tag-add-wrap">
          <label className="sr-only" htmlFor={`tag-input-${inputId}`}>Add tag</label>
          <TagInput
            id={`tag-input-${inputId}`}
            className="tag-add-input"
            label="Add tag"
            value={value}
            onValueChange={onValueChange}
            availableTags={availableTags}
            exclude={tags}
            onSubmit={(tag) => void addTag(tag)}
            onEscape={cancel}
            placeholder={tags.length ? "Add tag" : "Add a tag"}
            disabled={disabled || busy}
          />
          {busy ? <span className="tag-busy" role="status">Saving…</span> : <Plus size={12} className="tag-add-icon" aria-hidden="true" />}
        </div>
      </div>
    </div>
  );
}

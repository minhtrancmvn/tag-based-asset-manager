import { useEffect, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { canEditTags } from "../catalog";
import { havingTag, lackingTag, selectionTags } from "../selectionTags";
import { useTagColorAttribute } from "../tagColors";
import type { Asset } from "../types";
import { TagInput } from "./TagInput";

const SHOWN = 15;

interface SelectionTagsProps {
  selected: readonly Asset[];
  size: string | null;
  availableTags: readonly string[];
  disabled: boolean;
  /** The typed text. App owns it, because typed text holds back an update. */
  value: string;
  onValueChange: (value: string) => void;
  onAdd: (targets: Asset[], tag: string) => void;
  onRemove: (targets: Asset[], tag: string) => void;
  onEscape: () => void;
}

/** The tags of several selected items together, to add to all of them or take off all of them. */
export function SelectionTags({ selected, size, availableTags, disabled, value, onValueChange, onAdd, onRemove, onEscape }: SelectionTagsProps) {
  const colorOf = useTagColorAttribute();
  const tags = useMemo(() => selectionTags(selected), [selected]);
  const [all, setAll] = useState(false);
  const shared = tags.filter(({ count }) => count === selected.length).map(({ tag }) => tag);
  const locked = selected.filter((asset) => !canEditTags(asset)).length;
  // Text nobody can see any more must not hold anything back.
  useEffect(() => () => onValueChange(""), []); // eslint-disable-line react-hooks/exhaustive-deps

  function add(text: string): void {
    const tag = text.trim().toLowerCase();
    if (!tag || disabled) return;
    const targets = lackingTag(selected, tag);
    if (targets.length > 0) onAdd(targets, tag);
    onValueChange("");
  }

  return (
    <section className="selection-tags" aria-label="Tags of the selection">
      <div className="detail-heading"><span>{selected.length.toLocaleString()} items selected</span>{size && <small>{size}</small>}</div>
      {tags.length > 0 && <div className="inspector-tags">
        {(all ? tags : tags.slice(0, SHOWN)).map(({ tag, count }) => {
          const some = count < selected.length;
          return (
            <span key={tag} className={`tag-chip selection-tag${some ? " selection-tag-some" : ""}`} title={some ? `${tag}: ${count} of ${selected.length} items` : `${tag}: all items`} {...colorOf(tag)}>
              <span className="selection-tag-name">{tag}</span>{some && <em>{count.toLocaleString()}</em>}
              {some && <button type="button" className="tag-remove" aria-label={`Add ${tag} to all`} title="Add to all" disabled={disabled || lackingTag(selected, tag).length === 0} onClick={() => onAdd(lackingTag(selected, tag), tag)}><Plus size={12} aria-hidden="true" /></button>}
              <button type="button" className="tag-remove" aria-label={`Remove ${tag} from all`} title={some ? `Remove from the ${count} items` : "Remove from all"} disabled={disabled || havingTag(selected, tag).length === 0} onClick={() => onRemove(havingTag(selected, tag), tag)}><X size={12} aria-hidden="true" /></button>
            </span>
          );
        })}
        {!all && tags.length > SHOWN && <button type="button" className="quiet-button" onClick={() => setAll(true)}>{`Show ${(tags.length - SHOWN).toLocaleString()} more`}</button>}
      </div>}
      <label className="selection-tag-add"><Plus size={14} aria-hidden="true" /><TagInput className="tag-add-input" label="Add a tag to all selected items" value={value} onValueChange={onValueChange} availableTags={availableTags} exclude={shared} onSubmit={add} onEscape={() => { onValueChange(""); onEscape(); }} placeholder="Add a tag to all" disabled={disabled || locked === selected.length} /></label>
      {locked > 0 && <p className="nav-hint">{locked === 1 ? "1 item is left out: its tags can't be changed now." : `${locked.toLocaleString()} items are left out: their tags can't be changed now.`}</p>}
    </section>
  );
}

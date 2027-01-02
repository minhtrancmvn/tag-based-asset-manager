import { Plus } from "lucide-react";
import type { SuggestedTag } from "../suggestedTags";
import { useTagColorAttribute } from "../tagColors";

/** Tags to add with one click. Nothing is added by itself. */
export function SuggestedTags({ suggestions, disabled, onAdd }: { suggestions: readonly SuggestedTag[]; disabled: boolean; onAdd: (tag: string) => void }) {
  const colorOf = useTagColorAttribute();
  if (suggestions.length === 0) return null;
  return (
    <div className="suggested-tags" role="group" aria-label="Suggested tags">
      {suggestions.map(({ tag, why }) => (
        <button key={tag} type="button" className="suggested-tag" {...colorOf(tag)} aria-label={`Add ${tag}, ${why}`} title={`Add ${tag}: ${why}`} disabled={disabled} onClick={() => onAdd(tag)}>
          <Plus size={11} aria-hidden="true" />{tag}
        </button>
      ))}
    </div>
  );
}

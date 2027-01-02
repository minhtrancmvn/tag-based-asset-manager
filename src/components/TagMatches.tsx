import { Tag } from "lucide-react";
import { useTagColorAttribute } from "../tagColors";

/** Above the list while text is typed in the search box: tags that match it, each a click away from being a filter. */
export function TagMatches({ tags, onChoose }: { tags: readonly { tag: string; count: number }[]; onChoose: (tag: string) => void }) {
  const colorOf = useTagColorAttribute();
  if (tags.length === 0) return null;
  return <div className="zip-search tag-matches" role="group" aria-label="Tags that match the search">
    <Tag size={15} aria-hidden="true" />
    <span>Tags</span>
    {tags.map(({ tag, count }) => (
      <button key={tag} type="button" className="tag-chip tag-small" {...colorOf(tag)} onClick={() => onChoose(tag)} title={`List items with the tag ${tag} instead of searching for the text`} aria-label={`Filter by tag ${tag}, ${count} item${count === 1 ? "" : "s"}`}>
        {tag}<span className="tag-match-count">{count}</span>
      </button>
    ))}
  </div>;
}

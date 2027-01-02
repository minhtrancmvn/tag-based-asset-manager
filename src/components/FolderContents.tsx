import { useMemo } from "react";
import { summarizeFolder } from "../folderSummary";
import { plural } from "../plural";
import { useTagColorAttribute } from "../tagColors";
import type { Asset, SearchFilters } from "../types";
import { addRequiredTag } from "../catalog";

const SHOWN_TAGS = 10;

/** What is in the selected folder, each line a way to open the folder with that filter on. */
export function FolderContents({ folder, assets, disabled, onOpen }: { folder: Asset; assets: readonly Asset[]; disabled: boolean; onOpen: (filters: Partial<SearchFilters>) => void }) {
  const path = folder.relativePath === "." ? "" : folder.relativePath;
  const { files, folders, untagged, types, tags } = useMemo(() => summarizeFolder(assets, path), [assets, path]);
  const colorOf = useTagColorAttribute();
  if (files + folders === 0) return null;
  const total = [files > 0 && plural(files, "file"), folders > 0 && plural(folders, "folder")].filter(Boolean).join(", ");
  return (
    <section className="folder-contents" aria-label="Folder contents">
      <div className="detail-heading"><span>Inside</span><small>{total}</small></div>
      <ul>
        {types.map(({ type, label, count }) => <li key={type}><button type="button" disabled={disabled} title={`Open the folder and list only: ${label}`} onClick={() => onOpen({ kind: type })}><span>{label}</span><em>{count.toLocaleString()}</em></button></li>)}
        {untagged > 0 && <li><button type="button" disabled={disabled} title="Open the folder and list what has no tag" onClick={() => onOpen({ view: "untagged" })}><span>Without a tag</span><em>{untagged.toLocaleString()}</em></button></li>}
      </ul>
      {tags.length > 0 && <div className="inspector-tags">
        {tags.slice(0, SHOWN_TAGS).map(({ tag, count }) => <button key={tag} type="button" className="tag-chip" {...colorOf(tag)} disabled={disabled} title={`Open the folder and filter by ${tag}`} onClick={() => onOpen({ query: addRequiredTag("", tag) })}>{tag} <em>{count.toLocaleString()}</em></button>)}
        {tags.length > SHOWN_TAGS && <span className="empty-inspector-tags">{`and ${(tags.length - SHOWN_TAGS).toLocaleString()} more`}</span>}
      </div>}
    </section>
  );
}

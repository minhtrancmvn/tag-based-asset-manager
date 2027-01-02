import { useMemo } from "react";
import { FolderOpen, Tag } from "lucide-react";
import { itemsBelow } from "../folderBrowse";
import { useTagColorAttribute } from "../tagColors";
import type { Asset, SearchFilters } from "../types";
import { FolderContents } from "./FolderContents";
import { NotesText } from "./NotesText";

/** The details panel while nothing is selected: the open folder, or only a hint when there is nothing in it to sum up. */
export function OpenFolderPanel({ folder, libraryName, assets, disabled, onOpen }: {
  folder: Asset | undefined;
  libraryName: string;
  assets: readonly Asset[];
  disabled: boolean;
  onOpen: (folder: Asset, filters: Partial<SearchFilters>) => void;
}) {
  const colorOf = useTagColorAttribute();
  const path = folder === undefined || folder.relativePath === "." ? "" : folder.relativePath;
  const filled = useMemo(() => folder !== undefined && itemsBelow(assets, path).length > 0, [folder, assets, path]);
  if (!folder || !filled) return <div className="inspector-empty"><div className="empty-outline"><Tag size={24} /></div><strong>Nothing selected</strong><p>Select a row to see its tags, notes and file details.</p></div>;
  const notes = folder.notes?.trim();
  return (
    <div className="inspector-body">
      <div className="inspector-icon"><FolderOpen size={26} className="icon-folder" /></div>
      <div className="inspector-label">{path ? "Open folder" : "Library"}</div>
      <h2 title={path ? folder.name : libraryName}>{path ? folder.name : libraryName}</h2>
      {path && <p className="inspector-description">{folder.relativePath}</p>}
      {folder.tags.length > 0 && <div className="inspector-tags">{folder.tags.map((tag) => <span key={tag} className="tag-chip" {...colorOf(tag)}>{tag}</span>)}</div>}
      <FolderContents folder={folder} assets={assets} disabled={disabled} onOpen={(filters) => onOpen(folder, filters)} />
      {notes && <div className="notes-section"><div className="detail-heading notes-heading"><span>Notes</span></div><NotesText key={folder.id} notes={notes} /></div>}
      <p className="inspector-hint open-folder-hint">Select a row to see its tags, notes and file details.</p>
    </div>
  );
}

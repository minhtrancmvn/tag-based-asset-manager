import { ChevronRight, Folder, FolderOpen } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { foldersIn, folderTreeRows, tabStop, treeKey, unfoldTo } from "../folderTreeRows";
import type { Asset } from "../types";

interface FolderTreeProps {
  folders: ReadonlyMap<string, Asset>;
  currentFolder: string;
  shown: boolean;
  onShownChange: (shown: boolean) => void;
  disabled: boolean;
  onOpen: (folder: string) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, folder: Asset) => void;
  /** The same menu from the keyboard, below the line. */
  onMenuKey: (folder: Asset, line: HTMLElement) => void;
}

/** All folders of the library in the sidebar. Items can be dragged onto one, as onto a folder in the list. */
export function FolderTree({ folders, currentFolder, shown, onShownChange, disabled, onOpen, onContextMenu, onMenuKey }: FolderTreeProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [focused, setFocused] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const inside = useMemo(() => shown ? foldersIn(folders.values()) : null, [shown, folders]);
  const rows = useMemo(() => inside ? folderTreeRows(inside, open) : [], [inside, open]);
  const stop = tabStop(rows, focused, currentFolder);

  const line = (path: string) => [...treeRef.current?.children ?? []].find((item): item is HTMLElement => item instanceof HTMLElement && item.dataset.treeFolder === path);

  useEffect(() => { setOpen((now) => unfoldTo(now, currentFolder)); }, [currentFolder]);
  // The open folder is brought into sight once it is unfolded; not again while the user looks around.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (!shown) { revealed.current = null; return; }
    if (revealed.current === currentFolder) return;
    const item = line(currentFolder);
    if (!item && currentFolder !== "") return;
    revealed.current = currentFolder;
    item?.scrollIntoView?.({ block: "nearest" });
  }, [shown, currentFolder, rows]);

  const fold = (path: string) => setOpen((now) => {
    const next = new Set(now);
    if (!next.delete(path)) next.add(path);
    return next;
  });

  return (
    <>
      <button type="button" className="nav-section-label folder-tree-toggle" aria-expanded={shown} disabled={disabled && !shown} onClick={() => onShownChange(!shown)}><ChevronRight className="group-chevron" size={14} aria-hidden="true" />Folders</button>
      {shown && rows.length === 0 && <p className="nav-hint">No folders in this library.</p>}
      {shown && rows.length > 0 && <div ref={treeRef} className="folder-tree" role="tree" aria-label="Folders of this library" data-drop-scroll="">
        {rows.map(({ asset, path, level, hasFolders, open: unfolded }) => (
          <div
            key={path}
            role="treeitem"
            className={`folder-tree-row${path === currentFolder ? " favorite-open" : ""}`}
            style={{ paddingLeft: 4 + (level - 1) * 14 }}
            data-tree-folder={path}
            data-drop-folder={path}
            tabIndex={path === stop ? 0 : -1}
            aria-level={level}
            aria-expanded={hasFolders ? unfolded : undefined}
            aria-selected={path === currentFolder}
            aria-disabled={disabled || undefined}
            aria-label={asset.name}
            title={path}
            onFocus={() => setFocused(path)}
            onClick={() => { if (!disabled) onOpen(path); }}
            onDoubleClick={() => { if (hasFolders) fold(path); }}
            onContextMenu={(event) => onContextMenu(event, asset)}
            onKeyDown={(event) => {
              if (event.metaKey || event.ctrlKey || event.altKey) return;
              if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
                event.preventDefault();
                event.stopPropagation();
                onMenuKey(asset, event.currentTarget);
                return;
              }
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                if (!disabled && !event.repeat) onOpen(path);
                return;
              }
              const result = treeKey(rows, path, event.key);
              if (!result) return;
              event.preventDefault();
              event.stopPropagation();
              if (result.fold !== undefined) fold(result.fold);
              if (result.focus !== undefined) line(result.focus)?.focus();
            }}
          >
            <span className="folder-tree-fold" aria-hidden="true" onClick={(event) => { if (hasFolders) { event.stopPropagation(); fold(path); } }} onDoubleClick={(event) => event.stopPropagation()}>{hasFolders && <ChevronRight size={14} />}</span>
            {path === currentFolder ? <FolderOpen size={14} aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}
            <span className="folder-tree-name">{asset.name}</span>
          </div>
        ))}
      </div>}
    </>
  );
}

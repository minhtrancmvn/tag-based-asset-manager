import { useId, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { EmptyFolder } from "../emptyFolders";
import { plural } from "../plural";
import { useTagColorAttribute } from "../tagColors";
import type { Asset } from "../types";
import { useDialogKeys } from "./useDialogKeys";

const PAGE = 100;

/** Somebody took the trouble to describe it, so it is not chosen on its own. */
const described = ({ tags, notes }: Asset) => tags.length > 0 || Boolean(notes?.trim());

/** Lists folders without files, to delete those that are no longer needed. */
export function EmptyFoldersDialog({ folders, covered, onShow, onDelete, onClose }: {
  folders: readonly EmptyFolder[];
  /** The question before deleting is open above it. */
  covered: boolean;
  onShow: (folder: Asset) => void;
  onDelete: (folders: Asset[]) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const colorOf = useTagColorAttribute();
  const { dialogRef, onKeyDown } = useDialogKeys(false, onClose);
  const [shown, setShown] = useState(PAGE);
  /** What the user changed; everything else follows `described`. */
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map());
  useLayoutEffect(() => { closeRef.current?.focus(); }, []);

  const isChosen = (folder: Asset) => changed.get(folder.id) ?? !described(folder);
  const chosen = folders.filter(({ folder }) => isChosen(folder)).map(({ folder }) => folder);
  const all = chosen.length === folders.length;
  return (
    <div className="dialog-backdrop" inert={covered ? true : undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog empty-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Empty folders</h2><p className="dialog-subtitle">Folders of this library without a single file, also further down.</p></div><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X size={17} /></button></div>
        {folders.length === 0 ? <p role="status">Every folder holds something.</p> : <>
          <div className="empty-choice"><strong role="status">{plural(folders.length, "empty folder")}</strong><button className="quiet-button" type="button" onClick={() => setChanged(new Map(folders.map(({ folder }) => [folder.id, !all])))}>{all ? "Choose none" : "Choose all"}</button></div>
          <ul className="empty-list" aria-label="Empty folders">
            {folders.slice(0, shown).map(({ folder, inside }) => <li key={folder.id}>
              <label>
                <input type="checkbox" checked={isChosen(folder)} aria-label={`Delete ${folder.relativePath}`} onChange={(event) => setChanged(new Map(changed).set(folder.id, event.target.checked))} />
                <span>
                  <span className="empty-path">{folder.relativePath}</span>
                  {(inside > 0 || folder.notes?.trim()) && <small>{[inside > 0 && `with ${plural(inside, "empty folder")} in it`, folder.notes?.trim() && "has notes"].filter(Boolean).join(" · ")}</small>}
                  {folder.tags.length > 0 && <span className="duplicate-tags">{folder.tags.map((tag) => <span className="tag-chip" key={tag} {...colorOf(tag)}>{tag}</span>)}</span>}
                </span>
              </label>
              <button className="quiet-button" type="button" aria-label={`Show ${folder.relativePath}`} onClick={() => onShow(folder)}>Show</button>
            </li>)}
          </ul>
          {folders.length > shown && <button type="button" className="quiet-button" onClick={() => setShown(shown + PAGE)}>Show more ({folders.length - shown})</button>}
          <p className="dialog-hint">Folders that the scan could not read, or that hold links, are not listed. Files that only the system keeps there, such as .DS_Store, go along.</p>
        </>}
        <div className="dialog-actions">
          <button ref={closeRef} className="secondary-button" type="button" onClick={onClose}>Close</button>
          {folders.length > 0 && <button className="danger-button" type="button" disabled={chosen.length === 0} onClick={() => onDelete(chosen)}>{chosen.length === 0 ? "Delete…" : `Delete ${plural(chosen.length, "folder")}…`}</button>}
        </div>
      </section>
    </div>
  );
}

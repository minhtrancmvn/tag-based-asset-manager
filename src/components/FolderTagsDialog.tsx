import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { foldersIn, likelyGroup, planFolderTags, showsPaths } from "../folderTags";
import { plural } from "../plural";
import type { TagChangeRequest } from "../tagUndo";
import type { Asset } from "../types";
import { PagedList } from "./PagedList";
import { TagInput } from "./TagInput";
import { useDialogKeys } from "./useDialogKeys";

interface FolderTagsDialogProps {
  /** The chosen folders and all rows as they are now; the list may be read again while the dialog is open. */
  folders: readonly Asset[];
  assets: readonly Asset[];
  availableTags: readonly string[];
  busy: boolean;
  onCancel: () => void;
  /** Saves the tags and closes the dialog, or says why not all of them were saved. */
  onConfirm: (changes: TagChangeRequest[]) => Promise<string | null>;
}

/** Gives the files of each folder a tag with the folder's name: what is in "toys" gets `category:toys`. */
export function FolderTagsDialog({ folders, assets, availableTags, busy, onCancel, onConfirm }: FolderTagsDialogProps) {
  const titleId = useId();
  const groupId = useId();
  const { dialogRef, onKeyDown } = useDialogKeys(busy, onCancel);
  const inner = useMemo(() => foldersIn(assets, folders), [assets, folders]);
  const [deeper, setDeeper] = useState(false);
  const used = deeper && inner.length > 0 ? inner : folders;
  const [typedGroup, setTypedGroup] = useState<string | null>(null);
  const group = typedGroup ?? likelyGroup(used, availableTags);
  const [values, setValues] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const groups = useMemo(() => [...new Set(availableTags.flatMap((tag) => tag.indexOf(":") > 0 ? [tag.slice(0, tag.indexOf(":"))] : []))].sort(), [availableTags]);
  const { rows, changes } = useMemo(() => planFolderTags(used, assets, group, values, availableTags), [used, assets, group, values, availableTags]);
  const paths = showsPaths(used);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { document.getElementById(groupId)?.focus(); }, [groupId]);
  // The button is disabled while the tags are saved and loses the focus with it.
  useEffect(() => { if (error && !busy) confirmRef.current?.focus(); }, [error, busy]);

  function chooseGroup(text: string): void {
    setError(null);
    setTypedGroup(text);
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy || changes.length === 0) return;
    setError(null);
    setError(await onConfirm(changes));
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section ref={dialogRef} className="workflow-dialog sort-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Tag files by their folder</h2><p className="dialog-subtitle">All files in a folder, also further down, get a tag with its name. Files that already have a tag of the group keep theirs.</p></div><button className="icon-button" type="button" aria-label="Close" onClick={onCancel} disabled={busy}><X size={17} /></button></div>
        <form onSubmit={(event) => void submit(event)}>
          <label className="dialog-field">Tag group <TagInput id={groupId} label="Tag group" value={group} disabled={busy} availableTags={groups} exclude={[group]} placeholder="None: the tag is only the folder's name" onValueChange={chooseGroup} onSubmit={chooseGroup} /></label>
          {inner.length > 0 && <label className="name-tags-folders"><input type="checkbox" checked={deeper} disabled={busy} onChange={(event) => { setError(null); setDeeper(event.target.checked); }} /> Use the {plural(inner.length, "folder")} inside {folders.length === 1 ? "it" : "them"} instead</label>}
          <div className="sort-plan">
            <p className="dialog-hint" role="status">{changes.length > 0 ? `${plural(changes.length, "file")} ${changes.length === 1 ? "gets" : "get"} a tag.` : "No file gets a tag."}</p>
            <PagedList label="Folders" noun="folders" items={rows} render={({ folder, value, tag, files, have }) => (
              <li key={folder.id} className="folder-tag-row">
                <span title={folder.relativePath}>{paths ? folder.relativePath : folder.name}</span>
                <input aria-label={`Tag for the files in ${folder.relativePath}`} value={value} disabled={busy} placeholder="No tag" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                  onChange={(event) => { setError(null); setValues(new Map(values).set(folder.id, event.target.value)); }} />
                <span className="sort-count" title={tag ?? undefined}>{tag === null ? "left out" : plural(files.length, "file")}{have > 0 && <small>{have} {have === 1 ? "has" : "have"} one</small>}</span>
              </li>
            )} />
          </div>
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
            <button ref={confirmRef} className="primary-button" type="submit" disabled={busy || changes.length === 0}>{busy ? "Saving…" : "Add tags"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

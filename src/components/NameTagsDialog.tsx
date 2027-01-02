import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { choiceKey, doubtSummary, findNameTags, isChosen, nameTagChanges, nameTagsSummary, shownName, type FoundTag, type NameMatch } from "../nameTags";
import { useSingleGroupsHere } from "../singleGroups";
import { plural } from "../plural";
import type { TagChangeRequest } from "../tagUndo";
import type { Asset } from "../types";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

interface NameTagsDialogProps {
  /** The chosen items as they are now; the list may be read again while the dialog is open. */
  assets: readonly Asset[];
  availableTags: readonly string[];
  busy: boolean;
  onCancel: () => void;
  /** Saves the tags and closes the dialog, or says why not all of them were saved. */
  onConfirm: (changes: TagChangeRequest[]) => Promise<string | null>;
}

/** The name with the found word marked. */
function MarkedName({ match }: { match: NameMatch }) {
  const { asset, text, inFolder } = match;
  return <span className="name-tag-name" title={asset.relativePath}>{inFolder && `${shownName(asset)} in `}{text.slice(0, match.start)}<mark>{text.slice(match.start, match.end)}</mark>{text.slice(match.end)}</span>;
}

/** Adds tags of the library that stand in the names of the chosen items. */
export function NameTagsDialog({ assets, availableTags, busy, onCancel, onConfirm }: NameTagsDialogProps) {
  const titleId = useId();
  const { dialogRef, onKeyDown } = useDialogKeys(busy, onCancel);
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const singles = useSingleGroupsHere();
  const [inFolders, setInFolders] = useState(false);
  const canLookInFolders = useMemo(() => assets.some((asset) => asset.relativePath.includes("/")), [assets]);
  const { found, blocked } = useMemo(() => findNameTags(assets, availableTags, singles, inFolders), [assets, availableTags, singles, inFolders]);
  const changes = useMemo(() => nameTagChanges(found, choices), [found, choices]);
  const single = assets.length === 1;
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { (dialogRef.current?.querySelector<HTMLElement>(".name-tags input") ?? dialogRef.current?.querySelector<HTMLElement>(".secondary-button"))?.focus(); }, [dialogRef]);
  // The button is disabled while the tags are saved and loses the focus with it.
  useEffect(() => { if (error && !busy) confirmRef.current?.focus(); }, [error, busy]);

  function choose(tag: string, matches: readonly NameMatch[], on: boolean): void {
    setError(null);
    setChoices((now) => new Map([...now, ...matches.map((match) => [choiceKey(tag, match.asset), on] as const)]));
  }

  function toggleOpen(tag: string): void {
    const next = new Set(open);
    if (!next.delete(tag)) next.add(tag);
    setOpen(next);
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy || changes.length === 0) return;
    setError(null);
    setError(await onConfirm(changes));
  }

  function tagRow({ tag, matches }: FoundTag) {
    const on = matches.filter((match) => isChosen(choices, tag, match)).length;
    const isOpen = open.has(tag);
    const doubt = doubtSummary(matches);
    const count = on === 0 || on === matches.length ? plural(matches.length, "item") : `${on} of ${plural(matches.length, "item")}`;
    return <li key={tag}>
      <div className="name-tag-row">
        <label>
          <input type="checkbox" checked={on === matches.length} ref={(box) => { if (box) box.indeterminate = on > 0 && on < matches.length; }} disabled={busy} aria-label={`Add ${tag}`} onChange={() => choose(tag, matches, on < matches.length)} />
          <span><strong>{tag}</strong>{doubt && <small>{doubt}</small>}</span>
        </label>
        {single ? <MarkedName match={matches[0]!} /> : <button className="quiet-button" type="button" aria-expanded={isOpen} aria-label={`${count} for ${tag}`} onClick={() => toggleOpen(tag)}>{count} {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}
      </div>
      {isOpen && !single && <PagedList label={`Items for ${tag}`} noun="items" items={matches} render={(match) => <li key={match.asset.id}>
        <label><input type="checkbox" checked={isChosen(choices, tag, match)} disabled={busy} aria-label={`Add ${tag} to ${match.asset.relativePath}`} onChange={(event) => choose(tag, [match], event.target.checked)} /><span><MarkedName match={match} />{match.doubt && <small>{match.doubt}</small>}</span></label>
      </li>} />}
    </li>;
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section ref={dialogRef} className="workflow-dialog name-tags-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>{single ? "Tags from the name" : `Tags from the names of ${assets.length} items`}</h2><p className="dialog-subtitle">Tags you already use that stand in {single ? "this name" : "these names"}{inFolders ? " or folder names" : ""}. Unclear ones start unticked.</p></div><button className="icon-button" type="button" aria-label="Close tags from names" onClick={onCancel} disabled={busy}><X size={17} /></button></div>
        <form onSubmit={(event) => void submit(event)}>
          {canLookInFolders && <label className="name-tags-folders"><input type="checkbox" checked={inFolders} disabled={busy} onChange={(event) => { setError(null); setInFolders(event.target.checked); }} /> Also look in the names of the folders {single ? "it is" : "they are"} in</label>}
          {found.length > 0 && <div className="name-tags"><ul aria-label="Tags found">{found.map(tagRow)}</ul></div>}
          <p className="dialog-hint" role="status">{found.length > 0 ? nameTagsSummary(changes.length, assets.length, blocked)
            : blocked === assets.length ? `${single ? "This item" : "These items"} can't be changed.`
            : `No further tag found. Only tags that this library already uses are looked for.${blocked > 0 ? ` ${plural(blocked, "item")} can't be changed.` : ""}`}</p>
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>{found.length > 0 ? "Cancel" : "Close"}</button>
            {found.length > 0 && <button ref={confirmRef} className="primary-button" type="submit" disabled={busy || changes.length === 0}>{busy ? "Saving…" : "Add tags"}</button>}
          </div>
        </form>
      </section>
    </div>
  );
}

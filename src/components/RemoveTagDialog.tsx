import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import type { AppError } from "../types";
import { plural } from "../plural";
import { useDialogKeys } from "./useDialogKeys";

interface RemoveTagDialogProps {
  tag: string;
  /** For a whole group, its tags; `tag` is then the group as in a query, `status:`. */
  group: readonly string[] | null;
  /** How many items lose a tag. */
  count: number;
  /** Items that have it but can't be changed: missing ones and ones with a metadata problem. */
  skipped: number;
  /** Names of this library's saved searches that use the tag. */
  searches: readonly string[];
  busy: boolean;
  error: AppError | null;
  onCancel: () => void;
  onConfirm: () => Promise<boolean>;
}

/** More tags of a group than this are only counted. */
const MOST_NAMED = 20;

/** Asks before a tag, or every tag of a group, is taken off all items of the library. */
export function RemoveTagDialog({ tag, group, count, skipped, searches, busy, error, onCancel, onConfirm }: RemoveTagDialogProps) {
  const titleId = useId();
  const name = tag.slice(0, -1);
  const [failed, setFailed] = useState(false);
  const { dialogRef, onKeyDown } = useDialogKeys(busy, onCancel);
  useEffect(() => { dialogRef.current?.querySelector<HTMLElement>(".secondary-button")?.focus(); }, [dialogRef]);

  async function removeTag(): Promise<void> {
    if (busy || count === 0) return;
    setFailed(false);
    if (!await onConfirm()) setFailed(true);
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section ref={dialogRef} className="workflow-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><h2 id={titleId}>{group ? `Remove all ${name} tags` : `Remove tag ${tag}`}</h2><button className="icon-button" type="button" aria-label="Close" onClick={onCancel} disabled={busy}><X size={17} /></button></div>
        <p>{count === 0 ? group ? "No item that can be changed has such a tag." : "No item that can be changed has this tag." : `Takes ${group ? plural(group.length, "tag") : "the tag"} off ${plural(count, "item")} in the whole library, not only in the open folder. Files, folders and other tags stay. You can undo it below the list.`}</p>
        {group && group.length > 0 && <p className="dialog-hint">{group.length > MOST_NAMED ? `${group.slice(0, MOST_NAMED).join(", ")} and ${group.length - MOST_NAMED} more` : group.join(", ")}</p>}
        {skipped > 0 && <p className="dialog-hint">{plural(skipped, "item")} {skipped === 1 ? "keeps" : "keep"} {group ? "them" : "it"}, because {skipped === 1 ? "it is" : "they are"} missing or {skipped === 1 ? "has" : "have"} a metadata problem.</p>}
        {searches.length > 0 && <p className="dialog-hint">Saved searches that use {group ? "them" : "it"} stay as they are: {searches.join(", ")}.</p>}
        {failed && <div className="dialog-error" role="alert">{error ? <><strong>{error.message}</strong>{error.path && <p>{error.path}</p>}</> : group ? "The tags were not removed from all items." : "The tag was not removed from all items."} The number above is what is left.</div>}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="danger-button" type="button" onClick={() => void removeTag()} disabled={busy || count === 0}>{busy ? "Removing…" : `Remove from ${plural(count, "item")}`}</button>
        </div>
      </section>
    </div>
  );
}

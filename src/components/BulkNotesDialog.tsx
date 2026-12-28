import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { additionSummary, planNotesAddition } from "../bulkNotes";
import type { NotesChangeRequest } from "../notesUndo";
import { plural } from "../plural";
import type { Asset } from "../types";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

interface BulkNotesDialogProps {
  /** The chosen items as they are now; the list may be read again while the dialog is open. */
  assets: readonly Asset[];
  busy: boolean;
  onCancel: () => void;
  /** Saves the notes and closes the dialog, or says why not all of them were saved. */
  onConfirm: (changes: NotesChangeRequest[]) => Promise<string | null>;
}

function Problem({ title, assets }: { title: string; assets: readonly Asset[] }) {
  return assets.length === 0 ? null : <div className="move-outcome-group" role="alert"><strong>{title}</strong><PagedList label={title} noun="items" items={assets} render={(asset) => <li key={asset.id}><span>{asset.relativePath}</span></li>} /></div>;
}

/** Adds one text to the notes of several items. */
export function BulkNotesDialog({ assets, busy, onCancel, onConfirm }: BulkNotesDialogProps) {
  const titleId = useId();
  const { dialogRef, onKeyDown } = useDialogKeys(busy, onCancel);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const plan = useMemo(() => planNotesAddition(text, assets), [text, assets]);
  const ready = plan.changes.length > 0 && plan.blocked.length === 0 && plan.tooLong.length === 0;

  useEffect(() => { fieldRef.current?.focus(); }, []);
  // The field is disabled while the notes are saved and loses the focus with it.
  useEffect(() => { if (error && !busy) fieldRef.current?.focus(); }, [error, busy]);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy || !ready) return;
    setError(null);
    setError(await onConfirm(plan.changes));
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section ref={dialogRef} className="workflow-dialog bulk-notes-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Add notes to {plural(assets.length, "item")}</h2><p className="dialog-subtitle">The text is added to each item. Notes that are already there stay above it.</p></div><button className="icon-button" type="button" aria-label="Close add notes" onClick={onCancel} disabled={busy}><X size={17} /></button></div>
        <form onSubmit={(event) => void submit(event)}>
          <label className="dialog-field">Text to add<textarea ref={fieldRef} rows={5} value={text} onChange={(event) => { setText(event.target.value); setError(null); }} disabled={busy} /></label>
          <p className="dialog-hint" role="status">{additionSummary(plan)}</p>
          <Problem title="These items can't be changed. Take them out of the selection first." assets={plan.blocked} />
          <Problem title="The notes of these items would be longer than 64 KiB. Shorten the text." assets={plan.tooLong} />
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
            <button className="primary-button" type="submit" disabled={busy || !ready}>{busy ? "Saving…" : "Add notes"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

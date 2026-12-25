import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { NAME_PROBLEM_TEXT, freeName, nameProblem, sameName } from "../assetName";
import type { Asset } from "../types";
import type { NewFolderOutcome } from "../useLibrary";
import { useDialogKeys } from "./useDialogKeys";

interface NewFolderDialogProps {
  /** Where the folder goes, as the user knows it. */
  parentName: string;
  /** What is in that folder now, Missing entries included. */
  siblings: readonly Asset[];
  busy: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<NewFolderOutcome>;
}

export function NewFolderDialog({ parentName, siblings, busy, onClose, onCreate }: NewFolderDialogProps) {
  const titleId = useId();
  const problemId = useId();
  const [name, setName] = useState(() => freeName("New folder", siblings));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabled = busy || submitting;
  const { dialogRef, onKeyDown } = useDialogKeys(disabled, onClose);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);
  // The field is disabled while the folder is made and loses the focus with it.
  useEffect(() => { if (error && !disabled) inputRef.current?.focus(); }, [error, disabled]);

  const found = nameProblem(name);
  const other = siblings.find((item) => sameName(item.name, name));
  const problem = found ? NAME_PROBLEM_TEXT[found]
    : !other ? null
      : other.status === "missing" ? "The tags of a missing item with this name are still here. Reconnect or remove that entry first."
        : "An item in this folder already has this name.";

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || problem) return;
    setError(null);
    setSubmitting(true);
    const outcome = await onCreate(name);
    setSubmitting(false);
    if (outcome.status === "refused") setError([outcome.error.message, outcome.error.details].filter(Boolean).join(" "));
    else if (outcome.status === "unavailable") setError("The folder can't be made right now. Try again.");
    else onClose();
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>New folder</h2><p className="dialog-subtitle">In {parentName}</p></div><button className="icon-button" type="button" aria-label="Close new folder" onClick={onClose} disabled={disabled}><X size={17} /></button></div>
        <form onSubmit={(event) => void submit(event)}>
          <label className="dialog-field">Name<input ref={inputRef} value={name} onChange={(event) => { setName(event.target.value); setError(null); }} disabled={disabled} aria-invalid={problem !== null} aria-describedby={problem ? problemId : undefined} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} /></label>
          <div id={problemId} className="rename-problem" role="status">{problem}</div>
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onClose} disabled={disabled}>Cancel</button>
            <button className="primary-button" type="submit" disabled={disabled || problem !== null}>{submitting ? "Making…" : "Make folder"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

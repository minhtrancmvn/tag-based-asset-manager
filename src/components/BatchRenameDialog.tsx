import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { VideoSubtitles } from "../assetName";
import { planRename, type RenameRequest, type RenameRule } from "../batchRename";
import type { Asset, AssetMoveResult } from "../types";
import type { AssetMoveOutcome } from "../useLibrary";
import { MoveOutcome, SubtitleChoice, isComplete } from "./MoveOutcome";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

interface BatchRenameDialogProps {
  /** The selected items in the order of the list. */
  targets: readonly Asset[];
  /** All items of their folder. */
  siblings: readonly Asset[];
  /** Subtitle files of the selected videos, also the ones that are selected themselves. */
  subtitles: VideoSubtitles;
  busy: boolean;
  onClose: () => void;
  onRename: (renames: RenameRequest[]) => Promise<AssetMoveOutcome>;
}

const count = (number: number) => `${number} ${number === 1 ? "item" : "items"}`;

export function BatchRenameDialog({ targets, siblings, subtitles, busy, onClose, onRename }: BatchRenameDialogProps) {
  const titleId = useId();
  const [kind, setKind] = useState<RenameRule["kind"]>("replace");
  const [find, setFind] = useState("");
  const [replacement, setReplacement] = useState("");
  const [added, setAdded] = useState("");
  const [where, setWhere] = useState<"before" | "after">("before");
  const [numbered, setNumbered] = useState<"new" | "current">("new");
  const [newName, setNewName] = useState("");
  const [start, setStart] = useState("1");
  const [withSubtitles, setWithSubtitles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ targets: Asset[]; result: AssetMoveResult } | null>(null);
  const disabled = busy || submitting;
  const { dialogRef, onKeyDown } = useDialogKeys(disabled, onClose);
  const firstRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { firstRef.current?.focus(); }, []);
  useEffect(() => { if (outcome) closeRef.current?.focus(); }, [outcome]);
  // The fields are disabled while the rename runs and lose the focus with it.
  useEffect(() => { if (error && !disabled) firstRef.current?.focus(); }, [error, disabled]);

  const startNumber = /^\d{1,6}$/.test(start.trim()) ? Number(start) : null;
  const plan = useMemo(() => {
    const rule: RenameRule = kind === "replace" ? { kind, find, replacement }
      : kind === "add" ? { kind, text: added, where }
      : { kind, text: newName, name: numbered, start: startNumber ?? 1 };
    const along = withSubtitles ? subtitles.along : [];
    const follows = new Set(along.map((asset) => asset.id));
    return planRename(rule, targets.filter((asset) => !follows.has(asset.id)), along, siblings);
  }, [kind, find, replacement, added, where, newName, numbered, startNumber, withSubtitles, subtitles, targets, siblings]);
  const badStart = kind === "number" && startNumber === null;
  const ready = plan.changed > 0 && plan.problems === 0 && !badStart;
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setError(null); };

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || !ready) return;
    setError(null);
    setSubmitting(true);
    const answer = await onRename(plan.renames);
    setSubmitting(false);
    if (answer.status === "refused") setError([answer.error.message, answer.error.details].filter(Boolean).join(" "));
    else if (answer.status === "unavailable") setError("The items can't be renamed right now. Try again.");
    else if (answer.status === "done" && !isComplete(answer.result)) setOutcome({ targets: plan.renames.flatMap(({ asset, subtitles: along }) => [asset, ...along]), result: answer.result });
    else onClose();
  }

  const textField = (label: string, value: string, set: (value: string) => void, first = false) => (
    <label className="dialog-field">{label}<input ref={first ? firstRef : undefined} value={value} onChange={(event) => edit(set)(event.target.value)} disabled={disabled} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} /></label>
  );

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog batch-rename" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Rename {count(targets.length)}</h2><p className="dialog-subtitle">Tags and notes stay with the items. Extensions don't change.</p></div><button className="icon-button" type="button" aria-label="Close rename" onClick={onClose} disabled={disabled}><X size={17} /></button></div>
        {outcome ? <>
          <MoveOutcome targets={outcome.targets} result={outcome.result} action="renamed" />
          <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
        </> : <form onSubmit={(event) => void submit(event)}>
          <div className={`batch-rename-fields batch-rename-${kind}`}>
            <label className="dialog-field">Change<select value={kind} disabled={disabled} onChange={(event) => edit(setKind)(event.target.value as RenameRule["kind"])}><option value="replace">Replace text</option><option value="add">Add text</option><option value="number">Number</option></select></label>
            {kind === "replace" && <>{textField("Find", find, setFind, true)}{textField("Replace with", replacement, setReplacement)}</>}
            {kind === "add" && <>{textField("Text", added, setAdded, true)}<label className="dialog-field">Place<select value={where} disabled={disabled} onChange={(event) => edit(setWhere)(event.target.value as typeof where)}><option value="before">Before the name</option><option value="after">After the name</option></select></label></>}
            {kind === "number" && <>
              <label className="dialog-field">Format<select value={numbered} disabled={disabled} onChange={(event) => edit(setNumbered)(event.target.value as typeof numbered)}><option value="new">Name and number</option><option value="current">Number and old name</option></select></label>
              {numbered === "new" && textField("New name", newName, setNewName, true)}
              <label className="dialog-field">Start at<input ref={numbered === "current" ? firstRef : undefined} inputMode="numeric" value={start} aria-invalid={badStart} onChange={(event) => edit(setStart)(event.target.value)} disabled={disabled} autoComplete="off" /></label>
            </>}
          </div>
          <SubtitleChoice subtitles={subtitles} action="rename" checked={withSubtitles} disabled={disabled} onChange={edit(setWithSubtitles)} />
          <div className="batch-rename-preview">
            <p className={badStart || plan.problems > 0 ? "rename-problem" : "dialog-hint"} role="status">{badStart ? "Start at a whole number." : plan.problems > 0 ? `${plan.problems} of ${plan.changed} new names can't be used.` : plan.changed === 0 ? "No name changes yet." : `${plan.changed} of ${plan.rows.length} names change.`}</p>
            <PagedList label="Current and new names" noun="names" items={plan.rows} render={({ asset, newName: next, changed, problem }) => (
              <li key={asset.id} className={changed ? undefined : "batch-rename-same"}><span>{asset.name}</span><span>{changed ? next === "" ? "(no name)" : next : "stays the same"}</span>{problem && <em>{problem}</em>}</li>
            )} />
          </div>
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onClose} disabled={disabled}>Cancel</button>
            <button className="primary-button" type="submit" disabled={disabled || !ready}>{submitting ? "Renaming…" : plan.changed === 0 ? "Rename" : `Rename ${count(plan.changed)}`}</button>
          </div>
        </form>}
      </section>
    </div>
  );
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { formatSize } from "../catalog";
import { plural } from "../plural";
import type { AppError, DroppedItem, DropResult, LibraryMoveProgress } from "../types";
import type { AddDroppedOutcome, PreviewDropOutcome } from "../useLibrary";
import { MoveProgress } from "./MoveProgress";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

interface AddDroppedDialogProps {
  folderName: string;
  /** Looks at the items. Changes nothing. */
  onPreview: () => Promise<PreviewDropOutcome>;
  onAdd: (unpack: boolean, onProgress: (progress: LibraryMoveProgress) => void) => Promise<AddDroppedOutcome>;
  /** Stops the preview or the copying. The call's own answer settles whether it did. */
  onStop: () => void;
  onClose: () => void;
}

type Step =
  | { kind: "reading" }
  | { kind: "ready" }
  | { kind: "adding"; progress: LibraryMoveProgress | null }
  | { kind: "partly"; result: DropResult }
  | { kind: "failed" };

const CANT_NOW = "The items can't be added right now. Close this and choose them again.";
const contents = (item: DroppedItem) => item.kind === "folder" ? `Folder, ${plural(item.files, "file")}, ${formatSize(item.sizeBytes)}` : formatSize(item.sizeBytes);
const details = (item: DroppedItem) => [
  item.from && `From ${item.from}`,
  item.note && `Added as a ZIP file, because ${item.note}`,
  item.newName && `The name is taken, so it is added as ${item.newName}`,
  contents(item),
].filter(Boolean).join(" · ");
const errorText = (error: AppError) => [error.message, error.details].filter(Boolean).join(": ");

/** Asks before dropped or chosen files are copied into the library, and shows how that goes. */
export function AddDroppedDialog({ folderName, onPreview, onAdd, onStop, onClose }: AddDroppedDialogProps) {
  const titleId = useId();
  const [step, setStep] = useState<Step>({ kind: "reading" });
  const [found, setFound] = useState<{ items: DroppedItem[]; unpacked: DroppedItem[] | null }>({ items: [], unpacked: null });
  const [unpack, setUnpack] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const running = step.kind === "reading" || step.kind === "adding";
  const finishing = step.kind === "adding" && step.progress?.finishing === true;
  const { dialogRef, onKeyDown } = useDialogKeys(false, stopOrClose);
  const mainRef = useRef<HTMLButtonElement>(null);
  const started = useRef(false);
  const stopped = useRef(false);

  function stopOrClose(): void {
    if (!running) { onClose(); return; }
    if (stopped.current || finishing) return;
    stopped.current = true;
    setStopping(true);
    onStop();
  }

  useEffect(() => {
    // Strict mode runs effects twice.
    if (started.current) return;
    started.current = true;
    void (async () => {
      const outcome = await onPreview();
      // A stop can come too late for native; it still means Cancel.
      if (stopped.current || outcome.status === "cancelled" || outcome.status === "stale") { onClose(); return; }
      if (outcome.status === "ready") { setFound(outcome); setStep({ kind: "ready" }); return; }
      setError(outcome.status === "failed" ? errorText(outcome.error) : CANT_NOW);
      setStep({ kind: "failed" });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The button that had the focus is gone with its step. Before paint, or it could undo a quick Tab.
  useLayoutEffect(() => { (mainRef.current && !mainRef.current.disabled ? mainRef.current : dialogRef.current)?.focus(); }, [step.kind, stopping, finishing, dialogRef]);

  async function add(): Promise<void> {
    setError(null);
    stopped.current = false;
    setStep({ kind: "adding", progress: null });
    const outcome = await onAdd(unpack, (progress) => setStep((current) => current.kind === "adding" ? { ...current, progress } : current));
    setStopping(false);
    if (outcome.status === "done") {
      if (outcome.result.notAdded.length === 0) onClose();
      else setStep({ kind: "partly", result: outcome.result });
    } else if (outcome.status === "refused" || outcome.status === "unavailable") {
      setError(outcome.status === "refused" ? `${errorText(outcome.error).replace(/[^.!?]$/, "$&.")} Nothing was added.` : CANT_NOW);
      setStep({ kind: "ready" });
    } else onClose();
  }

  const items = step.kind !== "ready" ? [] : unpack && found.unpacked ? found.unpacked : found.items;
  const good = items.filter((item) => item.problem === null);
  const bad = items.filter((item) => item.problem !== null);

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !running) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog add-dropped" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Add to library</h2><p className="dialog-subtitle">To {folderName}</p></div><button className="icon-button" type="button" aria-label="Close add to library" onClick={onClose} disabled={running}><X size={17} /></button></div>
        {step.kind === "reading" && <p className="bulk-target-summary" role="status">{stopping ? "Stopping…" : "Looking at the items…"}</p>}
        {step.kind === "adding" && <MoveProgress label="Copy progress" progress={step.progress} stopping={stopping} />}
        {step.kind === "ready" && found.unpacked?.some((item) => item.from !== null) && <label className="duplicate-adds"><input type="checkbox" checked={unpack} onChange={(event) => setUnpack(event.target.checked)} /> <span>Unpack ZIP files</span></label>}
        {good.length > 0 && <>
          <PagedList label="Items to add" noun="items" items={good} render={(item, index) => <li key={index}><span>{item.name}</span> <em>{details(item)}</em></li>} />
          <p className="dialog-hint">{good.length === 1 ? "It is copied. The original stays where it is." : "They are copied. The originals stay where they are."}</p>
        </>}
        {bad.length > 0 && <div className="move-outcome-group"><strong>Can't be added</strong><PagedList label="Items that can't be added" noun="items" items={bad} render={(item, index) => <li key={index}><span>{item.name}</span> <em>{item.problem}</em></li>} /></div>}
        {step.kind === "partly" && <>
          <p className="bulk-target-summary" role="status">{step.result.added.length} of {plural(step.result.added.length + step.result.notAdded.length, "item")} added.</p>
          <div className="move-outcome-group"><strong>Not added</strong><PagedList label="Items not added" noun="items" items={step.result.notAdded} render={(item, index) => <li key={index}><span>{item.name}</span> <em>{item.reason}</em></li>} /></div>
        </>}
        {error && <div className="dialog-error" role="alert">{error}</div>}
        <div className="dialog-actions">
          {running && <button ref={mainRef} className="secondary-button" type="button" onClick={stopOrClose} disabled={stopping || finishing}>{step.kind === "reading" ? "Cancel" : "Stop"}</button>}
          {step.kind === "ready" && good.length > 0 && <>
            <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
            <button ref={mainRef} className="primary-button" type="button" onClick={() => void add()}>Add {plural(good.length, "item")}</button>
          </>}
          {(step.kind === "partly" || step.kind === "failed" || (step.kind === "ready" && good.length === 0)) && <button ref={mainRef} className="primary-button" type="button" onClick={onClose}>Close</button>}
        </div>
      </section>
    </div>
  );
}

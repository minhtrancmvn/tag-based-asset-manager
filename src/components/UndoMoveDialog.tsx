import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import type { Asset, AssetMoveResult, BulkTagResult } from "../types";
import { MoveOutcome } from "./MoveOutcome";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

/** Why an undo didn't happen, or what it left behind. */
export type UndoFailure =
  | { problem: string }
  | { kind: "rename" | "move"; targets: Asset[]; result: AssetMoveResult }
  | { kind: "tags"; targets: Asset[]; result: BulkTagResult };

/** What an undone tag edit that stopped halfway did. */
function TagOutcome({ targets, result }: { targets: readonly Asset[]; result: BulkTagResult }) {
  const back = new Set(result.assets.map((asset) => asset.id));
  const left = targets.filter((asset) => !back.has(asset.id));
  const { error } = result;
  return (
    <>
      <p className="bulk-target-summary" role="status">{back.size} of {targets.length} {targets.length === 1 ? "item" : "items"} changed back.</p>
      {error && <div className="dialog-error" role="alert">{error.details ?? error.message}{error.path && <> <code>{error.path}</code></>}</div>}
      {left.length > 0 && <div className="move-outcome-group"><strong>Tags not changed back</strong><PagedList label="Items not changed back" noun="items" items={left} render={(asset) => <li key={asset.id}><span>{asset.relativePath}</span></li>} /></div>}
    </>
  );
}

export function UndoMoveDialog({ failure, onClose }: { failure: UndoFailure; onClose: () => void }) {
  const titleId = useId();
  const { dialogRef, onKeyDown } = useDialogKeys(false, onClose);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>{"problem" in failure ? "Can't undo" : "Undo didn't finish"}</h2></div><button className="icon-button" type="button" aria-label="Close undo" onClick={onClose}><X size={17} /></button></div>
        {"problem" in failure
          ? <div className="dialog-error" role="alert">{failure.problem} Nothing was changed.</div>
          : failure.kind === "tags" ? <TagOutcome targets={failure.targets} result={failure.result} />
          : <MoveOutcome targets={failure.targets} result={failure.result} action={failure.kind === "rename" ? "renamed back" : "moved back"} />}
        <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
      </section>
    </div>
  );
}

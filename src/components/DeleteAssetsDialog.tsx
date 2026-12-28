import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import type { VideoSubtitles } from "../assetName";
import type { Asset } from "../types";
import { SubtitleChoice } from "./MoveOutcome";

interface DeleteAssetsDialogProps {
  assets: Asset[];
  /** The subtitle files of the videos among `assets`. */
  subtitles: VideoSubtitles;
  /** Whether the subtitle files are chosen at the start. */
  subtitlesToo?: boolean;
  /** Says which tags the staying copies of duplicates get. */
  addedText?: string | null;
  busy: boolean;
  onCancel: () => void;
  /** `false`: it did not finish and some items may have moved. */
  onConfirm: (assets: Asset[], subtitles: Asset[]) => Promise<boolean | "nothing-moved">;
}

/** Two-step confirmation; native trash never runs before explicit confirm. */
export function DeleteAssetsDialog({ assets, subtitles, subtitlesToo = true, addedText = null, busy, onCancel, onConfirm }: DeleteAssetsDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [withSubtitles, setWithSubtitles] = useState(subtitlesToo);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabled = busy || submitting;
  const along = withSubtitles ? subtitles.along : [];
  // The videos first: if one can't be moved, no subtitle is.
  const all = [...assets, ...along];
  const folders = assets.filter((asset) => asset.kind === "folder").length;
  // A folder counts by its own tags and notes; what is inside it is covered by the folder sentence.
  const hasMetadata = all.some((asset) => asset.tags.length > 0 || Boolean(asset.notes?.trim()));

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    return () => previousFocus.current?.focus();
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape" && !disabled) {
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = [...dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  async function confirmDelete(): Promise<void> {
    if (disabled) return;
    setError(null);
    setSubmitting(true);
    try {
      const outcome = await onConfirm(assets, along);
      if (outcome === "nothing-moved") setError("Nothing was moved to Trash / Recycle Bin. Review the library error and rescan before retrying.");
      else if (!outcome) setError("Some items may already be in Trash / Recycle Bin. Review the library error and rescan before retrying.");
    } catch {
      setError("Could not move items to Trash / Recycle Bin. Review the library error and rescan before retrying.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) onCancel(); }}>
      <section ref={dialogRef} className="workflow-dialog delete-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={handleKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Delete {assets.length === 1 ? assets[0].name : `${assets.length} items`}</h2><p className="dialog-subtitle">Items move to Trash / Recycle Bin.</p></div><button className="icon-button" type="button" aria-label="Cancel delete" onClick={onCancel} disabled={disabled}><X size={17} /></button></div>
        <div className="bulk-target-summary"><span><strong>{assets.length}</strong> selected {assets.length === 1 ? "item" : "items"}{folders ? ` · ${folders} folder${folders === 1 ? "" : "s"}` : ""}{along.length ? ` · ${along.length} subtitle ${along.length === 1 ? "file" : "files"}` : ""}</span></div>
        <ul className="delete-target-list">{all.map((asset) => <li key={asset.id}><span className={asset.kind === "folder" ? "delete-folder" : ""} title={asset.relativePath}>{asset.relativePath}</span>{asset.tags.length > 0 && <em>{asset.tags.join(", ")}</em>}</li>)}</ul>
        {addedText && <p className="dialog-hint">{addedText}</p>}
        {/* What was reviewed is what gets confirmed. */}
        <SubtitleChoice subtitles={subtitles} action="delete" checked={withSubtitles} disabled={disabled} onChange={(checked) => { setWithSubtitles(checked); setConfirming(false); setError(null); }} />
        {confirming && <p className="dialog-error" role="alert">This moves the listed items to Trash / Recycle Bin. {folders > 0 && "Folders include all their contents and sidecars. Tags inside a folder go with it and come back with it. "}{hasMetadata && "Tags and notes of the listed items are removed from this library. If you put an item back in the same place within 30 days, the app on this computer restores them. Removing this library from the app ends that. "}Undo below the list brings the items back until your next action. If it isn't offered, restore them through your system file manager. No permanent-delete fallback.</p>}
        {error && <div className="dialog-error" role="alert">{error}</div>}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={onCancel} disabled={disabled}>Cancel</button>
          {!confirming && <button className="danger-button" type="button" onClick={() => setConfirming(true)} disabled={disabled}>Review delete</button>}
          {confirming && <button className="danger-button" type="button" onClick={() => void confirmDelete()} disabled={disabled}>{disabled ? "Deleting…" : `Delete ${all.length === 1 ? "item" : `${all.length} items`}`}</button>}
        </div>
      </section>
    </div>
  );
}

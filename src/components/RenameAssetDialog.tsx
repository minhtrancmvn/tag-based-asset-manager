import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { NAME_PROBLEM_TEXT, nameProblem, renamedSubtitle, sameName, splitName, type VideoSubtitles } from "../assetName";
import type { Asset, AssetMoveResult } from "../types";
import type { AssetMoveOutcome } from "../useLibrary";
import { MoveOutcome, SubtitleChoice, isComplete } from "./MoveOutcome";
import { useDialogKeys } from "./useDialogKeys";

interface RenameAssetDialogProps {
  asset: Asset;
  /** The other items of its folder. */
  siblings: readonly Asset[];
  /** The subtitle files of a video. */
  subtitles: VideoSubtitles;
  busy: boolean;
  onClose: () => void;
  onRename: (newName: string, subtitles: Asset[]) => Promise<AssetMoveOutcome>;
}

export function RenameAssetDialog({ asset, siblings, subtitles, busy, onClose, onRename }: RenameAssetDialogProps) {
  const titleId = useId();
  const problemId = useId();
  const { stem, extension } = splitName(asset);
  const [name, setName] = useState(stem);
  const [withSubtitles, setWithSubtitles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AssetMoveResult | null>(null);
  const disabled = busy || submitting;
  const { dialogRef, onKeyDown } = useDialogKeys(disabled, onClose);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);
  useEffect(() => { if (result) closeRef.current?.focus(); }, [result]);
  // The field is disabled while the rename runs and loses the focus with it.
  useEffect(() => { if (error && !disabled) inputRef.current?.focus(); }, [error, disabled]);

  const full = name === "" ? "" : `${name}${extension}`;
  // The stem alone must not be judged on a trailing dot or space, because the extension follows it.
  const found = nameProblem(full);
  const isTaken = (wanted: string, own: Asset) => siblings.some((other) => other.id !== own.id && other.status !== "missing" && sameName(other.name, wanted));
  const along = withSubtitles ? subtitles.along : [];
  const subtitleProblem = () => {
    for (const subtitle of along) {
      const wanted = renamedSubtitle(asset.name, subtitle.name, name);
      if (wanted === null) continue;
      if (nameProblem(wanted)) return `The subtitle name ${wanted} can't be used. ${NAME_PROBLEM_TEXT[nameProblem(wanted)!]}`;
      if (isTaken(wanted, subtitle)) return `The subtitle name ${wanted} is already used in this folder.`;
    }
    return null;
  };
  const problem = found ? NAME_PROBLEM_TEXT[found] : isTaken(full, asset) ? "Another item in this folder already has this name." : subtitleProblem();
  const unchanged = name === stem;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || problem) return;
    if (unchanged) { onClose(); return; }
    setError(null);
    setSubmitting(true);
    const outcome = await onRename(name, along);
    setSubmitting(false);
    if (outcome.status === "refused") setError([outcome.error.message, outcome.error.details].filter(Boolean).join(" "));
    else if (outcome.status === "unavailable") setError("The item can't be renamed right now. Try again.");
    else if (outcome.status === "done" && !isComplete(outcome.result)) setResult(outcome.result);
    else onClose();
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Rename {asset.name}</h2><p className="dialog-subtitle">Tags and notes stay with the {asset.kind}.</p></div><button className="icon-button" type="button" aria-label="Close rename" onClick={onClose} disabled={disabled}><X size={17} /></button></div>
        {result ? <>
          <MoveOutcome targets={[asset, ...along]} result={result} action="renamed" />
          <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
        </> : <form onSubmit={(event) => void submit(event)}>
          <label className="dialog-field">Name<span className="rename-name-field"><input ref={inputRef} value={name} onChange={(event) => { setName(event.target.value); setError(null); }} disabled={disabled} aria-invalid={problem !== null} aria-describedby={problem ? problemId : undefined} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} />{extension && <span className="rename-extension" title="The extension can't be changed">{extension}</span>}</span></label>
          <div id={problemId} className="rename-problem" role="status">{problem}</div>
          <SubtitleChoice subtitles={subtitles} action="rename" checked={withSubtitles} disabled={disabled} onChange={(checked) => { setWithSubtitles(checked); setError(null); }} />
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onClose} disabled={disabled}>Cancel</button>
            <button className="primary-button" type="submit" disabled={disabled || problem !== null || unchanged}>{submitting ? "Renaming…" : "Rename"}</button>
          </div>
        </form>}
      </section>
    </div>
  );
}

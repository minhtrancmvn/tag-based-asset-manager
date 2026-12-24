import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { isInsideFolder, parentFolder } from "../folderBrowse";
import type { Asset, AssetMoveResult } from "../types";
import type { AssetMoveOutcome } from "../useLibrary";
import { MoveOutcome, SubtitleNote, isComplete } from "./MoveOutcome";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

interface MoveAssetsDialogProps {
  assets: Asset[];
  /** Every folder of the last scan, the library folder (`.`) included. */
  folders: readonly Asset[];
  libraryName: string;
  /** Subtitle files that carry a moved video's name and stay where they are. */
  subtitles: readonly string[];
  busy: boolean;
  onClose: () => void;
  onMove: (assets: Asset[], folder: Asset) => Promise<AssetMoveOutcome>;
}

export function MoveAssetsDialog({ assets, folders, libraryName, subtitles, busy, onClose, onMove }: MoveAssetsDialogProps) {
  const titleId = useId();
  const [search, setSearch] = useState("");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AssetMoveResult | null>(null);
  const disabled = busy || submitting;
  const { dialogRef, onKeyDown } = useDialogKeys(disabled, onClose);
  const searchRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { searchRef.current?.focus(); }, []);
  useEffect(() => { if (result) closeRef.current?.focus(); }, [result]);
  useEffect(() => { if (error && !disabled) searchRef.current?.focus(); }, [error, disabled]);

  // Left out: the folders the items are in, the items themselves and anything inside them.
  const choices = useMemo(() => {
    const parents = new Set(assets.map((asset) => parentFolder(asset.relativePath) || "."));
    const inside = (path: string) => assets.some((asset) => asset.kind === "folder" && (path === asset.relativePath || isInsideFolder(path, asset.relativePath)));
    return folders.filter((folder) => !parents.has(folder.relativePath) && !inside(folder.relativePath))
      .sort((one, two) => one.relativePath === "." ? -1 : two.relativePath === "." ? 1 : one.relativePath.localeCompare(two.relativePath, undefined, { numeric: true }));
  }, [assets, folders]);
  const labelOf = (folder: Asset) => folder.relativePath === "." ? `${libraryName} (library folder)` : folder.relativePath;
  const words = search.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean);
  const shown = choices.filter((folder) => { const label = labelOf(folder).normalize("NFC").toLowerCase(); return words.every((word) => label.includes(word)); });
  // A folder the search hides is not chosen any more: what is confirmed is always on the list.
  const chosen = shown.find((folder) => folder.id === chosenId) ?? null;
  const count = assets.length === 1 ? "1 item" : `${assets.length} items`;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || !chosen) return;
    setError(null);
    setSubmitting(true);
    const outcome = await onMove(assets, chosen);
    setSubmitting(false);
    if (outcome.status === "refused") setError([outcome.error.message, outcome.error.details].filter(Boolean).join(" "));
    else if (outcome.status === "unavailable") setError("The items can't be moved right now. Try again.");
    else if (outcome.status === "done" && !isComplete(outcome.result)) setResult(outcome.result);
    else onClose();
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Move {assets.length === 1 ? assets[0]!.name : count}</h2><p className="dialog-subtitle">Tags and notes go with {assets.length === 1 ? "it" : "them"}. Nothing is replaced.</p></div><button className="icon-button" type="button" aria-label="Close move" onClick={onClose} disabled={disabled}><X size={17} /></button></div>
        {result ? <>
          <MoveOutcome targets={assets} result={result} action="moved" />
          <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
        </> : <form onSubmit={(event) => void submit(event)}>
          {choices.length === 0 ? <p className="dialog-hint">This library has no other folder. Make one in your file manager; it appears here after the next check.</p> : <>
            <label className="dialog-field">Find a folder<input ref={searchRef} type="text" value={search} onChange={(event) => { setSearch(event.target.value); setError(null); }} disabled={disabled} autoComplete="off" spellCheck={false} /></label>
            {shown.length === 0 ? <p className="dialog-hint" role="status">No folder matches.</p> : <fieldset className="move-folders" disabled={disabled}><legend className="sr-only">Move to</legend>
              <PagedList key={search} label="Folders" noun="folders" items={shown} render={(folder) => <li key={folder.id}><label><input type="radio" name={titleId} checked={chosen?.id === folder.id} onChange={() => { setChosenId(folder.id); setError(null); }} /><span>{labelOf(folder)}</span></label></li>} />
            </fieldset>}
          </>}
          <SubtitleNote names={subtitles} action="moved" />
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="secondary-button" type="button" onClick={onClose} disabled={disabled}>Cancel</button>
            <button className="primary-button" type="submit" disabled={disabled || !chosen}>{submitting ? "Moving…" : `Move ${count}`}</button>
          </div>
        </form>}
      </section>
    </div>
  );
}

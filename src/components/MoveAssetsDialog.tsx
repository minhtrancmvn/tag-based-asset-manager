import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { Check, Folder, FolderPlus, FolderRoot, Search, X } from "lucide-react";
import { nameProblem, type VideoSubtitles } from "../assetName";
import { canMoveInto, commonFolder, isInsideFolder, notYetIn, parentFolders } from "../folderBrowse";
import type { Asset, AssetMoveResult } from "../types";
import type { AssetMoveOutcome, NewFolderOutcome } from "../useLibrary";
import { MoveOutcome, SubtitleChoice, isComplete } from "./MoveOutcome";
import { NewFolderRow } from "./NewFolderRow";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

/** Folders in tree order: a folder comes right before what is inside it. */
function byTree(one: Asset, two: Asset): number {
  if (one.relativePath === "." || two.relativePath === ".") return one.relativePath === "." ? -1 : 1;
  const left = one.relativePath.split("/");
  const right = two.relativePath.split("/");
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const order = left[index]!.localeCompare(right[index]!, undefined, { numeric: true });
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

/** Steps a folder in once per listed folder around it; `above` names the ones the list leaves out. */
function placeInTree(shown: readonly Asset[]): Array<{ folder: Asset; depth: number; above: string }> {
  const around: string[] = [];
  return shown.map((folder) => {
    if (folder.relativePath === ".") return { folder, depth: 0, above: "" };
    while (around.length > 0 && !isInsideFolder(folder.relativePath, around[around.length - 1]!)) around.pop();
    const depth = around.length;
    const listed = around[depth - 1];
    const rest = listed === undefined ? folder.relativePath : folder.relativePath.slice(listed.length + 1);
    around.push(folder.relativePath);
    return { folder, depth, above: rest.slice(0, rest.lastIndexOf("/") + 1) };
  });
}

const DEEPEST_STEP = 6;
const ROWS_IN_VIEW = 7;

interface MoveAssetsDialogProps {
  assets: Asset[];
  /** Every folder of the last scan, the library folder (`.`) included. */
  folders: readonly Asset[];
  /** Already chosen, by dropping the items on it: the dialog then only asks for the confirmation. */
  folder?: Asset;
  libraryName: string;
  /** The subtitle files of the videos among `assets`. */
  subtitles: VideoSubtitles;
  busy: boolean;
  /** What is in a folder now. */
  contentOf: (folder: Asset) => readonly Asset[];
  onClose: () => void;
  /** When it resolves, `folders` has the new folder, unless the library could not be read again. */
  onCreateFolder: (parent: Asset, name: string) => Promise<NewFolderOutcome>;
  onMove: (assets: Asset[], folder: Asset, subtitles: Asset[]) => Promise<AssetMoveOutcome>;
}

export function MoveAssetsDialog({ assets, folders, folder: droppedOn, libraryName, subtitles, busy, contentOf, onClose, onCreateFolder, onMove }: MoveAssetsDialogProps) {
  const titleId = useId();
  const [search, setSearch] = useState("");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [withSubtitles, setWithSubtitles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AssetMoveResult | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [madeId, setMadeId] = useState<string | null>(null);
  const disabled = busy || submitting;
  // Escape first closes only the row for the new folder.
  const { dialogRef, onKeyDown } = useDialogKeys(disabled, newFolderOpen ? closeNewFolder : onClose);
  const searchRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const moveRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const newFolderRef = useRef<HTMLButtonElement>(null);
  const focusMade = useRef(false);

  // Without a folder to offer there is no search field, and the keys only work with the focus inside.
  useEffect(() => { (searchRef.current ?? newFolderRef.current ?? (droppedOn ? moveRef : cancelRef).current)?.focus(); }, []);
  useEffect(() => { if (result) closeRef.current?.focus(); }, [result]);
  useEffect(() => { if (error && !disabled) (searchRef.current ?? moveRef.current)?.focus(); }, [error, disabled]);

  // Once the new folder is drawn: Enter there moves the items.
  useEffect(() => {
    if (!focusMade.current || disabled) return;
    focusMade.current = false;
    const radio = dialogRef.current?.querySelector<HTMLInputElement>("input[type='radio']:checked");
    radio?.closest("li")?.scrollIntoView?.({ block: "nearest" });
    (radio ?? searchRef.current ?? cancelRef.current)?.focus();
  });

  // Left out: a folder that holds all the items already, the items themselves and anything inside them.
  const choices = useMemo(() => droppedOn ? [droppedOn] : folders.filter((folder) => canMoveInto(assets, folder.relativePath)).sort(byTree), [assets, folders, droppedOn]);
  const labelOf = (folder: Asset) => folder.relativePath === "." ? `${libraryName} (library folder)` : folder.relativePath;
  const words = search.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean);
  const shown = choices.filter((folder) => { const label = labelOf(folder).normalize("NFC").toLowerCase(); return words.every((word) => label.includes(word)); });
  // A folder the search hides is not chosen any more: what is confirmed is always on the list.
  const chosen = droppedOn ?? shown.find((folder) => folder.id === chosenId) ?? null;
  // The folder around the items is often no destination, but the most likely place for a new one.
  const current = folders.find((folder) => folder.relativePath === (commonFolder(assets) || "."));
  const searched = shown.length === 0 && nameProblem(search.trim()) === null ? search.trim() : null;
  const tree = placeInTree(shown);
  const itemCount = (items: number) => items === 1 ? "1 item" : `${items} items`;
  // Items found in several folders can be in the chosen one already; those stay.
  const moving = chosen ? notYetIn(assets, chosen.relativePath) : assets;
  const staying = assets.length - moving.length;
  const wanted = withSubtitles ? subtitles.along : [];
  const along = chosen ? notYetIn(wanted, chosen.relativePath) : wanted;
  const all = [...moving, ...along];
  const fromSeveral = parentFolders(moving).size > 1;

  function closeNewFolder(): void {
    setNewFolderOpen(false);
    newFolderRef.current?.focus();
  }

  function chooseMade(folderId: string): void {
    setNewFolderOpen(false);
    setSearch("");
    setChosenId(folderId);
    setMadeId(folderId);
    focusMade.current = true;
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || newFolderOpen || !chosen) return;
    setError(null);
    setSubmitting(true);
    const outcome = await onMove(moving, chosen, along);
    setSubmitting(false);
    if (outcome.status === "refused") setError([outcome.error.message, outcome.error.details].filter(Boolean).join(" "));
    else if (outcome.status === "unavailable") setError("The items can't be moved right now. Try again.");
    else if (outcome.status === "done" && !isComplete(outcome.result)) setResult(outcome.result);
    else onClose();
  }

  /** Enter in the folder list confirms. WebKit doesn't submit a form from a radio button, and a click there focuses the list around it. */
  function submitFromFolder(event: KeyboardEvent<HTMLFormElement>): void {
    // The search field and the buttons have their own Enter.
    if (event.key !== "Enter" || event.target === searchRef.current || event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    if (!event.repeat) event.currentTarget.requestSubmit();
  }

  const newFolderButton = current && <button ref={newFolderRef} className="quiet-button new-folder-button" type="button" aria-expanded={newFolderOpen} onClick={() => newFolderOpen ? closeNewFolder() : setNewFolderOpen(true)} disabled={disabled}><FolderPlus size={16} aria-hidden="true" /> New folder</button>;

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !disabled) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>Move {assets.length === 1 ? assets[0]!.name : itemCount(assets.length)}</h2><p className="dialog-subtitle">Tags and notes go with {assets.length === 1 ? "it" : "them"}. Nothing is replaced.</p></div><button className="icon-button" type="button" aria-label="Close move" onClick={onClose} disabled={disabled}><X size={17} /></button></div>
        {result ? <>
          <MoveOutcome targets={all} result={result} action="moved" />
          <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
        </> : <form onSubmit={(event) => void submit(event)} onKeyDown={submitFromFolder}>
          {droppedOn ? null : choices.length === 0 ? <div className="no-folders"><p>This library has no other folder.</p>{newFolderButton}</div> : <>
            <div className="folder-picker" style={{ "--rows": Math.min(choices.length, ROWS_IN_VIEW) } as CSSProperties}>
              <div className="folder-picker-top"><label className="folder-picker-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Find a folder</span><input ref={searchRef} type="text" value={search} placeholder="Find a folder" onChange={(event) => { setSearch(event.target.value); setError(null); }} disabled={disabled} autoComplete="off" spellCheck={false} /></label>{newFolderButton}</div>
              {shown.length === 0 ? <div className="folder-picker-empty"><p role="status">No folder matches.</p>{searched && current && !newFolderOpen && <button className="secondary-button" type="button" onClick={() => setNewFolderOpen(true)} disabled={disabled}>Make “{searched}”…</button>}</div> : <fieldset className="move-folders" disabled={disabled}><legend className="sr-only">Move to</legend>
                <PagedList key={search} label="Folders" noun="folders" items={tree} atLeast={tree.findIndex(({ folder }) => folder.id === madeId) + 1} render={({ folder, depth, above }) => {
                  const root = folder.relativePath === ".";
                  return <li key={folder.id}><label style={{ "--depth": Math.min(depth, DEEPEST_STEP) } as CSSProperties}>
                    <input className="sr-only" type="radio" name={titleId} aria-label={labelOf(folder)} checked={chosen?.id === folder.id} onChange={() => { setChosenId(folder.id); setError(null); }} />
                    {root ? <FolderRoot size={17} strokeWidth={1.7} aria-hidden="true" /> : <Folder size={17} strokeWidth={1.7} aria-hidden="true" />}
                    <span className="move-folder-name">{root ? libraryName : <>{above && <span className="move-folder-above">{above}</span>}{folder.relativePath.slice(folder.relativePath.lastIndexOf("/") + 1)}</>}</span>
                    {root && <span className="move-folder-note">Library folder</span>}
                    <Check className="move-folder-check" size={16} strokeWidth={2.2} aria-hidden="true" />
                  </label></li>;
                }} />
              </fieldset>}
            </div>
          </>}
          {newFolderOpen && current && <NewFolderRow current={current} chosen={chosen} nameOf={(folder) => folder.relativePath === "." ? libraryName : folder.relativePath} contentOf={contentOf} suggestion={searched} disabled={disabled} onCreate={onCreateFolder} onMade={chooseMade} onCancel={closeNewFolder} onStale={onClose} />}
          {madeId && !folders.some((folder) => folder.id === madeId) && <div className="dialog-error" role="alert">The folder was made, but the list could not be read again. Close this and choose Rescan.</div>}
          <SubtitleChoice subtitles={subtitles} action="move" checked={withSubtitles} disabled={disabled} onChange={(checked) => { setWithSubtitles(checked); setError(null); }} />
          {staying > 0 && <p className="dialog-hint">{staying === 1 ? "1 item is" : `${staying} items are`} in this folder already and {staying === 1 ? "stays" : "stay"} there.</p>}
          {fromSeveral && <p className="dialog-hint">The items come from several folders, so Undo won't be offered.</p>}
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            {choices.length > 0 && <p className="move-target">{chosen ? <>To <strong>{chosen.relativePath === "." ? libraryName : chosen.relativePath}</strong></> : "Choose a folder"}</p>}
            <button ref={cancelRef} className="secondary-button" type="button" onClick={onClose} disabled={disabled}>Cancel</button>
            <button ref={moveRef} className="primary-button" type="submit" disabled={disabled || newFolderOpen || !chosen}>{submitting ? "Moving…" : `Move ${itemCount(all.length)}`}</button>
          </div>
        </form>}
      </section>
    </div>
  );
}

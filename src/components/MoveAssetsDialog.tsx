import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { Check, Folder, FolderPlus, FolderRoot, Search, X } from "lucide-react";
import { commonName, freeName, nameProblem, type FolderContent, type VideoSubtitles } from "../assetName";
import { canMoveInto, commonFolder, isInsideFolder, notYetIn, parentFolders } from "../folderBrowse";
import { isLibraryMoveComplete } from "../libraryMove";
import type { Asset, AssetMoveResult, LibraryFoldersOutcome, LibraryMoveProgress, LibraryMoveResult, MoveFolder } from "../types";
import type { AssetMoveOutcome, LibraryMoveRun, MoveFoldersResult, NewFolderOutcome, NewMoveFolderOutcome } from "../useLibrary";
import { LibraryMoveOutcome } from "./LibraryMoveOutcome";
import { MoveProgress } from "./MoveProgress";
import { MoveOutcome, SubtitleChoice, isComplete } from "./MoveOutcome";
import { NewFolderRow } from "./NewFolderRow";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

/** Folders in tree order: a folder comes right before what is inside it. */
function byTree(one: MoveFolder, two: MoveFolder): number {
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
function placeInTree(shown: readonly MoveFolder[]): Array<{ folder: MoveFolder; depth: number; above: string }> {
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

type Listing = Extract<LibraryFoldersOutcome, { status: "listed" }>;

/** The chosen other library. */
type Other =
  | { kind: "reading"; visited: number }
  | { kind: "listed"; listing: Listing }
  | { kind: "failed"; text: string };

interface MoveAssetsDialogProps {
  assets: Asset[];
  /** Every folder of the last scan, the library folder (`.`) included. */
  folders: readonly Asset[];
  /** Already chosen, by dropping the items on it: the dialog then only asks for the confirmation. */
  folder?: Asset;
  /** Starts with the row for a new folder open, with a name taken from the items. */
  together?: boolean;
  /** The open library. */
  library: { id: string; name: string };
  /** Every library in the app, the open one included. */
  libraries: readonly { id: string; name: string }[];
  /** The subtitle files of the videos among `assets`. */
  subtitles: VideoSubtitles;
  busy: boolean;
  /** What is in a folder now. */
  contentOf: (folder: MoveFolder) => readonly FolderContent[];
  onClose: () => void;
  /** When it resolves, `folders` has the new folder, unless the library could not be read again. */
  onCreateFolder: (parent: Asset, name: string) => Promise<NewFolderOutcome>;
  onMove: (assets: Asset[], folder: Asset, subtitles: Asset[]) => Promise<AssetMoveOutcome>;
  onListFolders: (libraryId: string, onProgress: (visited: number) => void) => Promise<MoveFoldersResult>;
  /** Makes a folder in the library of the latest `onListFolders`. */
  onCreateFolderThere: (listingId: string, parentId: string, name: string) => Promise<NewMoveFolderOutcome>;
  onMoveToLibrary: (assets: Asset[], libraryName: string, listingId: string, folder: MoveFolder, subtitles: Asset[], onProgress: (progress: LibraryMoveProgress) => void) => Promise<LibraryMoveRun>;
  /** Stops `onListFolders`, or `onMoveToLibrary` while it still copies. */
  onStop: () => void;
}

export function MoveAssetsDialog({ assets, folders, folder: droppedOn, together = false, library, libraries, subtitles, busy, contentOf, onClose, onCreateFolder, onMove, onListFolders, onCreateFolderThere, onMoveToLibrary, onStop }: MoveAssetsDialogProps) {
  const titleId = useId();
  const [search, setSearch] = useState("");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [withSubtitles, setWithSubtitles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AssetMoveResult | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(together);
  const [madeId, setMadeId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState(library.id);
  const [other, setOther] = useState<Other | null>(null);
  const [progress, setProgress] = useState<LibraryMoveProgress | null>(null);
  const [stopping, setStopping] = useState(false);
  const [wentResult, setWentResult] = useState<LibraryMoveResult | null>(null);
  const latestChoice = useRef<object | null>(null);
  /** Settles when the running reading of another library has ended; nothing else can start before. */
  const reading = useRef<Promise<void> | null>(null);
  const stop = useRef(onStop);
  stop.current = onStop;
  const libraryName = libraries.find((item) => item.id === targetId)?.name ?? library.name;
  const listing = other?.kind === "listed" ? other.listing : null;
  const disabled = busy || submitting;
  /** Copying to another drive takes time, and can be stopped until everything is copied. */
  const copying = submitting && listing?.otherDrive === true;
  // Escape first closes only the row for the new folder.
  const { dialogRef, onKeyDown } = useDialogKeys(disabled, newFolderOpen ? closeNewFolder : onClose);
  const searchRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const moveRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const newFolderRef = useRef<HTMLButtonElement>(null);
  const focusMade = useRef(false);

  // Without a folder to offer there is no search field, and the keys only work with the focus inside.
  // The row for a new folder takes the focus by itself.
  useEffect(() => { if (!together) (searchRef.current ?? newFolderRef.current ?? (droppedOn ? moveRef : cancelRef).current)?.focus(); }, []);
  useEffect(() => { if (result || wentResult) closeRef.current?.focus(); }, [result, wentResult]);
  useEffect(() => { if (copying) stopRef.current?.focus(); }, [copying]);
  // Closing the dialog stops the reading.
  useEffect(() => () => { latestChoice.current = null; if (reading.current) stop.current(); }, []);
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
  const choices = useMemo<readonly MoveFolder[]>(() => droppedOn ? [droppedOn]
    : other ? (listing ? [...listing.folders].sort(byTree) : [])
    : folders.filter((folder) => canMoveInto(assets, folder.relativePath)).sort(byTree), [assets, folders, droppedOn, other, listing]);
  const labelOf = (folder: MoveFolder) => folder.relativePath === "." ? `${libraryName} (library folder)` : folder.relativePath;
  const words = search.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean);
  const shown = choices.filter((folder) => { const label = labelOf(folder).normalize("NFC").toLowerCase(); return words.every((word) => label.includes(word)); });
  // A folder the search hides is not chosen any more: what is confirmed is always on the list.
  const chosen = droppedOn ?? shown.find((folder) => folder.id === chosenId) ?? null;
  // The folder around the items is often no destination, but the most likely place for a new one.
  const placeForNew = other ? "." : commonFolder(assets) || ".";
  const known: readonly MoveFolder[] = other ? listing?.folders ?? [] : folders;
  const current = known.find((folder) => folder.relativePath === placeForNew);
  const suggested = useMemo(() => {
    const name = together ? commonName(assets) : null;
    return name && current ? freeName(name, contentOf(current)) : null;
  }, []);
  const searched = shown.length === 0 && nameProblem(search.trim()) === null ? search.trim() : null;
  const tree = placeInTree(shown);
  const itemCount = (items: number) => items === 1 ? "1 item" : `${items} items`;
  // Items found in several folders can be in the chosen one already; those stay.
  const moving = chosen && !other ? notYetIn(assets, chosen.relativePath) : assets;
  const staying = assets.length - moving.length;
  const wanted = withSubtitles ? subtitles.along : [];
  const along = chosen && !other ? notYetIn(wanted, chosen.relativePath) : wanted;
  const all = [...moving, ...along];
  const fromSeveral = !other && parentFolders(moving).size > 1;

  function closeNewFolder(): void {
    setNewFolderOpen(false);
    newFolderRef.current?.focus();
  }

  async function createFolder(parent: MoveFolder, name: string): Promise<NewFolderOutcome> {
    if (listing) {
      const outcome = await onCreateFolderThere(listing.listingId, parent.id, name);
      switch (outcome.status) {
        case "gone": return { status: "refused", error: { message: `This folder is no longer in ${libraryName}.`, path: null, details: null } };
        case "done":
          setOther({ kind: "listed", listing: { ...listing, folders: [...listing.folders, outcome.folder] } });
          return { status: "done", folderId: outcome.folder.id };
        default: return outcome;
      }
    }
    const folder = folders.find((item) => item.id === parent.id);
    return folder ? onCreateFolder(folder, name) : { status: "unavailable" };
  }

  /** Only the folders of another library are known here; native checks the files. */
  function contentKnown(folder: MoveFolder): readonly FolderContent[] {
    if (!listing) return contentOf(folder);
    const start = folder.relativePath === "." ? "" : `${folder.relativePath}/`;
    return listing.folders.filter(({ relativePath }) => relativePath !== "." && relativePath.startsWith(start) && !relativePath.includes("/", start.length));
  }

  function chooseMade(folderId: string): void {
    setNewFolderOpen(false);
    setSearch("");
    setChosenId(folderId);
    setMadeId(folderId);
    focusMade.current = true;
  }

  async function chooseLibrary(id: string): Promise<void> {
    setTargetId(id);
    setNewFolderOpen(false);
    setSearch("");
    setChosenId(null);
    setMadeId(null);
    setError(null);
    const choice = {};
    latestChoice.current = choice;
    const before = reading.current;
    if (before) stop.current();
    if (id === library.id) {
      setOther(null);
      return;
    }
    setOther({ kind: "reading", visited: 0 });
    await before;
    // Another choice, or closing, may have come in between.
    if (latestChoice.current !== choice) return;
    const answer = onListFolders(id, (visited) => {
      if (latestChoice.current === choice) setOther({ kind: "reading", visited });
    });
    const ended = answer.then(() => {});
    reading.current = ended;
    const outcome = await answer;
    if (reading.current === ended) reading.current = null;
    if (latestChoice.current !== choice) return;
    if (outcome.status === "listed") setOther({ kind: "listed", listing: outcome });
    else if (outcome.status === "failed") setOther({ kind: "failed", text: [outcome.error.message, outcome.error.details].filter(Boolean).join(": ") });
    else if (outcome.status === "stale") onClose();
    else setOther({ kind: "failed", text: "The library can't be read right now." });
  }

  async function moveAway({ listingId }: Listing, folder: MoveFolder): Promise<void> {
    setProgress(null);
    setStopping(false);
    const outcome = await onMoveToLibrary(moving, libraryName, listingId, folder, along, setProgress);
    setSubmitting(false);
    if (outcome.status === "refused") setError([outcome.error.message, outcome.error.details ?? outcome.error.path].filter(Boolean).join(": "));
    else if (outcome.status === "unavailable") setError("The items can't be moved right now. Try again.");
    else if (outcome.status === "cancelled") setError("Stopped. Nothing was moved.");
    else if (outcome.status === "done" && !isLibraryMoveComplete(outcome.result)) setWentResult(outcome.result);
    else onClose();
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (disabled || newFolderOpen || !chosen) return;
    setError(null);
    setSubmitting(true);
    await reading.current;
    if (listing) { await moveAway(listing, chosen); return; }
    const folder = droppedOn ?? folders.find((item) => item.id === chosen.id);
    if (!folder) { setSubmitting(false); return; }
    const outcome = await onMove(moving, folder, along);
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
        {wentResult ? <>
          <LibraryMoveOutcome targets={all} result={wentResult} />
          <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
        </> : result ? <>
          <MoveOutcome targets={all} result={result} action="moved" />
          <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
        </> : <form onSubmit={(event) => void submit(event)} onKeyDown={submitFromFolder}>
          {!droppedOn && libraries.length > 1 && <label className="dialog-field">Library<select value={targetId} disabled={disabled} onChange={(event) => void chooseLibrary(event.target.value)}>{libraries.map((item) => <option key={item.id} value={item.id}>{item.name}{item.id === library.id ? " (open now)" : ""}</option>)}</select></label>}
          {other?.kind === "reading" ? <div className="folder-picker-empty move-reading" role="status"><p>Reading the folders of {libraryName}…{other.visited > 0 && ` ${other.visited.toLocaleString()} items so far.`}</p></div>
          : other?.kind === "failed" ? <div className="dialog-error move-unreachable" role="alert"><span>{libraryName} can't be used now. {other.text.replace(/[^.!?]$/, "$&.")}</span> <button className="secondary-button" type="button" onClick={() => void chooseLibrary(targetId)} disabled={disabled}>Try again</button></div>
          : droppedOn ? null : choices.length === 0 ? <div className="no-folders"><p>This library has no other folder.</p>{newFolderButton}</div> : <>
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
          {newFolderOpen && current && <NewFolderRow current={current} chosen={known.find((folder) => folder.id === chosen?.id && folder.id !== current.id) ?? null} nameOf={(folder) => folder.relativePath === "." ? libraryName : folder.relativePath} contentOf={contentKnown} suggestion={searched ?? suggested} disabled={disabled} onCreate={createFolder} onMade={chooseMade} onCancel={closeNewFolder} onReadAgain={listing ? () => void chooseLibrary(targetId) : undefined} onStale={onClose} />}
          {madeId && !known.some((folder) => folder.id === madeId) && <div className="dialog-error" role="alert">The folder was made, but the list could not be read again. Close this and choose Rescan.</div>}
          <SubtitleChoice subtitles={subtitles} action="move" checked={withSubtitles} disabled={disabled} onChange={(checked) => { setWithSubtitles(checked); setError(null); }} />
          {staying > 0 && <p className="dialog-hint">{staying === 1 ? "1 item is" : `${staying} items are`} in this folder already and {staying === 1 ? "stays" : "stay"} there.</p>}
          {fromSeveral && <p className="dialog-hint">The items come from several folders, so Undo won't be offered.</p>}
          {listing?.otherDrive && !copying && <p className="dialog-hint">This library is on another drive. The items are copied and checked there, and the originals then go to the Trash / Recycle Bin.</p>}
          {copying && <MoveProgress progress={progress} stopping={stopping} />}
          {error && <div className="dialog-error" role="alert">{error}</div>}
          <div className="dialog-actions">
            {choices.length > 0 && <p className="move-target">{chosen ? <>To <strong>{chosen.relativePath === "." ? libraryName : chosen.relativePath}</strong></> : "Choose a folder"}</p>}
            {copying ? <button ref={stopRef} className="secondary-button" type="button" onClick={() => { setStopping(true); onStop(); }} disabled={stopping || progress?.finishing === true}>Stop</button>
              : <button ref={cancelRef} className="secondary-button" type="button" onClick={onClose} disabled={disabled}>Cancel</button>}
            <button ref={moveRef} className="primary-button" type="submit" disabled={disabled || newFolderOpen || !chosen}>{submitting ? "Moving…" : `Move ${itemCount(all.length)}`}</button>
          </div>
        </form>}
      </section>
    </div>
  );
}

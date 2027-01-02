import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { formatSize } from "../catalog";
import { plural } from "../plural";
import type { SuggestedTag } from "../suggestedTags";
import type { AppError, DroppedItem, DropResult, LibraryMoveProgress } from "../types";
import type { AddDroppedOutcome, PreviewDropOutcome } from "../useLibrary";
import { MoveProgress } from "./MoveProgress";
import { PagedList } from "./PagedList";
import { oneOfEach, useSingleGroupsHere } from "../singleGroups";
import { SuggestedTags } from "./SuggestedTags";
import { TagInput } from "./TagInput";
import { useDialogKeys } from "./useDialogKeys";

interface AddDroppedDialogProps {
  folderName: string;
  /** The items are ZIP files of the library, to be unpacked beside themselves. `copies`: one of them has tags or notes. `part`: only one item of the ZIP is unpacked, so the ZIP can't go to the Trash. */
  unpacking?: { copies: boolean; part?: boolean };
  availableTags: readonly string[];
  /** Tags that fit the folder, the name of a single new item, and the tags chosen so far. */
  suggest?: (name: string | null, tags: readonly string[]) => SuggestedTag[];
  /** Looks at the items. Changes nothing. */
  onPreview: () => Promise<PreviewDropOutcome>;
  /** `copy`: the unpacked items get the tags and notes of their ZIP files. `tags`: all new items get these. `trashZips`: the ZIP files go to the Trash once they are unpacked. */
  onAdd: (unpack: boolean, onProgress: (progress: LibraryMoveProgress) => void, copy: boolean, tags: string[], trashZips: boolean) => Promise<AddDroppedOutcome>;
  /** Stops the preview or the copying. The call's own answer settles whether it did. */
  onStop: () => void;
  onClose: () => void;
}

type Step =
  | { kind: "reading" }
  | { kind: "ready" }
  | { kind: "adding"; progress: LibraryMoveProgress | null }
  | { kind: "partly"; result: DropResult; notSaved?: string }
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

/** Asks before dropped or chosen files are copied into the library, or ZIP files of the library are unpacked, and shows how that goes. */
export function AddDroppedDialog({ folderName, unpacking, availableTags, suggest, onPreview, onAdd, onStop, onClose }: AddDroppedDialogProps) {
  const titleId = useId();
  const [step, setStep] = useState<Step>({ kind: "reading" });
  const [found, setFound] = useState<{ items: DroppedItem[]; unpacked: DroppedItem[] | null }>({ items: [], unpacked: null });
  const [unpack, setUnpack] = useState(true);
  const [copy, setCopy] = useState(true);
  const [trashZips, setTrashZips] = useState(false);
  const singles = useSingleGroupsHere();
  const [tags, setTags] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const done = unpacking ? "unpacked" : "added";
  const title = unpacking?.part ? "Unpack one item" : unpacking ? "Unpack ZIP files" : "Add to library";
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

  /** Puts a typed tag with the others. Returns all of them. */
  function take(text: string): string[] {
    const tag = text.trim().toLowerCase();
    const next = tag && !tags.includes(tag) ? oneOfEach(singles, [...tags, tag]) : tags;
    setTags(next);
    setTyped("");
    return next;
  }

  async function add(): Promise<void> {
    setError(null);
    // What is still in the box would otherwise be lost without a word.
    const given = take(typed);
    stopped.current = false;
    setStep({ kind: "adding", progress: null });
    const outcome = await onAdd(unpack, (progress) => setStep((current) => current.kind === "adding" ? { ...current, progress } : current), copy, given, trashZips);
    setStopping(false);
    if (outcome.status === "done") {
      if (outcome.result.notAdded.length === 0 && !outcome.notSaved) onClose();
      else setStep({ kind: "partly", result: outcome.result, notSaved: outcome.notSaved });
    } else if (outcome.status === "refused" || outcome.status === "unavailable") {
      setError(outcome.status === "refused" ? `${errorText(outcome.error).replace(/[^.!?]$/, "$&.")} Nothing was ${done}.` : CANT_NOW);
      setStep({ kind: "ready" });
    } else onClose();
  }

  const items = step.kind !== "ready" ? [] : unpack && found.unpacked ? found.unpacked : found.items;
  const good = items.filter((item) => item.problem === null);
  const bad = items.filter((item) => item.problem !== null);

  const onlyName = good.length === 1 ? good[0]!.name : null;
  const suggestions = useMemo(() => step.kind === "ready" ? suggest?.(onlyName, tags) ?? [] : [], [step.kind, suggest, onlyName, tags]);

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !running) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog add-dropped" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>{title}</h2><p className="dialog-subtitle">{unpacking ? "In" : "To"} {folderName}</p></div><button className="icon-button" type="button" aria-label={`Close ${title[0]!.toLowerCase()}${title.slice(1)}`} onClick={onClose} disabled={running}><X size={17} /></button></div>
        {step.kind === "reading" && <p className="bulk-target-summary" role="status">{stopping ? "Stopping…" : "Looking at the items…"}</p>}
        {step.kind === "adding" && <MoveProgress label="Copy progress" progress={step.progress} stopping={stopping} />}
        {step.kind === "ready" && found.unpacked?.some((item) => item.from !== null) && <label className="duplicate-adds"><input type="checkbox" checked={unpack} onChange={(event) => setUnpack(event.target.checked)} /> <span>Unpack ZIP files</span></label>}
        {good.length > 0 && unpacking?.copies && <label className="duplicate-adds"><input type="checkbox" checked={copy} onChange={(event) => setCopy(event.target.checked)} /> <span>Copy tags and notes from the ZIP {good.length === 1 ? "file" : "files"}</span></label>}
        {good.length > 0 && <>
          <PagedList label={unpacking ? "Items to unpack" : "Items to add"} noun="items" items={good} render={(item, index) => <li key={index}><span>{item.name}</span> <em>{details(item)}</em></li>} />
          {unpacking && !unpacking.part && <label className="duplicate-adds"><input type="checkbox" checked={trashZips} onChange={(event) => setTrashZips(event.target.checked)} /> <span>Move the ZIP {good.length === 1 ? "file" : "files"} to Trash / Recycle Bin afterwards</span></label>}
          <p className="dialog-hint">{unpacking && trashZips ? unpacking.copies && !copy ? "Tags and notes of the ZIP files go with them. Undo brings both back." : "Undo brings the ZIP files back." : unpacking ? good.length === 1 ? "The ZIP file stays where it is." : "The ZIP files stay where they are." : good.length === 1 ? "It is copied. The original stays where it is." : "They are copied. The originals stay where they are."}</p>
          <div className="add-tags">
            <label className="dialog-field">Tags for the new items <TagInput label="Tags for the new items" value={typed} onValueChange={setTyped} availableTags={availableTags} exclude={tags} onSubmit={take} placeholder="Type a tag and press Enter" disabled={false} /></label>
            {tags.length > 0 && <div className="bulk-tag-drafts" role="group" aria-label="Tags to add">{tags.map((tag) => <button type="button" key={tag} onClick={() => { setTags(tags.filter((other) => other !== tag)); dialogRef.current?.querySelector<HTMLElement>("[role='combobox']")?.focus(); }}>{tag} <span aria-hidden="true">×</span><span className="sr-only">Remove</span></button>)}</div>}
            <SuggestedTags suggestions={suggestions} disabled={false} onAdd={(tag) => { setTags(oneOfEach(singles, [...tags, tag])); dialogRef.current?.querySelector<HTMLElement>("[role='combobox']")?.focus(); }} />
          </div>
        </>}
        {bad.length > 0 && <div className="move-outcome-group"><strong>Can't be {done}</strong><PagedList label={`Items that can't be ${done}`} noun="items" items={bad} render={(item, index) => <li key={index}><span>{item.name}</span> <em>{item.problem}</em></li>} /></div>}
        {step.kind === "partly" && <>
          <p className="bulk-target-summary" role="status">{step.result.added.length} of {plural(step.result.added.length + step.result.notAdded.length, "item")} {done}.</p>
          {step.notSaved && <p className="bulk-warning" role="alert">{step.notSaved}</p>}
          {step.result.notAdded.length > 0 && <div className="move-outcome-group"><strong>Not {done}</strong><PagedList label={`Items not ${done}`} noun="items" items={step.result.notAdded} render={(item, index) => <li key={index}><span>{item.name}</span> <em>{item.reason}</em></li>} /></div>}
        </>}
        {error && <div className="dialog-error" role="alert">{error}</div>}
        <div className="dialog-actions">
          {running && <button ref={mainRef} className="secondary-button" type="button" onClick={stopOrClose} disabled={stopping || finishing}>{step.kind === "reading" ? "Cancel" : "Stop"}</button>}
          {step.kind === "ready" && good.length > 0 && <>
            <button className="secondary-button" type="button" onClick={onClose}>Cancel</button>
            <button ref={mainRef} className="primary-button" type="button" onClick={() => void add()}>{unpacking?.part ? `Unpack ${good[0]!.name}` : unpacking ? `Unpack ${plural(good.length, "ZIP file")}` : `Add ${plural(good.length, "item")}`}</button>
          </>}
          {(step.kind === "partly" || step.kind === "failed" || (step.kind === "ready" && good.length === 0)) && <button ref={mainRef} className="primary-button" type="button" onClick={onClose}>Close</button>}
        </div>
      </section>
    </div>
  );
}

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { folderNameProblem, freeName, type FolderContent } from "../assetName";
import type { MoveFolder } from "../types";
import type { NewFolderOutcome } from "../useLibrary";

interface NewFolderRowProps {
  /** Where the moved items are now, or the library folder of another library. */
  current: MoveFolder;
  /** The folder chosen in the list: the place for the new one, unless the user takes `current` instead. */
  chosen: MoveFolder | null;
  nameOf: (folder: MoveFolder) => string;
  /** What is in a folder, as far as it is known. */
  contentOf: (folder: MoveFolder) => readonly FolderContent[];
  /** The first text of the name field, or null for "New folder". */
  suggestion: string | null;
  disabled: boolean;
  onCreate: (parent: MoveFolder, name: string) => Promise<NewFolderOutcome>;
  onMade: (folderId: string) => void;
  onCancel: () => void;
  /** Reads the folders again. Offered beside an error; absent when the rows follow the disk by themselves. */
  onReadAgain?: () => void;
  /** The library is no longer the one on screen. */
  onStale: () => void;
}

/** Makes a folder from inside the Move dialog. Part of that dialog's form, so it handles Enter itself; the dialog handles Escape. */
export function NewFolderRow({ current, chosen, nameOf, contentOf, suggestion, disabled: busy, onCreate, onMade, onCancel, onReadAgain, onStale }: NewFolderRowProps) {
  const problemId = useId();
  // Null until the user types: the suggestion then follows the place.
  const [typed, setTyped] = useState<string | null>(suggestion);
  // The chosen folder for which the user took `current` instead. Choosing another one makes that the place.
  const [insteadOf, setInsteadOf] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const disabled = busy || making;

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);
  // The field is disabled while the folder is made and loses the focus with it.
  useEffect(() => { if (error && !disabled) inputRef.current?.focus(); }, [error, disabled]);

  const place = chosen && chosen.id !== insteadOf ? chosen : current;
  const content = contentOf(place);
  const name = typed ?? freeName("New folder", content);
  const problem = folderNameProblem(name, content);

  async function make(): Promise<void> {
    if (disabled || problem) return;
    setError(null);
    setMaking(true);
    const outcome = await onCreate(place, name);
    setMaking(false);
    if (outcome.status === "done") onMade(outcome.folderId);
    else if (outcome.status === "refused") setError([outcome.error.message, outcome.error.details].filter(Boolean).join(" "));
    else if (outcome.status === "stale-refreshed") setError("This folder changed outside the app. The list is updated; try again.");
    else if (outcome.status === "unavailable") setError("The folder can't be made right now. Try again.");
    else onStale();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    // Enter that ends the input of an accented letter belongs to the input method.
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void make();
  }

  return (
    <div className="new-folder-row" role="group" aria-label="New folder" onKeyDown={onKeyDown}>
      <div className="new-folder-fields">
        <label className="dialog-field">New folder name<input ref={inputRef} value={name} onChange={(event) => { setTyped(event.target.value); setError(null); }} disabled={disabled} aria-invalid={problem !== null} aria-describedby={problem ? problemId : undefined} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} /></label>
        {chosen
          ? <label className="dialog-field">In<select value={place.id} disabled={disabled} onChange={(event) => { setInsteadOf(event.target.value === chosen.id ? null : chosen.id); setError(null); }}>{[chosen, current].map((folder) => <option key={folder.id} value={folder.id}>{nameOf(folder)}</option>)}</select></label>
          : <div className="dialog-field">In<span className="new-folder-place">{nameOf(current)}</span></div>}
      </div>
      {error && <div className={onReadAgain ? "dialog-error move-unreachable" : "dialog-error"} role="alert">{onReadAgain ? <><span>{error}</span> <button className="secondary-button" type="button" onClick={onReadAgain} disabled={disabled}>Read again</button></> : error}</div>}
      <div className="new-folder-actions">
        <div id={problemId} className="rename-problem" role="status">{problem}</div>
        <button className="secondary-button" type="button" aria-label="Cancel new folder" onClick={onCancel} disabled={disabled}>Cancel</button>
        <button className="secondary-button" type="button" onClick={() => void make()} disabled={disabled || problem !== null}>{making ? "Making…" : "Make folder"}</button>
      </div>
    </div>
  );
}

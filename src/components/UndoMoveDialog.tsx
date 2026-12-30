import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import type { DeletedItem } from "../deleteUndo";
import { importUndoneText, type ImportUndo } from "../importUndo";
import type { LibraryMoveUndo } from "../libraryMove";
import { plural } from "../plural";
import type { LeftOut } from "../renameUndo";
import type { AppError, Asset, AssetMoveResult, BulkTagResult, LibraryMoveResult, UndoDeleteResult, UndoImportResult } from "../types";
import { LibraryMoveOutcome } from "./LibraryMoveOutcome";
import { MoveOutcome } from "./MoveOutcome";
import { PagedList } from "./PagedList";
import { useDialogKeys } from "./useDialogKeys";

/** Why an undo didn't happen, or what it left behind. */
export type UndoFailure =
  | { problem: string }
  | { kind: "rename" | "move"; targets: Asset[]; result: AssetMoveResult }
  | { kind: "library-move"; items: LibraryMoveUndo["items"]; result: LibraryMoveResult }
  | { kind: "tags"; targets: Asset[]; result: BulkTagResult }
  | { kind: "notes"; targets: Asset[]; result: BulkTagResult }
  | { kind: "tag-rename"; targets: Asset[]; tags: BulkTagResult | null; leftOut: LeftOut[]; keptSearches: string[]; error: AppError | null }
  | { kind: "import"; undo: ImportUndo; result: UndoImportResult; leftOut: LeftOut[] }
  | { kind: "delete"; targets: DeletedItem[]; result: UndoDeleteResult; /** Copies that still have the tags they got before the Delete. */ tagsLeft?: LeftOut[] };

/** What an undone tag or notes edit that stopped halfway did. */
function TagOutcome({ targets, result, what = "Tags" }: { targets: readonly Asset[]; result: BulkTagResult; what?: "Tags" | "Notes" }) {
  const back = new Set(result.assets.map((asset) => asset.id));
  const left = targets.filter((asset) => !back.has(asset.id));
  const { error } = result;
  return (
    <>
      <p className="bulk-target-summary" role="status">{back.size} of {targets.length} {targets.length === 1 ? "item" : "items"} changed back.</p>
      {error && <div className="dialog-error" role="alert">{error.details ?? error.message}{error.path && <> <code>{error.path}</code></>}</div>}
      {left.length > 0 && <div className="move-outcome-group"><strong>{what} not changed back</strong><PagedList label="Items not changed back" noun="items" items={left} render={(asset) => <li key={asset.id}><span>{asset.relativePath}</span></li>} /></div>}
    </>
  );
}

function LeftOutList({ items }: { items: readonly LeftOut[] }) {
  return items.length === 0 ? null : <div className="move-outcome-group"><strong>Left as they are</strong><PagedList label="Items left as they are" noun="items" items={items} render={(item) => <li key={item.id}><span>{item.relativePath}</span> <em>{item.reason}</em></li>} /></div>;
}

function KeptSearches({ names }: { names: readonly string[] }) {
  return names.length === 0 ? null : <div className="move-outcome-group"><strong>Saved searches you changed since, left as they are</strong><PagedList label="Saved searches left as they are" noun="saved searches" items={names} render={(name, index) => <li key={`${name}-${index}`}><span>{name}</span></li>} /></div>;
}

/** What an undone import that didn't go back completely did, or left as it was. */
function ImportOutcome({ undo, result, leftOut }: Extract<UndoFailure, { kind: "import" }>) {
  const { error, undone, notUndone, settings, keptSearches } = result;
  const total = undo.items.length;
  const summary = [
    total > 0 && `${undone.length} of ${plural(total, "item")} changed back.`,
    !settings.left && undo.searches > 0 && `${settings.searches} of ${plural(undo.searches, "saved search", "saved searches")} changed back.`,
    settings.left && "Saved searches and pinned categories are not changed back yet. Choose Undo again for them.",
  ].filter(Boolean).join(" ");
  return (
    <>
      <p className="bulk-target-summary" role="status">{importUndoneText(result) === null && !error ? "Nothing could be changed back. Nothing was changed." : summary}</p>
      {error && <div className="dialog-error" role="alert">{[error.message, error.details].filter(Boolean).join(": ")}{error.path && <> <code>{error.path}</code></>}</div>}
      {notUndone.length > 0 && <div className="move-outcome-group"><strong>Not changed back yet</strong><p>Choose Undo again for the rest.</p><PagedList label="Items not changed back" noun="items" items={notUndone} render={(item) => <li key={item.path}><span>{item.path}</span></li>} /></div>}
      <LeftOutList items={leftOut} />
      <KeptSearches names={keptSearches} />
    </>
  );
}

/** What an undone tag rename that didn't go back completely did, or left as it was. */
function TagRenameOutcome({ targets, tags, leftOut, keptSearches, error }: Extract<UndoFailure, { kind: "tag-rename" }>) {
  return (
    <>
      {tags?.error ? <TagOutcome targets={targets} result={tags} />
        : error ? <>
          <p className="bulk-target-summary" role="status">The tags are back, but not every saved search, filter or pin. Choose Undo again for the rest.</p>
          <div className="dialog-error" role="alert">{error.details ?? error.message}{error.path && <> <code>{error.path}</code></>}</div>
        </>
        : <p className="bulk-target-summary" role="status">The rename is undone, except for what is listed here.</p>}
      <LeftOutList items={leftOut} />
      <KeptSearches names={keptSearches} />
    </>
  );
}

/** What an undone Delete that didn't go back completely did. */
function DeleteOutcome({ targets, result, tagsLeft = [] }: Extract<UndoFailure, { kind: "delete" }>) {
  const { error } = result;
  const those = (ids: readonly string[]) => targets.filter((item) => ids.includes(item.id));
  const left = those(result.notRestored);
  const bare = those(result.withoutTags);
  return (
    <>
      <p className="bulk-target-summary" role="status">{result.restored.length} of {targets.length} {targets.length === 1 ? "item" : "items"} brought back.</p>
      {error && <div className="dialog-error" role="alert">{[error.message, error.details].filter(Boolean).join(": ")}{error.path && <> <code>{error.path}</code></>}</div>}
      {left.length > 0 && <div className="move-outcome-group"><strong>Still in Trash / Recycle Bin</strong><PagedList label="Items still in Trash / Recycle Bin" noun="items" items={left} render={(item) => <li key={item.id}><span>{item.relativePath}</span></li>} /></div>}
      {bare.length > 0 && <div className="move-outcome-group"><strong>Back without their tags and notes</strong>{!error && <p>Another item in this library now has the same metadata ID.</p>}<PagedList label="Items without their tags" noun="items" items={bare} render={(item) => <li key={item.id}><span>{item.relativePath}</span></li>} /></div>}
      {tagsLeft.length > 0 && <div className="move-outcome-group"><strong>Added tags not removed</strong><PagedList label="Items with added tags" noun="items" items={tagsLeft} render={(item) => <li key={item.id}><span>{item.relativePath}</span> <em>{item.reason}</em></li>} /></div>}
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
        <div className="workflow-dialog-heading"><div><h2 id={titleId}>{"problem" in failure ? "Can't undo" : failure.kind === "import" && !failure.result.error ? (importUndoneText(failure.result) !== null ? "Undone, with exceptions" : "Can't undo") : failure.kind === "tag-rename" && !failure.error ? "Undone, with exceptions" : "Undo didn't finish"}</h2></div><button className="icon-button" type="button" aria-label="Close undo" onClick={onClose}><X size={17} /></button></div>
        {"problem" in failure
          ? <div className="dialog-error" role="alert">{failure.problem} Nothing was changed.</div>
          : failure.kind === "library-move" ? <LibraryMoveOutcome targets={failure.items} result={failure.result} back />
          : failure.kind === "delete" ? <DeleteOutcome {...failure} />
          : failure.kind === "import" ? <ImportOutcome {...failure} />
          : failure.kind === "tag-rename" ? <TagRenameOutcome {...failure} />
          : failure.kind === "tags" || failure.kind === "notes" ? <TagOutcome targets={failure.targets} result={failure.result} what={failure.kind === "notes" ? "Notes" : "Tags"} />
          : <MoveOutcome targets={failure.targets} result={failure.result} action={failure.kind === "rename" ? "renamed back" : "moved back"} />}
        <div className="dialog-actions"><button ref={closeRef} className="primary-button" type="button" onClick={onClose}>Close</button></div>
      </section>
    </div>
  );
}

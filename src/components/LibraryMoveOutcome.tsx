import type { LibraryMoveResult } from "../types";
import { PagedList } from "./PagedList";

/** What a move to another library, or its undo, that didn't go fully as asked did. `targets` are the items by row ID. */
export function LibraryMoveOutcome({ targets, result, back = false }: { targets: readonly { id: string; relativePath: string }[]; result: LibraryMoveResult; back?: boolean }) {
  const byId = new Map(targets.map((item) => [item.id, item.relativePath]));
  const { moved, notMoved, inBoth, tagsLeftThere, oldEntriesLeft, error } = result;
  const [here, there] = back ? ["the other library", "this library"] : ["this library", "the other library"];
  return (
    <>
      <p className="bulk-target-summary" role="status">{moved.length} of {targets.length} {targets.length === 1 ? "item" : "items"} moved{back ? " back" : ""}{moved.length > 0 ? " with tags and notes" : ""}.</p>
      {error && <div className="dialog-error" role="alert">{error.message}{error.path && <> <code>{error.path}</code></>}{error.details && <details><summary>Details</summary>{error.details}</details>}</div>}
      {notMoved.length > 0 && <div className="move-outcome-group"><strong>Not moved, still in {here}</strong><PagedList label="Items not moved" noun="items" items={notMoved} render={(id) => <li key={id}><span>{byId.get(id) ?? id}</span></li>} /></div>}
      {inBoth.length > 0 && <div className="move-outcome-group"><strong>In both libraries now</strong><p className="dialog-hint">The original could not go to the Trash / Recycle Bin, and the copy could not be taken back. Both have their tags. Delete the one you don't need.</p><PagedList label="Items in both libraries" noun="items" items={inBoth} render={(item) => <li key={item.assetId}><span>{item.from}</span></li>} /></div>}
      {tagsLeftThere.length > 0 && <div className="move-outcome-group"><strong>Tags left in {there}</strong><p className="dialog-hint">They show as Missing there. Moving the item again uses them, or remove them there with Remove missing entry.</p><PagedList label="Tags without their item" noun="items" items={tagsLeftThere} render={(path) => <li key={path}><span>{path}</span></li>} /></div>}
      {oldEntriesLeft && <p className="dialog-hint">The old folder still holds the tags of moved items, so they show as Missing in {here}. The app removes those of files by itself after a later check. Those of folders can be removed there with Remove missing entry.</p>}
    </>
  );
}

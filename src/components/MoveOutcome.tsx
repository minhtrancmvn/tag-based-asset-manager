import { PagedList } from "./PagedList";
import type { Asset, AssetMoveResult } from "../types";

/** Whether everything went as asked, so there is nothing left to tell. */
export function isComplete(result: AssetMoveResult): boolean {
  return result.error === null && result.notMoved.length === 0 && result.leftElsewhere.length === 0 && !result.oldEntriesLeft;
}

export function SubtitleNote({ names, action }: { names: readonly string[]; action: "renamed" | "moved" }) {
  if (names.length === 0) return null;
  const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
  return <p className="bulk-warning">The subtitles {names.slice(0, 3).join(", ")}{more} will not be {action}, so the video will no longer find them.</p>;
}

/** What a rename or move that didn't go fully as asked did, item by item. */
export function MoveOutcome({ targets, result, action }: { targets: readonly Asset[]; result: AssetMoveResult; action: "renamed" | "moved" | "renamed back" | "moved back" }) {
  const byId = new Map(targets.map((asset) => [asset.id, asset.relativePath]));
  const { moved, notMoved, leftElsewhere, error } = result;
  return (
    <>
      <p className="bulk-target-summary" role="status">{moved.length} of {targets.length} {targets.length === 1 ? "item" : "items"} {action}{moved.length > 0 ? " with tags and notes" : ""}.</p>
      {error && <div className="dialog-error" role="alert">{error.message}{error.path && <> <code>{error.path}</code></>}{error.details && <details><summary>Details</summary>{error.details}</details>}</div>}
      {notMoved.length > 0 && <div className="move-outcome-group"><strong>Not {action}, still {action.endsWith("back") ? "where they were" : "in the old place"}</strong><PagedList label={`Items not ${action}`} noun="items" items={notMoved} render={(id) => <li key={id}><span>{byId.get(id) ?? id}</span></li>} /></div>}
      {leftElsewhere.length > 0 && <div className="move-outcome-group"><strong>In the new place without tags</strong><p className="dialog-hint">The app couldn't save the tags or put these items back. Their tags are still on the Missing row in the old folder.</p><PagedList label="Items without their tags" noun="items" items={leftElsewhere} render={(item) => <li key={item.from}><span>{item.to}</span><em>was {item.from}</em></li>} /></div>}
      {result.oldEntriesLeft && <p className="dialog-hint">The old folder still holds a copy of the tags, so these items can show a duplicate warning. The app removes the copy by itself after a later check, once it can write there.</p>}
    </>
  );
}

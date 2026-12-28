import { useId } from "react";
import type { VideoSubtitles } from "../assetName";
import { PagedList } from "./PagedList";
import type { Asset, AssetMoveResult } from "../types";

/** Whether everything went as asked, so there is nothing left to tell. */
export function isComplete(result: AssetMoveResult): boolean {
  return result.error === null && result.notMoved.length === 0 && result.leftElsewhere.length === 0 && !result.oldEntriesLeft;
}

const SHOWN_NAMES = 3;

/** Offers to take the subtitles along with their video, and names the ones that stay. The Delete dialog lists the ones that go itself. */
export function SubtitleChoice({ subtitles, action, checked, disabled, onChange }: { subtitles: VideoSubtitles; action: "rename" | "move" | "delete"; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  const namesId = useId();
  const { along, stay, several } = subtitles;
  if (along.length + stay.length === 0) return null;
  const list = `${along.slice(0, SHOWN_NAMES).map((asset) => asset.name).join(", ")}${along.length > SHOWN_NAMES ? ` and ${along.length - SHOWN_NAMES} more` : ""}`;
  const listed = action === "delete";
  return (
    <div className="subtitle-choice">
      {along.length > 0 && <label><input type="checkbox" checked={checked} disabled={disabled} aria-describedby={listed ? undefined : namesId} onChange={(event) => onChange(event.target.checked)} /><span>Also {action} {several ? "their" : "its"} subtitles{!listed && <small id={namesId}>{list}</small>}</span></label>}
      {along.length > 0 && !checked && <p className={listed ? "subtitle-stays" : "bulk-warning"}>{listed ? `${list} ${along.length === 1 ? "stays" : "stay"} in the folder.` : `${several ? "The videos" : "The video"} will no longer find ${along.length === 1 ? "this file" : "these files"}.`}</p>}
      {stay.slice(0, SHOWN_NAMES).map(({ name, reason }) => <p key={name} className="subtitle-stays">{name} stays, because {reason}.</p>)}
      {stay.length > SHOWN_NAMES && <p className="subtitle-stays">{stay.length - SHOWN_NAMES} more subtitle {stay.length - SHOWN_NAMES === 1 ? "file stays" : "files stay"}.</p>}
    </div>
  );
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

import { FileArchive, X } from "lucide-react";
import type { ZipSearch } from "../zipSearch";
import type { Asset } from "../types";

const files = (count: number): string => `${count} ZIP file${count === 1 ? "" : "s"}`;

/** Above the list during a text search: offers to look into the ZIP files in reach. `zips` are those of the other filters. */
export function ZipSearchLine({ zips, search, disabled, onHide }: { zips: readonly Asset[]; search: ZipSearch; disabled: boolean; onHide: () => void }) {
  const { progress, full, look, stop, stateOf } = search;
  if (progress) {
    return <div className="zip-search" role="status">
      <FileArchive size={15} aria-hidden="true" />
      <span>Looking into ZIP files: {progress.done} of {progress.total}</span>
      <button type="button" className="quiet-button" onClick={stop}>Stop</button>
    </div>;
  }
  const unread = zips.filter((zip) => stateOf(zip) === null);
  const cloud = zips.filter((zip) => stateOf(zip) === "cloud");
  const unreadable = zips.filter((zip) => stateOf(zip) === "unreadable");
  const failed = [...cloud, ...unreadable];
  const offer = unread.length > 0 && !full;
  const parts = [
    unread.length > 0 && `${files(unread.length)} ${unread.length === 1 ? "is" : "are"} searched only by name${full ? ", because the others already hold very many files" : ""}.`,
    cloud.length > 0 && `${files(cloud.length)} ${cloud.length === 1 ? "is" : "are"} only in the cloud.`,
    unreadable.length > 0 && `${files(unreadable.length)} could not be read.`,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return <div className="zip-search" role="status">
    <FileArchive size={15} aria-hidden="true" />
    <span title={failed.length > 0 ? failed.slice(0, 20).map((zip) => zip.relativePath).join("\n") : undefined}>{parts.join(" ")}</span>
    {(offer || failed.length > 0) && <button type="button" className="quiet-button" disabled={disabled} onClick={() => look(offer ? unread : failed)}>{offer ? "Look inside" : "Try again"}</button>}
    <button type="button" className="icon-button" onClick={onHide} aria-label="Hide the note about ZIP files" title="Hide until the app is opened again"><X size={15} /></button>
  </div>;
}

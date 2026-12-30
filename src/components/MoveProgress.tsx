import { formatSize } from "../catalog";
import type { LibraryMoveProgress } from "../types";

/** How far copying is. The bar covers copying and comparing, so it runs to twice the size. */
export function MoveProgress({ progress, stopping, label = "Move progress" }: { progress: LibraryMoveProgress | null; stopping: boolean; label?: string }) {
  const { doneBytes, totalBytes, finishing } = progress ?? { doneBytes: 0, totalBytes: 0, finishing: false };
  return (
    <div className="duplicates-progress">
      <p role="status">{finishing ? "Finishing…" : stopping ? "Stopping…" : "Copying and checking the items…"}</p>
      <progress aria-label={label} max={Math.max(totalBytes, 1)} value={finishing ? Math.max(totalBytes, 1) : Math.min(doneBytes, totalBytes)} />
      {totalBytes > 0 && !finishing && <small>{formatSize(doneBytes / 2)} of {formatSize(totalBytes / 2)}</small>}
    </div>
  );
}

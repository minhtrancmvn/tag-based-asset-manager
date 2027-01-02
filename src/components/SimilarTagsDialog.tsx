import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { plural } from "../plural";
import type { CountedTag, SimilarPair } from "../similarTags";
import { useTagColorAttribute } from "../tagColors";
import { useDialogKeys } from "./useDialogKeys";

interface SimilarTagsDialogProps {
  pairs: readonly SimilarPair[];
  /** Opens the rename of `from` into `to`, with its preview. Nothing is changed here. */
  onMerge: (pair: SimilarPair, from: string, to: string) => void;
  /** The two are not the same: leaves the pair out until the app is closed. */
  onHide: (pair: SimilarPair) => void;
  onClose: () => void;
}

const PAGE = 50;

/** Lists tags that may be one and the same, to make one of each two. */
export function SimilarTagsDialog({ pairs, onMerge, onHide, onClose }: SimilarTagsDialogProps) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const colorOf = useTagColorAttribute();
  const { dialogRef, onKeyDown } = useDialogKeys(false, onClose);
  const [shown, setShown] = useState(PAGE);
  // Not in a layout effect: the rename gives the focus back to what had it only after those.
  useEffect(() => { headingRef.current?.focus(); }, []);

  const label = (pair: SimilarPair, { name }: CountedTag) => pair.mode === "prefix" ? `${name}:` : name;
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="workflow-dialog similar-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><h2 ref={headingRef} tabIndex={-1} id={titleId}>Similar tags</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X size={17} /></button></div>
        <p>{pairs.length === 0 ? "No two tags of this library look like the same one written in two ways." : "These may be the same tag written in two ways. Choose the one to keep; you see what changes before anything is written."}</p>
        {pairs.length > 0 && <ul className="similar-list" aria-label="Similar tags">
          {pairs.slice(0, shown).map((pair) => (
            <li key={pair.key}>
              <div className="similar-tags">
                {pair.tags.map((tag, index) => {
                  const other = pair.tags[1 - index]!;
                  return <div key={tag.name}>
                    <span className="tag-chip" {...colorOf(label(pair, tag))} title={label(pair, tag)}>{label(pair, tag)}</span>
                    <span className="similar-count">{plural(tag.count, "item")}</span>
                    <button type="button" className="secondary-button" aria-label={`Keep ${label(pair, tag)} instead of ${label(pair, other)}`} onClick={() => onMerge(pair, other.name, tag.name)}>Keep this</button>
                  </div>;
                })}
              </div>
              <div className="similar-reason"><span>{pair.mode === "prefix" ? `Two groups. ${pair.reason}` : pair.reason}</span><button type="button" className="quiet-button" aria-label={`Not the same: ${label(pair, pair.tags[0])} and ${label(pair, pair.tags[1])}`} onClick={() => { onHide(pair); headingRef.current?.focus(); }}>Not the same</button></div>
            </li>
          ))}
        </ul>}
        {pairs.length > shown && <button type="button" className="quiet-button" onClick={() => setShown(shown + PAGE)}>Show more ({pairs.length - shown})</button>}
        <div className="dialog-actions"><button className="secondary-button" type="button" onClick={onClose}>Close</button></div>
      </section>
    </div>
  );
}

import { useEffect, useId, useLayoutEffect, useState } from "react";
import { X } from "lucide-react";
import type { Asset } from "../types";
import { TagEditor } from "./TagEditor";
import { useDialogKeys } from "./useDialogKeys";

/** Where the box opens, in window coordinates: under `bottom`, or above `top` when there is no room below. */
export interface TagPopoverPlace { left: number; top: number; bottom: number }

interface TagPopoverProps {
  asset: Asset;
  place: TagPopoverPlace;
  availableTags: string[];
  /** The item's tags can't be changed right now. */
  disabled: boolean;
  saving: boolean;
  onAdd: (tag: string) => Promise<boolean>;
  onRemove: (tag: string) => Promise<boolean>;
  onClose: () => void;
}

const EDGE = 8;
const GAP = 4;

/** The tags of one item in a small box beside it, for places without room for the list's own tag field. */
export function TagPopover({ asset, place, availableTags, disabled, saving, onAdd, onRemove, onClose }: TagPopoverProps) {
  const titleId = useId();
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState(false);
  const { dialogRef, onKeyDown } = useDialogKeys(saving, onClose);

  useLayoutEffect(() => {
    const box = dialogRef.current;
    if (!box) return undefined;
    const fit = () => {
      const { width, height } = box.getBoundingClientRect();
      const below = place.bottom + GAP;
      const top = below + height + EDGE > window.innerHeight ? place.top - GAP - height : below;
      box.style.left = `${Math.max(EDGE, Math.min(place.left, window.innerWidth - width - EDGE))}px`;
      box.style.top = `${Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [dialogRef, place, asset.tags, failed]);

  // The field is disabled while a tag is saved and loses the focus with it.
  useEffect(() => {
    if (!disabled && !saving) dialogRef.current?.querySelector<HTMLElement>(".tag-add-input")?.focus({ preventScroll: true });
  }, [dialogRef, disabled, saving]);

  async function run(change: () => Promise<boolean>): Promise<boolean> {
    setFailed(false);
    const saved = await change();
    if (!saved) setFailed(true);
    return saved;
  }

  /** A tag that was typed but not entered is added first. */
  async function finish(): Promise<void> {
    const tag = draft.trim().toLowerCase();
    if (tag && !asset.tags.some((current) => current.toLowerCase() === tag) && !await run(() => onAdd(tag))) return;
    onClose();
  }

  return (
    // A click beside the box closes it, but never throws typed text away.
    <div className="tag-popover-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving && draft.trim() === "") onClose(); }}>
      <section
        ref={dialogRef}
        className="tag-popover"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onKeyDownCapture={(event) => {
          // The tag editor keeps the keys pressed on its buttons to itself.
          if (event.key === "Escape" && event.target instanceof HTMLButtonElement) onKeyDown(event);
        }}
      >
        <div className="tag-popover-heading"><h2 id={titleId} title={asset.relativePath}>Tags of {asset.name}</h2><button className="icon-button" type="button" aria-label="Close tags" onClick={onClose} disabled={saving}><X size={15} /></button></div>
        <TagEditor tags={asset.tags} availableTags={availableTags} disabled={disabled} busy={saving} onAdd={(tag) => run(() => onAdd(tag))} onRemove={(tag) => run(() => onRemove(tag))} onCancel={onClose} value={draft} onValueChange={setDraft} />
        {failed && <p className="tag-popover-error" role="alert">The tags were not changed. The message above the list says why.</p>}
        <div className="tag-popover-actions"><span>Press Enter to add a tag.</span><button className="secondary-button" type="button" onClick={() => void finish()} disabled={disabled || saving}>Done</button></div>
      </section>
    </div>
  );
}

import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import { FolderOpen, Trash2, X } from "lucide-react";
import { ageAgainst, sizeAgainst, tagsOnlyOn } from "../compareFiles";
import { useTagColorAttribute } from "../tagColors";
import type { Asset } from "../types";
import { ViewLink } from "../viewLink";
import { PreviewBody } from "./AssetPreview";
import { useDialogKeys } from "./useDialogKeys";

type Loaders = Omit<ComponentProps<typeof PreviewBody>, "asset" | "libraryId" | "disabled" | "onKeepNote" | "onUnpackPart" | "onShown" | "large" | "viewLink">;

interface CompareDialogProps {
  assets: readonly [Asset, Asset];
  libraryId: string;
  disabled: boolean;
  loaders: Loaders;
  formatSize: (value: number | null) => string;
  onShow: (asset: Asset) => void;
  /** Opens the question before a file goes to the Trash; null when it can't. */
  onDelete: ((asset: Asset) => void) | null;
  onClose: () => void;
}

/** With the time of day, since versions of a file are often made on the same one. */
function moment(value: string | null): string {
  return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
}

/** One read after the other: asking for a second model or PDF stops the first. */
function useInTurn(loaders: Loaders): Loaders {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return useMemo(() => Object.fromEntries(Object.entries(loaders).map(([name, load]) => [name, typeof load !== "function" ? load : (...args: unknown[]) => {
    const next = last.current.then(() => (load as (...args: unknown[]) => unknown)(...args));
    last.current = next.catch(() => {});
    return next;
  }])) as unknown as Loaders, Object.values(loaders));
}

/** Two files side by side, 3D models at the same scale and turned together. */
export function CompareDialog({ assets, libraryId, disabled, loaders, formatSize, onShow, onDelete, onClose }: CompareDialogProps) {
  const { dialogRef, onKeyDown } = useDialogKeys(false, onClose);
  const colorOf = useTagColorAttribute();
  const inTurn = useInTurn(loaders);
  const link = useMemo(() => new ViewLink(), []);
  useEffect(() => { dialogRef.current?.focus(); }, [dialogRef]);
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} tabIndex={-1} className="workflow-dialog compare-dialog" role="dialog" aria-modal="true" aria-label="Compare two files" onKeyDown={onKeyDown}>
        <div className="workflow-dialog-heading"><div><h2>Compare</h2></div><button className="icon-button" type="button" aria-label="Close" title="Close (Esc)" onClick={onClose}><X size={17} /></button></div>
        <div className="compare-sides">
          {assets.map((asset, index) => {
            const other = assets[1 - index]!;
            const own = tagsOnlyOn(asset, other);
            const [age, size] = [ageAgainst(asset, other), sizeAgainst(asset, other)];
            return (
              <section key={asset.id} className="compare-side" aria-label={asset.name}>
                <h3 title={asset.relativePath}>{asset.name}<small>{asset.relativePath}</small></h3>
                <div className="preview-dialog-body compare-preview"><PreviewBody {...inTurn} asset={asset} libraryId={libraryId} disabled={disabled} viewLink={link} /></div>
                <dl className="compare-facts">
                  <dt>Modified</dt><dd>{moment(asset.modifiedAt)}{age && <em>{age}</em>}</dd>
                  <dt>File size</dt><dd>{formatSize(asset.sizeBytes ?? null)}{size && <em>{size}</em>}</dd>
                  <dt>Tags</dt><dd className="compare-tags">{asset.tags.length === 0 ? "None" : asset.tags.map((tag) => {
                    const only = own.has(tag.trim().toLowerCase());
                    return <span key={tag} className={`tag-chip${only ? " compare-only" : ""}`} {...colorOf(tag)} title={only ? "Only this one has it" : "Both have it"}>{tag}{only && <span className="sr-only"> (only here)</span>}</span>;
                  })}</dd>
                  {asset.notes?.trim() && <><dt>Notes</dt><dd className="compare-notes">{asset.notes.trim()}</dd></>}
                </dl>
                <div className="compare-actions">
                  <button type="button" className="quiet-button" onClick={() => onShow(asset)}><FolderOpen size={14} /> Show in its folder</button>
                  <button type="button" className="quiet-button bulk-delete-button" disabled={disabled || !onDelete} onClick={() => onDelete?.(asset)}><Trash2 size={14} /> Delete…</button>
                </div>
              </section>
            );
          })}
        </div>
      </section>
    </div>
  );
}

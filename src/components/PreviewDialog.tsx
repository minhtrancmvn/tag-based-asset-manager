import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import type { Asset, PreviewResult } from "../types";
import type { ModelMesh } from "../modelMesh";
import type { DocumentPreview } from "../documentPreview";
import type { VideoSource } from "../videoSource";
import type { InsideSubtitles, Subtitles } from "../subtitles";
import { PreviewBody, type ShownPreview } from "./AssetPreview";

interface PreviewDialogProps {
  asset: Asset;
  libraryId: string;
  disabled: boolean;
  load: (asset: Asset) => Promise<PreviewResult | null>;
  loadModel: (asset: Asset) => Promise<ModelMesh | null>;
  loadPdf: (asset: Asset) => Promise<ArrayBuffer | null>;
  loadDocument: (asset: Asset) => Promise<DocumentPreview | null>;
  loadVideo: (asset: Asset, readAll?: boolean) => Promise<VideoSource | null>;
  loadSubtitles?: (asset: Asset) => Promise<Subtitles | null>;
  loadInsideSubtitles?: (asset: Asset, track: number | null, readAll?: boolean) => Promise<InsideSubtitles | null>;
  onClose: () => void;
  onShown?: (kind: ShownPreview) => void;
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && target.closest("button, input, textarea, select, a[href], video") !== null;

/**
 * Larger preview of one file, opened with Space like Quick Look. Space or Escape closes it. Focus returns to what had
 * it before, or to the file's row when that node was replaced while the window was open.
 */
export function PreviewDialog({ asset, libraryId, disabled, load, loadModel, loadPdf, loadDocument, loadVideo, loadSubtitles, loadInsideSubtitles, onClose, onShown }: PreviewDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const assetId = useRef(asset.id);
  assetId.current = asset.id;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      const previous = previousFocus.current;
      if (previous?.isConnected) { previous.focus(); return; }
      const row = [...document.querySelectorAll<HTMLElement>("tr[data-asset-id]")].find((item) => item.dataset.assetId === assetId.current);
      row?.focus();
    };
  }, []);

  // Escape is caught on its way down: once a video has played, WebKit's player controls keep the key press to themselves.
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === " " && !typing(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      // Still held down from opening the window.
      if (!event.repeat) onClose();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = [...dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), canvas[tabindex]")];
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} tabIndex={-1} className="workflow-dialog preview-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={handleKeyDown}>
        <div className="workflow-dialog-heading">
          <div><h2 id={titleId} title={asset.name}>{asset.name}</h2>{asset.relativePath !== asset.name && <p className="dialog-subtitle" title={asset.relativePath}>{asset.relativePath}</p>}</div>
          <button className="icon-button" type="button" aria-label="Close preview" title="Close (Space or Esc)" onClick={onClose}><X size={17} /></button>
        </div>
        <div className="preview-dialog-body">
          <PreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={load} loadModel={loadModel} loadPdf={loadPdf} loadDocument={loadDocument} loadVideo={loadVideo} loadSubtitles={loadSubtitles} loadInsideSubtitles={loadInsideSubtitles} onShown={onShown} large />
        </div>
      </section>
    </div>
  );
}

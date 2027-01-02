import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Asset, PreviewResult } from "../types";
import type { ModelMesh } from "../modelMesh";
import type { DocumentPreview } from "../documentPreview";
import type { ModelFacts } from "../modelFacts";
import type { PrintFacts } from "../printFacts";
import type { ZipContents, ZipItem } from "../zipContents";
import type { VideoSource } from "../videoSource";
import type { InsideSubtitles, Subtitles } from "../subtitles";
import { keyTakesOff, type TagKeys } from "../tagKeys";
import { useTagColorAttribute } from "../tagColors";
import type { SuggestedTag } from "../suggestedTags";
import type { ThumbnailApi } from "../thumbnailApi";
import { SuggestedTags } from "./SuggestedTags";
import { TagEditor } from "./TagEditor";
import { NotesText } from "./NotesText";
import { PreviewBody, type ShownPreview } from "./AssetPreview";

/** What the tag field of the window needs. */
export interface PreviewTagging {
  availableTags: string[];
  saving: boolean;
  suggestions: readonly SuggestedTag[];
  onAdd: (tag: string) => Promise<boolean>;
  onRemove: (tag: string) => Promise<boolean>;
}

interface PreviewDialogProps {
  asset: Asset;
  libraryId: string;
  disabled: boolean;
  load: (asset: Asset) => Promise<PreviewResult | null>;
  loadModel: (asset: Asset) => Promise<ModelMesh | null>;
  loadPdf: (asset: Asset) => Promise<ArrayBuffer | null>;
  loadDocument: (asset: Asset) => Promise<DocumentPreview | null>;
  loadModelFacts?: (asset: Asset) => Promise<ModelFacts | null>;
  loadPrint?: (asset: Asset) => Promise<PrintFacts | null>;
  loadZip?: (asset: Asset) => Promise<ZipContents | null>;
  loadZipItem?: (asset: Asset, inside: string) => Promise<ZipItem | null>;
  onUnpackPart?: (asset: Asset) => ((path: string) => void) | undefined;
  loadVideo: (asset: Asset, readAll?: boolean) => Promise<VideoSource | null>;
  loadSubtitles?: (asset: Asset) => Promise<Subtitles | null>;
  loadInsideSubtitles?: (asset: Asset, track: number | null, readAll?: boolean) => Promise<InsideSubtitles | null>;
  /** The place of this file among those that can be shown one after the other. */
  place?: { index: number; total: number; gone: boolean };
  /** Tags with a number key, as buttons above the file. */
  tagKeys?: TagKeys;
  onTagKey?: (key: string) => void;
  /** Without it the tags are only shown. */
  tagging?: PreviewTagging;
  /** Shows the file before or after this one. */
  onStep?: (by: -1 | 1) => void;
  onClose: () => void;
  onShown?: (kind: ShownPreview) => void;
  /** Draws the card of a model from another side. */
  onUseOnCard?: ThumbnailApi["useView"];
}

interface PreviewTagsProps {
  asset: Asset;
  keys: TagKeys;
  disabled: boolean;
  onKey?: (key: string) => void;
  tagging?: PreviewTagging;
  boxRef: RefObject<HTMLDivElement | null>;
  /** Escape in the tag field. */
  onLeave: () => void;
  /** Enter in the empty tag field. */
  onNext?: () => void;
}

/** The file's tags, after the ones that have a number key. A click on one of those does what its key does. */
function PreviewTags({ asset, keys, disabled, onKey, tagging, boxRef, onLeave, onNext }: PreviewTagsProps) {
  const colorOf = useTagColorAttribute();
  const quick = onKey ? Object.keys(keys).sort() : [];
  const others = asset.tags.filter((tag) => !quick.some((key) => keys[key] === tag.trim().toLowerCase()));
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState(false);
  // The field is disabled while a tag is saved and loses the focus with it.
  const wasTyping = useRef(false);
  const off = disabled || tagging?.saving === true;
  useEffect(() => {
    if (off || !wasTyping.current) return;
    wasTyping.current = false;
    boxRef.current?.querySelector<HTMLElement>(".tag-add-input")?.focus({ preventScroll: true });
  }, [off, boxRef]);
  useEffect(() => setFailed(false), [asset.id]);

  async function change(run: () => Promise<boolean>): Promise<boolean> {
    wasTyping.current = true;
    setFailed(false);
    const saved = await run();
    if (!saved) setFailed(true);
    return saved;
  }

  if (!tagging && quick.length + others.length === 0) return null;
  return (
    <div ref={boxRef} className="preview-tags" role="group" aria-label="Tags">
      {quick.map((key) => <button key={key} type="button" className="preview-tag-key" {...colorOf(keys[key]!)} aria-pressed={keyTakesOff([asset], keys[key]!)} aria-disabled={disabled} title={`Key ${key}`} onClick={() => { if (!disabled) onKey?.(key); }}><kbd>{key}</kbd>{keys[key]}</button>)}
      {tagging ? <div
        className="preview-tag-field"
        onKeyDownCapture={(event) => {
          const field = event.target;
          if (event.key !== "Enter" || event.repeat || event.nativeEvent.isComposing || draft.trim() !== "" || !(field instanceof HTMLInputElement) || field.hasAttribute("aria-activedescendant")) return;
          event.preventDefault();
          event.stopPropagation();
          onNext?.();
        }}
      >
        <TagEditor
          tags={others}
          availableTags={tagging.availableTags}
          disabled={disabled}
          busy={tagging.saving}
          onAdd={(tag) => asset.tags.some((current) => current.trim().toLowerCase() === tag) ? Promise.resolve(true) : change(() => tagging.onAdd(tag))}
          onRemove={(tag) => change(() => tagging.onRemove(tag))}
          onCancel={onLeave}
          value={draft}
          onValueChange={setDraft}
        />
      </div> : others.map((tag) => <span key={tag} className="tag-chip" {...colorOf(tag)}>{tag}</span>)}
      {tagging && <SuggestedTags suggestions={tagging.suggestions.filter(({ tag }) => !quick.some((key) => keys[key] === tag))} disabled={off} onAdd={(tag) => void change(() => tagging.onAdd(tag))} />}
      {failed && <p className="preview-tags-error" role="alert">The tags were not changed. The message above the list says why.</p>}
    </div>
  );
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && target.closest("button, input, textarea, select, a[href], video") !== null;
/** The player seeks and the 3D view moves with the arrow keys once they have the focus. */
const usesArrows = (target: EventTarget | null) => target instanceof HTMLElement && target.closest("input, textarea, select, video, canvas[tabindex], [role='listbox'], [role='menu']") !== null;

/**
 * Larger preview of one file, opened with Space like Quick Look. Space or Escape closes it. Focus returns to what had
 * it before, or to the file's row when that node was replaced while the window was open. After a step to another file
 * the app brings that one into view instead.
 */
export function PreviewDialog({ asset, libraryId, disabled, load, loadModel, loadPdf, loadDocument, loadModelFacts, loadPrint, loadZip, loadZipItem, onUnpackPart, loadVideo, loadSubtitles, loadInsideSubtitles, place, tagKeys = {}, onTagKey, tagging, onStep, onClose, onUseOnCard, onShown }: PreviewDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const tagsRef = useRef<HTMLDivElement>(null);
  const assetId = useRef(asset.id);
  assetId.current = asset.id;
  const openedId = useRef(asset.id);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      const previous = previousFocus.current;
      if (previous?.isConnected && assetId.current === openedId.current) { previous.focus(); return; }
      const row = [...document.querySelectorAll<HTMLElement>("[data-asset-id]")].find((item) => item.dataset.assetId === assetId.current);
      row?.focus();
    };
  }, []);

  // The previous file's controls took the focus with them, or the button just pressed has reached the end.
  useEffect(() => {
    const focused = document.activeElement;
    if (!dialogRef.current?.contains(focused) || focused?.matches(":disabled")) dialogRef.current?.focus();
  }, [asset.id]);

  // Escape is caught on its way down: once a video has played, WebKit's player controls keep the key press to themselves.
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The tag field first closes its list, then gives up the typed text.
      if (event.target instanceof Element && event.target.matches(".tag-add-input")) return;
      // The question whether a link may open answers it with no.
      if (event.target instanceof Element && event.target.closest(".note-link-question")) return;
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
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "t") {
      event.preventDefault();
      event.stopPropagation();
      tagsRef.current?.querySelector<HTMLElement>(".tag-add-input")?.focus();
      return;
    }
    const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
    if (by !== null && onStep && !usesArrows(event.target) && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      onStep(by);
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const controls = [...dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), canvas[tabindex], [role=\"link\"][tabindex]")];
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
          {onStep && place && place.total > (place.gone ? 0 : 1) && <div className="preview-steps">
            <span role="status">{place.gone ? `No longer in the list · ${place.total.toLocaleString()} left` : `${place.index + 1} of ${place.total.toLocaleString()}`}</span>
            <button className="icon-button" type="button" aria-label="Previous file" title="Previous file (←)" disabled={place.index === 0} onClick={() => onStep(-1)}><ChevronLeft size={17} /></button>
            <button className="icon-button" type="button" aria-label="Next file" title="Next file (→)" disabled={place.index >= place.total - (place.gone ? 0 : 1)} onClick={() => onStep(1)}><ChevronRight size={17} /></button>
          </div>}
          <button className="icon-button" type="button" aria-label="Close preview" title="Close (Space or Esc)" onClick={onClose}><X size={17} /></button>
        </div>
        <PreviewTags asset={asset} keys={tagKeys} disabled={disabled} onKey={onTagKey} tagging={tagging} boxRef={tagsRef} onLeave={() => dialogRef.current?.focus()} onNext={onStep && place && place.index < place.total - (place.gone ? 0 : 1) ? () => onStep(1) : undefined} />
        {asset.notes?.trim() && <div className="preview-notes" key={`notes ${asset.id}`} role="group" aria-label="Notes" tabIndex={0}><NotesText notes={asset.notes.trim()} /></div>}
        <div className="preview-dialog-body">
          <PreviewBody key={asset.id} asset={asset} libraryId={libraryId} disabled={disabled} load={load} loadModel={loadModel} loadPdf={loadPdf} loadDocument={loadDocument} loadModelFacts={loadModelFacts} loadPrint={loadPrint} loadZip={loadZip} loadZipItem={loadZipItem} onUnpackPart={onUnpackPart} loadVideo={loadVideo} loadSubtitles={loadSubtitles} loadInsideSubtitles={loadInsideSubtitles} onUseOnCard={onUseOnCard} onShown={onShown} large />
        </div>
      </section>
    </div>
  );
}

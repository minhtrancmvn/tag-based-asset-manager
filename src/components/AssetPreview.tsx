import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2 } from "lucide-react";
import type { Asset, PreviewResult } from "../types";
import type { ModelMesh } from "../modelMesh";
import type { DocumentPreview } from "../documentPreview";
import { modelHasFacts, type ModelFacts } from "../modelFacts";
import type { PrintFacts } from "../printFacts";
import type { ZipContents, ZipItem } from "../zipContents";
import type { VideoSource } from "../videoSource";
import type { InsideSubtitles, Subtitles } from "../subtitles";
import { PREVIEW_EXTENSIONS, previewKind } from "../previewKinds";
import { toAppError } from "../native";
import { filmOf } from "../watchPlace";
import { formatSize, missingWords } from "../catalog";
import { SearchWordsContext } from "../searchWords";
import type { ThumbnailApi } from "../thumbnailApi";
import { ModelViewer } from "./ModelViewer";
import { PdfViewer } from "./PdfViewer";
import { DocumentViewer } from "./DocumentViewer";
import { ModelFactsView } from "./ModelFactsView";
import type { ViewLink } from "../viewLink";
import { PrintViewer } from "./PrintViewer";
import { ZipViewer } from "./ZipViewer";
import { VideoPlayer } from "./VideoPlayer";

export type ShownPreview = "image" | "text" | "model" | "pdf" | "document" | "design" | "print" | "archive" | "video";

interface PreviewBodyProps {
  asset: Asset;
  libraryId: string;
  disabled: boolean;
  load: (asset: Asset) => Promise<PreviewResult | null>;
  /** Reads a 3MF, STL or OBJ mesh. Without it, model files fall back to `load` like any other file. */
  loadModel?: (asset: Asset) => Promise<ModelMesh | null>;
  /** Reads a PDF's bytes. Without it, PDFs fall back to `load` like any other file. */
  loadPdf?: (asset: Asset) => Promise<ArrayBuffer | null>;
  /** Reads the text of a Word, Excel or PowerPoint file. Without it, those files fall back to `load`. */
  loadDocument?: (asset: Asset) => Promise<DocumentPreview | null>;
  /** Reads what a 3MF, FreeCAD or Blender file says about itself. */
  loadModelFacts?: (asset: Asset) => Promise<ModelFacts | null>;
  /** Adds a text to the file's notes. */
  onKeepNote?: (text: string) => void;
  /** Reads what a slicer noted in a print file. Without it, those files fall back to `load`. */
  loadPrint?: (asset: Asset) => Promise<PrintFacts | null>;
  /** Lists what is in a ZIP file. Without it, those files fall back to `load`. */
  loadZip?: (asset: Asset) => Promise<ZipContents | null>;
  /** Reads a picture, text file or 3D model in a ZIP by its path in the list. Without it, the list is only a list. */
  loadZipItem?: (asset: Asset, inside: string) => Promise<ZipItem | null>;
  /** What unpacks one item of this ZIP, or undefined when that can't be done. */
  onUnpackPart?: (asset: Asset) => ((path: string) => void) | undefined;
  /** Prepares a video for playback. Without it, videos fall back to `load` like any other file. */
  loadVideo?: (asset: Asset, readAll?: boolean) => Promise<VideoSource | null>;
  /** Reads the subtitle files beside a video. */
  loadSubtitles?: (asset: Asset) => Promise<Subtitles | null>;
  /** Reads one subtitle track inside the video; a `null` track stops a running read. */
  loadInsideSubtitles?: (asset: Asset, track: number | null, readAll?: boolean) => Promise<InsideSubtitles | null>;
  /** Called when an image has loaded, text has rendered, a model, PDF page or document was drawn; never on error or for unsupported previews. */
  onShown?: (kind: ShownPreview) => void;
  /** The larger layout of the preview window. */
  large?: boolean;
  /** Turns a 3D model together with others. */
  viewLink?: ViewLink;
  /** Draws the card of a model from another side. */
  onUseOnCard?: ThumbnailApi["useView"];
}

interface AssetPreviewProps extends PreviewBodyProps {
  /** Opens the preview window; the button is offered only when given. */
  onOpen?: () => void;
}

/** Details panel preview section. */
export function AssetPreview({ onOpen, ...body }: AssetPreviewProps) {
  return (
    <section className="asset-preview" aria-label="Asset preview">
      <div className="detail-heading preview-heading"><span>Preview</span>{onOpen && <button type="button" className="preview-open" onClick={onOpen} title="Open a larger preview (Space)" aria-label="Open larger preview"><Maximize2 size={13} /></button>}</div>
      <PreviewBody {...body} />
    </section>
  );
}

/** The preview itself, shared by the details panel and the preview window. */
export function PreviewBody(props: PreviewBodyProps) {
  const { asset, libraryId, disabled, onShown, large } = props;
  const searchWords = useContext(SearchWordsContext);
  const kind = previewKind(asset);
  if (props.loadModel && kind === "model") {
    const facts = props.loadModelFacts && modelHasFacts(asset.extension)
      ? (picture: boolean) => <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadModelFacts!} quiet
          render={(found) => <ModelFactsView key={asset.id} facts={found} asset={asset} picture={picture && found.picture !== null} large={large} disabled={disabled} onKeep={props.onKeepNote} />} />
      : undefined;
    return <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadModel} loading="Loading model…"
      render={(mesh) => <><ModelViewer mesh={mesh} label={asset.name} large={large} link={props.viewLink} onUseOnCard={props.onUseOnCard && ((view) => props.onUseOnCard!(asset, mesh, view))} onShown={() => onShown?.("model")} />{facts?.(false)}</>}
      failed={facts && ((message) => <div className="model-failed"><p role="alert">{message}</p>{facts(true)}</div>)} />;
  }
  if (props.loadModelFacts && kind === "design") {
    return <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadModelFacts} loading="Reading file…"
      render={(found) => <ModelFactsView key={asset.id} facts={found} asset={asset} picture large={large} disabled={disabled} onKeep={props.onKeepNote} onShown={() => onShown?.("design")} />} />;
  }
  if (props.loadPdf && kind === "pdf") {
    return <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadPdf} loading="Loading PDF…"
      render={(data) => <PdfViewer data={data} label={asset.name} large={large} onShown={() => onShown?.("pdf")} />} />;
  }
  if (props.loadDocument && kind === "document") {
    return <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadDocument} loading="Loading document…"
      render={(preview) => <DocumentViewer preview={preview} large={large} onShown={() => onShown?.("document")} />} />;
  }
  if (props.loadPrint && kind === "print") {
    const readable = (PREVIEW_EXTENSIONS.text as readonly string[]).includes((asset.extension ?? "").toLowerCase());
    return <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadPrint} loading="Reading print file…"
      render={(facts) => <PrintViewer key={asset.id} facts={facts} label={asset.name} large={large} text={readable ? () => <FilePreviewBody {...props} onShown={undefined} /> : undefined} onShown={() => onShown?.("print")} />} />;
  }
  if (props.loadZip && kind === "archive") {
    return <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadZip} loading="Reading ZIP file…"
      render={(contents) => <ZipViewer contents={contents} words={missingWords(asset, searchWords)} renderItem={props.loadZipItem && ((inside) => <ZipItemBody key={inside} {...{ asset, libraryId, disabled, inside, large }} load={props.loadZipItem!} />)} onUnpack={disabled ? undefined : props.onUnpackPart?.(asset)} large={large} onShown={() => onShown?.("archive")} />} />;
  }
  if (props.loadVideo && kind === "video") {
    return <VideoPreviewBody key={`${libraryId}\u0000${asset.id}`} asset={asset} libraryId={libraryId} disabled={disabled} load={props.loadVideo}
      render={({ url, sounds, onlyStart }) => <VideoPlayer url={url} onlyStart={onlyStart} film={filmOf(libraryId, asset) ?? undefined} sounds={sounds} label={asset.name} large={large} loadSubtitles={props.loadSubtitles && (() => props.loadSubtitles!(asset))} loadInsideSubtitles={props.loadInsideSubtitles && ((track, readAll) => props.loadInsideSubtitles!(asset, track, readAll))} onShown={() => onShown?.("video")} />} />;
  }
  return <FilePreviewBody {...props} />;
}

/** One file of a ZIP, shown beside the list. */
function ZipItemBody({ asset, libraryId, disabled, inside, large, load }: { asset: Asset; libraryId: string; disabled: boolean; inside: string; large?: boolean; load: (asset: Asset, inside: string) => Promise<ZipItem | null> }) {
  const loadItem = useCallback((zip: Asset) => load(zip, inside), [load, inside]);
  const name = inside.split("/").pop()!;
  const [broken, setBroken] = useState(false);
  return <LoadedPreviewBody asset={asset} libraryId={libraryId} disabled={disabled} load={loadItem} loading={`Loading ${name}…`}
    render={(item) => {
      if (item.kind === "model") return <ModelViewer mesh={item.mesh} label={name} large={large} />;
      const { kind, content, truncated, message } = item.preview;
      if (broken) return <p role="alert">Image could not be decoded.</p>;
      if (kind === "image" && content) return <><img src={content} alt={`Preview of ${name}`} onError={() => setBroken(true)} />{message && <p>{message}</p>}</>;
      if (kind === "text" && content !== null) return <><pre>{content || "Empty file."}</pre>{truncated && <p>Showing first 64 KiB.</p>}</>;
      return <p>{message}</p>;
    }} />;
}

/**
 * Preview of a file that is read once into a value (a model's mesh, a PDF's bytes, a document's text). A value shown
 * before an operation started stays on screen while it runs (re-reading it would rebuild the view); a new file waits
 * until the operation ends.
 */
function LoadedPreviewBody<T>({ asset, libraryId, disabled, load, loading, render, failed, quiet = false }: {
  asset: Asset;
  libraryId: string;
  disabled: boolean;
  load: (asset: Asset) => Promise<T | null>;
  loading?: string;
  render: (value: T) => ReactNode;
  /** Shown in place of the message alone when the file can't be read. */
  failed?: (message: string) => ReactNode;
  /** Shows nothing until there is a value: this is an addition to something else. */
  quiet?: boolean;
}) {
  const key = `${libraryId}\u0000${asset.id}\u0000${asset.modifiedAt ?? ""}\u0000${asset.sizeBytes ?? ""}`;
  const [result, setResult] = useState<{ key: string; value: T | null; error: string | null } | null>(null);
  const current = result?.key === key ? result : null;
  const settled = current !== null;

  useEffect(() => {
    if (disabled || settled) return;
    let cancelled = false;
    void load(asset).then((value) => {
      if (!cancelled && value !== null) setResult({ key, value, error: null });
    }).catch((error: unknown) => {
      if (!cancelled) setResult({ key, value: null, error: toAppError(error).message });
    });
    return () => { cancelled = true; };
    // `asset` is captured for this key only: a new id, size or modification time is a new key.
  }, [key, disabled, settled, load]);

  if (current?.value != null) return <>{render(current.value)}</>;
  if (quiet) return null;
  if (current?.error && failed) return <>{failed(current.error)}</>;
  if (current?.error) return <p role="alert">{current.error}</p>;
  if (disabled) return <p>Preview unavailable while another operation is running.</p>;
  return <p role="status">{loading}</p>;
}

/** A video, after asking when playing it means reading a very large file first. */
function VideoPreviewBody({ asset, libraryId, disabled, load, render }: {
  asset: Asset;
  libraryId: string;
  disabled: boolean;
  load: (asset: Asset, readAll?: boolean) => Promise<VideoSource | null>;
  render: (source: Extract<VideoSource, { kind: "playable" }>) => ReactNode;
}) {
  const [readAll, setReadAll] = useState(false);
  const loadAll = useCallback((file: Asset) => load(file, true), [load]);
  return <LoadedPreviewBody key={String(readAll)} asset={asset} libraryId={libraryId} disabled={disabled} load={readAll ? loadAll : load}
    loading={readAll ? "Reading the whole video once…" : "Preparing video…"}
    render={(source) => source.kind === "playable" ? render(source)
      : source.kind === "unsupported" ? <p>{source.message}</p>
        : <div className="video-ask">
          <p>{`To play this MKV, the app has to read the whole file once (${formatSize(source.bytes)}). If the file is in a cloud folder, that downloads it.`}</p>
          <button type="button" className="secondary-button" onClick={() => setReadAll(true)}>Read and play</button>
        </div>} />;
}

/** A picture or the beginning of a text file. Like `LoadedPreviewBody`, it stays on screen while something else runs. */
function FilePreviewBody({ asset, libraryId, disabled, load, onShown }: PreviewBodyProps) {
  const key = [libraryId, asset.id, asset.modifiedAt ?? "", asset.sizeBytes ?? ""].join("\u0000");
  const [result, setResult] = useState<{ key: string; preview: PreviewResult | null; error: string | null } | null>(null);
  const current = result?.key === key ? result : null;
  const settled = current !== null;
  const readable = asset.status !== "missing" && asset.kind !== "folder";
  // Kept in a ref so a new callback never restarts the preview load.
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  const textShown = current?.preview?.kind === "text" && current.preview.content !== null;

  useEffect(() => {
    if (textShown) onShownRef.current?.("text");
  }, [textShown, key]);

  useEffect(() => {
    if (disabled || settled || !readable) return;
    let cancelled = false;
    void load(asset).then((preview) => {
      if (!cancelled && preview !== null) setResult({ key, preview, error: null });
    }).catch(() => {
      if (!cancelled) setResult({ key, preview: null, error: "Could not load preview. The file may be unavailable or changed since scanning." });
    });
    return () => { cancelled = true; };
    // `asset` is captured for this key only: a new id, size or modification time is a new key.
  }, [key, disabled, settled, readable, load]);

  if (asset.status === "missing") return <p>Missing file cannot be previewed.</p>;
  if (asset.kind === "folder") return <p>Double-click this folder to browse its contents.</p>;
  if (!current) return disabled ? <p>Preview unavailable while another operation is running.</p> : <p role="status">Loading preview…</p>;
  const { preview, error } = current;
  if (error) return <p role="alert">{error}</p>;
  if (preview?.kind === "image" && preview.content) return <><img src={preview.content} alt={`Preview of ${asset.name}`} onLoad={() => onShownRef.current?.("image")} onError={() => setResult({ key, preview: null, error: "Image could not be decoded." })} />{preview.truncated && preview.message && <p>{preview.message}</p>}</>;
  if (preview?.kind === "text" && preview.content !== null) return <><pre>{preview.content || "Empty file."}</pre>{preview.truncated && <p>Showing first 64 KiB.</p>}</>;
  return <p>{preview?.message ?? "No preview available for this file."}</p>;
}

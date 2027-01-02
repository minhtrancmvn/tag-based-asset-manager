import type { LibraryClient } from "./native";
import type { Asset, PreviewResult } from "./types";
import { zipCovers, zipItemKind } from "./zipContents";
import { modelHasFacts } from "./modelFacts";
import type { CardView } from "./cardViews";
import { decodeModelMesh, type ModelMesh } from "./modelMesh";
import { THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH, type ThumbnailKind } from "./thumbnails";

/** What the loaders need from the native client. */
export type ThumbnailClient = Pick<LibraryClient, "previewAsset" | "previewPdf" | "previewModelThumbnail" | "prepareVideoThumbnail" | "zipNames" | "previewZipItem" | "previewZipModel" | "previewPrint" | "previewModelFacts">;

/** JPEG quality for photographs and frames; PDF pages and models keep a flat look, so PNG keeps them crisp and small. */
const JPEG_QUALITY = 0.82;
/** A video that hasn't produced a frame by then gets the icon. */
const VIDEO_TIMEOUT_MS = 10_000;
/** How long to wait for the web view to report the frame it sought. WebKit never does for a WebM. */
const FRAME_WAIT_MS = 500;
/** How often a black frame is drawn, and how long to wait in between, before it counts as the video's own. */
const BLACK_FRAME_TRIES = 3;
const BLACK_FRAME_WAIT_MS = 200;
/** Where a video whose first picture is dark is looked at next. `mkv_index.rs` has frames for the same places. */
const LATER_PARTS = [0.1, 0.25, 0.5];
/** A pixel this dark (of 255) doesn't count as lit, and a picture with a smaller lit part than this is dark. */
const DARK_LEVEL = 32;
const LIT_ENOUGH = 0.05;
/** Files of a ZIP that are tried for its card. */
const ZIP_TRIES = 3;
/** The same neutral grey the 3D viewer uses. */
const MODEL_COLOR = "#9aa1a8";

/**
 * Draws one asset's thumbnail as a data URL (the content security policy allows `data:` images, not `blob:`), or
 * returns null when it can't be drawn. Every read goes through the same checked native preview commands the details
 * panel uses; the result is a small picture, never the file. `onUnfinished` is called when another try could give a
 * better picture, so this one shouldn't be kept. `view` is from where a model is looked at.
 */
export async function loadThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset, kind: ThumbnailKind, onUnfinished: () => void = () => {}, view: CardView | null = null): Promise<string | null> {
  switch (kind) {
    case "image": return imagePicture(await client.previewAsset(libraryId, asset.id));
    case "pdf": return pdfThumbnail(client, libraryId, asset);
    case "video": return videoThumbnail(client, libraryId, asset, onUnfinished);
    case "model": return modelThumbnail(client, libraryId, asset, view);
    case "design": return storedPicture((await client.previewModelFacts(libraryId, asset.id)).picture);
    case "print": return printPicture(client, libraryId, asset);
    case "zip": return zipThumbnail(client, libraryId, asset);
  }
}

function newCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = THUMBNAIL_HEIGHT;
  return canvas;
}

/** Scales `width` by `height` to cover the thumbnail frame, centred, and returns the source and target rectangles. */
export function coverRect(width: number, height: number): { sx: number; sy: number; sw: number; sh: number } {
  const target = THUMBNAIL_WIDTH / THUMBNAIL_HEIGHT;
  const source = width / height;
  if (source > target) {
    const sw = height * target;
    return { sx: (width - sw) / 2, sy: 0, sw, sh: height };
  }
  const sh = width / target;
  return { sx: 0, sy: (height - sh) / 2, sw: width, sh };
}

/** Scales to fit inside the frame, centred. */
export function containRect(width: number, height: number): { dx: number; dy: number; dw: number; dh: number } {
  const scale = Math.min(THUMBNAIL_WIDTH / width, THUMBNAIL_HEIGHT / height);
  const dw = Math.max(1, Math.round(width * scale));
  const dh = Math.max(1, Math.round(height * scale));
  return { dx: Math.round((THUMBNAIL_WIDTH - dw) / 2), dy: Math.round((THUMBNAIL_HEIGHT - dh) / 2), dw, dh };
}

function drawCover(source: CanvasImageSource, width: number, height: number): string | null {
  return coverCanvas(source, width, height)?.toDataURL("image/jpeg", JPEG_QUALITY) ?? null;
}

function coverCanvas(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement | null {
  if (width <= 0 || height <= 0) return null;
  const canvas = newCanvas();
  const context = canvas.getContext("2d");
  if (!context) return null;
  const { sx, sy, sw, sh } = coverRect(width, height);
  context.drawImage(source, sx, sy, sw, sh, 0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
  return canvas;
}

function decodeImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The image could not be decoded."));
    image.src = url;
  });
}

async function imagePicture(result: PreviewResult): Promise<string | null> {
  if (result.kind !== "image" || !result.content) return null;
  const image = await decodeImage(result.content);
  // An SVG with no size of its own reports 0 by 0; give it the frame's size so it still draws.
  const width = image.naturalWidth || THUMBNAIL_WIDTH;
  const height = image.naturalHeight || THUMBNAIL_HEIGHT;
  // JPEG has no transparency, so a picture with see-through pixels (a logo, a QR code on a clear ground) would turn
  // black there. Those, and SVGs, are fitted whole as PNG; the card's own background shows through.
  if (result.mimeType === "image/svg+xml" || hasTransparency(image, width, height)) return drawContained(image, width, height);
  return drawCover(image, width, height);
}

/** Whether any pixel of the picture, drawn at thumbnail size, is not fully opaque. */
export function hasTransparency(source: CanvasImageSource, width: number, height: number): boolean {
  const canvas = newCanvas();
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  const { dx, dy, dw, dh } = containRect(width, height);
  context.drawImage(source, dx, dy, dw, dh);
  const { data } = context.getImageData(dx, dy, dw, dh);
  for (let index = 3; index < data.length; index += 4) if (data[index] < 255) return true;
  return false;
}

/** Fits the picture inside the frame. Transparent pixels stay transparent, so the card's own background shows. */
function drawContained(source: CanvasImageSource, width: number, height: number): string | null {
  const canvas = newCanvas();
  const context = canvas.getContext("2d");
  if (!context) return null;
  const { dx, dy, dw, dh } = containRect(width, height);
  context.drawImage(source, dx, dy, dw, dh);
  return canvas.toDataURL("image/png");
}

async function pdfThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset): Promise<string | null> {
  const bytes = await client.previewPdf(libraryId, asset.id);
  // pdf.js loads on the first PDF thumbnail, like the viewer.
  const { openPdf, PdfPasswordError } = await import("./pdfPages");
  let pages;
  try {
    pages = await openPdf(bytes);
  } catch (error) {
    if (error instanceof PdfPasswordError) return null;
    throw error;
  }
  try {
    const page = newCanvas();
    // One pixel per CSS pixel: the page is drawn once at thumbnail size, never at screen size.
    await pages.render(1, page, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
    const out = newCanvas();
    const context = out.getContext("2d");
    if (!context) return null;
    // A page is white paper whatever the theme, so it is painted on white and fitted inside the frame.
    const { dx, dy, dw, dh } = containRect(page.width, page.height);
    context.fillStyle = "#ffffff";
    context.fillRect(dx, dy, dw, dh);
    context.drawImage(page, dx, dy, dw, dh);
    return out.toDataURL("image/png");
  } finally {
    pages.destroy();
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, ms); });

/** Resolves once the web view has a frame to draw, or after `FRAME_WAIT_MS` when it doesn't say. */
function frameShown(video: HTMLVideoElement): Promise<void> {
  const reported = new Promise<void>((resolve) => { video.requestVideoFrameCallback?.(() => resolve()); });
  return Promise.race([reported, pause(FRAME_WAIT_MS)]);
}

interface VideoFrame {
  canvas: HTMLCanvasElement;
  /** Nothing but black, which WebKit also draws before the frame is there. */
  black: boolean;
  /** The part of the picture, 0 to 1, that is brighter than a very dark grey. */
  lit: number;
}

function videoFrame(video: HTMLVideoElement): VideoFrame | null {
  const canvas = coverCanvas(video, video.videoWidth, video.videoHeight);
  const data = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!canvas || !data) return null;
  let black = true;
  let lit = 0;
  for (let index = 0; index < data.length; index += 4) {
    const [red, green, blue] = [data[index]!, data[index + 1]!, data[index + 2]!];
    if (red || green || blue) black = false;
    if (0.2126 * red + 0.7152 * green + 0.0722 * blue > DARK_LEVEL) lit += 1;
  }
  return { canvas, black, lit: lit / (data.length / 4) };
}

/**
 * Draws the frame the video was sent to. WebKit ends a seek in an MP4 or MOV before its first frame can be drawn, and
 * draws black until then, so this waits for the frame and draws a black one again.
 */
async function drawVideoFrame(video: HTMLVideoElement): Promise<VideoFrame | null> {
  await frameShown(video);
  let frame = videoFrame(video);
  for (let tries = 1; frame?.black && tries < BLACK_FRAME_TRIES; tries += 1) {
    await pause(BLACK_FRAME_WAIT_MS);
    frame = videoFrame(video);
  }
  return frame;
}

function seek(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    video.onseeked = () => {
      video.onseeked = null;
      resolve();
    };
    video.currentTime = time;
  });
}

async function videoThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset, onUnfinished: () => void): Promise<string | null> {
  const source = await client.prepareVideoThumbnail(libraryId, asset.id);
  if (source.kind !== "playable") return null;
  return new Promise<string | null>((resolve) => {
    const video = document.createElement("video");
    let settled = false;
    let best: VideoFrame | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(best?.canvas.toDataURL("image/jpeg", JPEG_QUALITY) ?? null);
    };
    // Films often start black. While the picture is dark, look further in, and keep the brightest one.
    const look = async () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      // Very short clips use their middle first.
      const first = duration > 0 ? Math.min(1, duration / 2) : 0;
      const later = LATER_PARTS.map((part) => duration * part).filter((time) => time > 0 && time !== first);
      for (const time of [first, ...later]) {
        await seek(video, time);
        if (settled) return;
        const frame = await drawVideoFrame(video);
        if (settled) return;
        if (frame && (!best || frame.lit > best.lit)) best = frame;
        if (!frame || frame.lit >= LIT_ENOUGH) return;
      }
    };
    const timer = window.setTimeout(() => {
      if (!settled) onUnfinished();
      finish();
    }, VIDEO_TIMEOUT_MS);
    // The response allows any origin, so the frame can be read back from a canvas.
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "auto";
    video.playsInline = true;
    video.onerror = finish;
    video.onloadedmetadata = () => {
      video.onloadedmetadata = null;
      look().then(finish, finish);
    };
    video.src = source.url;
  });
}

/** The first of a few files in the ZIP that can be drawn. Its list of files is read, never the whole ZIP. */
async function zipThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset): Promise<string | null> {
  const [names] = await client.zipNames(libraryId, [asset.id]);
  for (const inside of zipCovers(names?.paths ?? []).slice(0, ZIP_TRIES)) {
    try {
      const picture = zipItemKind(inside) === "model"
        ? await modelPicture(decodeModelMesh(await client.previewZipModel(libraryId, asset.id, inside, true)))
        : await imagePicture(await client.previewZipItem(libraryId, asset.id, inside, true));
      if (picture) return picture;
    } catch {
      // Damaged or too large; the next one may do.
    }
  }
  return null;
}

/** The slicer's picture of the print, whole: its ground is usually clear, and it is often square. */
async function printPicture(client: ThumbnailClient, libraryId: string, asset: Asset): Promise<string | null> {
  return storedPicture((await client.previewPrint(libraryId, asset.id)).picture);
}

/** A picture that came inside another file. */
async function storedPicture(picture: string | null): Promise<string | null> {
  return picture ? imagePicture({ kind: "image", content: picture, mimeType: null, truncated: false, message: null }) : null;
}

/** A 3MF that only holds a sliced print has no shapes, and one can be too large to draw; its own picture shows those. */
async function modelThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset, view: CardView | null): Promise<string | null> {
  try {
    return await modelPicture(decodeModelMesh(await client.previewModelThumbnail(libraryId, asset.id)), view);
  } catch (error) {
    const picture = modelHasFacts(asset.extension) ? (await client.previewModelFacts(libraryId, asset.id)).picture : null;
    if (!picture) throw error;
    return storedPicture(picture);
  }
}

/** The picture of a model for its card. */
export async function modelPicture(mesh: ModelMesh, view: CardView | null = null): Promise<string> {
  // three.js loads on the first model thumbnail, like the viewer.
  const { renderModelThumbnail } = await import("./modelScene");
  return renderModelThumbnail(mesh, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, MODEL_COLOR, view);
}

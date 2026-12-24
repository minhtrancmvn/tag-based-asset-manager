import type { LibraryClient } from "./native";
import type { Asset } from "./types";
import { decodeModelMesh } from "./modelMesh";
import { THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH, type ThumbnailKind } from "./thumbnails";

/** What the loaders need from the native client. */
export type ThumbnailClient = Pick<LibraryClient, "previewAsset" | "previewPdf" | "previewModelThumbnail" | "prepareVideoThumbnail">;

/** JPEG quality for photographs and frames; PDF pages and models keep a flat look, so PNG keeps them crisp and small. */
const JPEG_QUALITY = 0.82;
/** A video that hasn't produced a frame by then gets the icon. */
const VIDEO_TIMEOUT_MS = 10_000;
/** How long to wait for the web view to report the frame it sought. WebKit never does for a WebM. */
const FRAME_WAIT_MS = 500;
/** How often a black frame is drawn, and how long to wait in between, before it counts as the video's own. */
const BLACK_FRAME_TRIES = 3;
const BLACK_FRAME_WAIT_MS = 200;
/** The same neutral grey the 3D viewer uses. */
const MODEL_COLOR = "#9aa1a8";

/**
 * Draws one asset's thumbnail as a data URL (the content security policy allows `data:` images, not `blob:`), or
 * returns null when it can't be drawn. Every read goes through the same checked native preview commands the details
 * panel uses; the result is a small picture, never the file.
 */
export async function loadThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset, kind: ThumbnailKind): Promise<string | null> {
  switch (kind) {
    case "image": return imageThumbnail(client, libraryId, asset);
    case "pdf": return pdfThumbnail(client, libraryId, asset);
    case "video": return videoThumbnail(client, libraryId, asset);
    case "model": return modelThumbnail(client, libraryId, asset);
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

async function imageThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset): Promise<string | null> {
  const result = await client.previewAsset(libraryId, asset.id);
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

function isBlack(canvas: HTMLCanvasElement): boolean {
  const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) return false;
  for (let index = 0; index < data.length; index += 4) if (data[index] || data[index + 1] || data[index + 2]) return false;
  return true;
}

/**
 * Draws the frame the video was sent to. WebKit ends a seek in an MP4 or MOV before its first frame can be drawn, and
 * draws black until then, so this waits for the frame and draws a black one again.
 */
async function drawVideoFrame(video: HTMLVideoElement): Promise<string | null> {
  await frameShown(video);
  let canvas = coverCanvas(video, video.videoWidth, video.videoHeight);
  for (let tries = 1; canvas && isBlack(canvas) && tries < BLACK_FRAME_TRIES; tries += 1) {
    await pause(BLACK_FRAME_WAIT_MS);
    canvas = coverCanvas(video, video.videoWidth, video.videoHeight);
  }
  return canvas?.toDataURL("image/jpeg", JPEG_QUALITY) ?? null;
}

async function videoThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset): Promise<string | null> {
  const source = await client.prepareVideoThumbnail(libraryId, asset.id);
  if (source.kind !== "playable") return null;
  return new Promise<string | null>((resolve) => {
    const video = document.createElement("video");
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), VIDEO_TIMEOUT_MS);
    // The response allows any origin, so the frame can be read back from a canvas.
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "auto";
    video.playsInline = true;
    video.onerror = () => finish(null);
    video.onloadedmetadata = () => {
      // A frame a little in, past a black first frame. Very short clips use their middle.
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      video.currentTime = duration > 0 ? Math.min(1, duration / 2) : 0;
    };
    video.onseeked = () => {
      video.onseeked = null;
      drawVideoFrame(video).then(finish, () => finish(null));
    };
    video.src = source.url;
  });
}

async function modelThumbnail(client: ThumbnailClient, libraryId: string, asset: Asset): Promise<string | null> {
  const bytes = await client.previewModelThumbnail(libraryId, asset.id);
  const mesh = decodeModelMesh(bytes);
  // three.js loads on the first model thumbnail, like the viewer.
  const { renderModelThumbnail } = await import("./modelScene");
  return renderModelThumbnail(mesh, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, MODEL_COLOR);
}

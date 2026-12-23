/**
 * PDF pages drawn with pdf.js, in a lazily loaded chunk (the viewer imports this module on first use, so the start-up
 * bundle stays small). The legacy build runs on older WebKit and WebView2 releases. The worker is a bundled file of this
 * app, so the content security policy (`default-src 'self'`) needs no change.
 *
 * Nothing in a PDF runs: no scripting, fonts are not fetched and WebAssembly is not used. A page is painted onto a
 * canvas; the preview window also puts transparent text over it to select and search, and the page's links as plain
 * data for the viewer to draw (never pdf.js's own annotation layer, so no form, attachment or action comes along). Text
 * is read without marked content, so no element ID from a file reaches the page. The character maps that Chinese, Japanese and Korean
 * PDFs name without embedding come from this app's own bundle (`pdfCharacterMaps.ts`), also without a request.
 */
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { BundledCharacterMaps } from "./pdfCharacterMaps";
import type { PdfTextItem } from "./pdfSearch";
import { safeWebLink } from "./webLink";

GlobalWorkerOptions.workerSrc = workerUrl;

/** Pages the viewer offers; a longer PDF shows its first pages. */
export const MAX_PDF_PAGES = 50;
/** Longest canvas side in device pixels, so a huge page can't allocate a huge bitmap. */
const MAX_CANVAS_SIDE = 4096;
/** Links drawn on one page; a page with more keeps the first ones. */
const MAX_LINKS = 500;

export class PdfPasswordError extends Error {
  /** Whether a password was given and it was wrong. */
  readonly incorrect: boolean;
  constructor(incorrect = false) {
    super("This PDF is password-protected.");
    this.incorrect = incorrect;
  }
}

/** A link on a page: its place as fractions of the page, and a page of this file or a web address. */
export interface PdfLink {
  left: number;
  top: number;
  width: number;
  height: number;
  target: { page: number } | { url: string };
}

/** The text drawn over a page: one element per item, in the order `text` returns them. */
export interface PdfTextLayer {
  elements: HTMLElement[];
}

export interface PdfPages {
  /** Pages in the file. */
  pageCount: number;
  /**
   * Paints page `number` (1-based) so the whole page fits `cssWidth` by `cssHeight` CSS pixels (a height of 0 or less
   * means no height limit), and resolves when it is drawn.
   */
  render: (number: number, canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number) => Promise<void>;
  /** The page's text, in reading order as the file stores it. Kept after the first call. */
  text: (number: number) => Promise<PdfTextItem[]>;
  /** Fills `container` with the page's transparent text, sized like `render` with the same box. */
  textLayer: (number: number, container: HTMLElement, cssWidth: number, cssHeight: number) => Promise<PdfTextLayer>;
  /** The page's links that lead somewhere this viewer can go. */
  links: (number: number) => Promise<PdfLink[]>;
  /** Stops the page being drawn, if any. */
  cancel: () => void;
  destroy: () => void;
}

/** CSS pixels per PDF unit that fit the whole page in the box. */
function fitScale(page: PDFPageProxy, cssWidth: number, cssHeight: number): number {
  const natural = page.getViewport({ scale: 1 });
  return Math.max(0.1, cssHeight > 0 ? Math.min(cssWidth / natural.width, cssHeight / natural.height) : cssWidth / natural.width);
}

/** The 1-based page a destination leads to, or null when it names none in this file. */
async function destinationPage(document: PDFDocumentProxy, destination: unknown): Promise<number | null> {
  const explicit = typeof destination === "string" ? await document.getDestination(destination) : destination;
  if (!Array.isArray(explicit)) return null;
  const target: unknown = explicit[0];
  const index = typeof target === "number" ? target : target && typeof target === "object" ? await document.getPageIndex(target as Parameters<PDFDocumentProxy["getPageIndex"]>[0]) : -1;
  return Number.isInteger(index) && index >= 0 && index < document.numPages ? index + 1 : null;
}

/** Opens PDF bytes; `password` goes to pdf.js only. The buffer is copied: pdf.js hands its input to the worker, which would detach the caller's copy. */
export async function openPdf(data: ArrayBuffer, password?: string): Promise<PdfPages> {
  const task = getDocument({
    data: new Uint8Array(data.slice(0)),
    password,
    useWasm: false,
    useWorkerFetch: false,
    cMapPacked: true,
    BinaryDataFactory: BundledCharacterMaps,
    useSystemFonts: false,
    disableFontFace: false,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0,
  });
  let document: PDFDocumentProxy;
  try {
    document = await task.promise;
  } catch (error) {
    void task.destroy();
    if (error instanceof Error && error.name === "PasswordException") throw new PdfPasswordError(password !== undefined);
    throw error;
  }
  let running: RenderTask | null = null;
  const texts = new Map<number, Promise<PdfTextItem[]>>();
  return {
    pageCount: document.numPages,
    async render(number, canvas, cssWidth, cssHeight) {
      running?.cancel();
      const page = await document.getPage(number);
      const natural = page.getViewport({ scale: 1 });
      const scale = fitScale(page, cssWidth, cssHeight);
      const ratio = Math.min(window.devicePixelRatio || 1, 2, MAX_CANVAS_SIDE / Math.max(natural.width * scale, natural.height * scale));
      const viewport = page.getViewport({ scale: scale * ratio });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
      canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("A canvas isn't available.");
      const render = page.render({ canvasContext: context, canvas, viewport });
      running = render;
      try {
        await render.promise;
      } finally {
        if (running === render) running = null;
        page.cleanup();
      }
    },
    text(number) {
      let text = texts.get(number);
      if (!text) {
        text = document.getPage(number).then((page) => page.getTextContent()).then((content) => content.items.flatMap((item) => "str" in item ? [{ str: item.str, hasEOL: item.hasEOL }] : []));
        texts.set(number, text);
        // A page that failed may be read again.
        text.catch(() => texts.delete(number));
      }
      return text;
    },
    async textLayer(number, container, cssWidth, cssHeight) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: fitScale(page, cssWidth, cssHeight) });
      container.replaceChildren();
      container.style.setProperty("--total-scale-factor", String(viewport.scale));
      const layer = new TextLayer({ textContentSource: await page.getTextContent(), container, viewport });
      container.style.width = `${Math.floor(viewport.width)}px`;
      container.style.height = `${Math.floor(viewport.height)}px`;
      await layer.render();
      return { elements: layer.textDivs };
    },
    async links(number) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const annotations = (await page.getAnnotations()) as { subtype?: string; rect?: number[]; url?: string; dest?: unknown }[];
      const links: PdfLink[] = [];
      for (const { subtype, rect, url, dest } of annotations) {
        if (links.length >= MAX_LINKS) break;
        if (subtype !== "Link" || rect?.length !== 4) continue;
        const web = url ? safeWebLink(url) : null;
        const inside = web || !dest ? null : await destinationPage(document, dest).catch(() => null);
        if (!web && inside === null) continue;
        const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]) as number[];
        const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]) as number[];
        links.push({
          left: Math.min(x1, x2) / viewport.width, top: Math.min(y1, y2) / viewport.height,
          width: Math.abs(x2 - x1) / viewport.width, height: Math.abs(y2 - y1) / viewport.height,
          target: web ? { url: web } : { page: inside as number },
        });
      }
      return links;
    },
    cancel() {
      running?.cancel();
      running = null;
    },
    destroy() {
      running?.cancel();
      void task.destroy();
    },
  };
}

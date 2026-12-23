/**
 * PDF pages drawn with pdf.js, in a lazily loaded chunk (the viewer imports this module on first use, so the start-up
 * bundle stays small). The legacy build runs on older WebKit and WebView2 releases. The worker is a bundled file of this
 * app, so the content security policy (`default-src 'self'`) needs no change.
 *
 * Nothing in a PDF runs: no scripting, fonts are not fetched, WebAssembly is not used, and no text layer, annotation
 * layer or link is created. A page is only painted onto a canvas. The character maps that Chinese, Japanese and Korean
 * PDFs name without embedding come from this app's own bundle (`pdfCharacterMaps.ts`), also without a request.
 */
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { BundledCharacterMaps } from "./pdfCharacterMaps";

GlobalWorkerOptions.workerSrc = workerUrl;

/** Pages the viewer offers; a longer PDF shows its first pages. */
export const MAX_PDF_PAGES = 50;
/** Longest canvas side in device pixels, so a huge page can't allocate a huge bitmap. */
const MAX_CANVAS_SIDE = 4096;

export class PdfPasswordError extends Error {
  constructor() {
    super("This PDF is password-protected, so it can't be previewed.");
  }
}

export interface PdfPages {
  /** Pages in the file. */
  pageCount: number;
  /**
   * Paints page `number` (1-based) so the whole page fits `cssWidth` by `cssHeight` CSS pixels (a height of 0 or less
   * means no height limit), and resolves when it is drawn.
   */
  render: (number: number, canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number) => Promise<void>;
  /** Stops the page being drawn, if any. */
  cancel: () => void;
  destroy: () => void;
}

/** Opens PDF bytes. The buffer is copied: pdf.js hands its input to the worker, which would detach the caller's copy. */
export async function openPdf(data: ArrayBuffer): Promise<PdfPages> {
  const task = getDocument({
    data: new Uint8Array(data.slice(0)),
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
    if (error instanceof Error && error.name === "PasswordException") throw new PdfPasswordError();
    throw error;
  }
  let running: RenderTask | null = null;
  return {
    pageCount: document.numPages,
    async render(number, canvas, cssWidth, cssHeight) {
      running?.cancel();
      const page = await document.getPage(number);
      const natural = page.getViewport({ scale: 1 });
      const fit = cssHeight > 0 ? Math.min(cssWidth / natural.width, cssHeight / natural.height) : cssWidth / natural.width;
      const scale = Math.max(0.1, fit);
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

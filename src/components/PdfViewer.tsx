import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PdfPages } from "../pdfPages";

interface PdfViewerProps {
  data: ArrayBuffer;
  /** File name, for the canvas's accessible name. */
  label: string;
  large?: boolean;
  /** Called once the first page is drawn. */
  onShown?: () => void;
}

type ViewerState = "loading" | "ready" | "failed" | "password";

/** One import for every viewer, so the details panel and the preview window load pdf.js once. */
let pagesModule: Promise<typeof import("../pdfPages")> | null = null;
function loadPages(): Promise<typeof import("../pdfPages")> {
  pagesModule ??= import("../pdfPages").catch((error: unknown) => {
    // A failed load (for example a chunk that couldn't be fetched) may be tried again by the next viewer.
    pagesModule = null;
    throw error;
  });
  return pagesModule;
}

/** One PDF page at a time with Previous and Next. pdf.js loads with the first viewer, so the start-up bundle stays small. */
export function PdfViewer({ data, label, large = false, onShown }: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<PdfPages | null>(null);
  const shownRef = useRef(false);
  const [state, setState] = useState<ViewerState>("loading");
  const [pageCount, setPageCount] = useState(0);
  const [shownPages, setShownPages] = useState(0);
  const [page, setPage] = useState(1);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [drawing, setDrawing] = useState(false);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;

  useEffect(() => {
    let disposed = false;
    shownRef.current = false;
    setState("loading");
    setPage(1);
    void loadPages().then(async ({ openPdf, MAX_PDF_PAGES, PdfPasswordError }) => {
      if (disposed) return;
      let pages: PdfPages;
      try {
        pages = await openPdf(data);
      } catch (error) {
        if (!disposed) setState(error instanceof PdfPasswordError ? "password" : "failed");
        return;
      }
      if (disposed) { pages.destroy(); return; }
      pagesRef.current = pages;
      setPageCount(pages.pageCount);
      setShownPages(Math.min(pages.pageCount, MAX_PDF_PAGES));
      setState("ready");
    }).catch(() => { if (!disposed) setState("failed"); });
    return () => {
      disposed = true;
      pagesRef.current?.destroy();
      pagesRef.current = null;
    };
  }, [data]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const fit = () => setBox({ width: Math.floor(frame.clientWidth), height: Math.floor(frame.clientHeight) });
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const pages = pagesRef.current;
    const canvas = canvasRef.current;
    if (state !== "ready" || !pages || !canvas || box.width <= 0) return;
    let stale = false;
    setDrawing(true);
    pages.render(page, canvas, box.width, box.height).then(() => {
      if (stale) return;
      setDrawing(false);
      if (!shownRef.current) {
        shownRef.current = true;
        onShownRef.current?.();
      }
    }).catch((error: unknown) => {
      // A page replaced by the next one is cancelled on purpose.
      if (!stale && !(error instanceof Error && error.name === "RenderingCancelledException")) {
        setDrawing(false);
        setState("failed");
      }
    });
    return () => {
      stale = true;
      pages.cancel();
    };
  }, [state, page, box.width, box.height]);

  const limited = pageCount > shownPages;
  return (
    <div className={`pdf-viewer${large ? " pdf-viewer-large" : ""}`}>
      <div ref={frameRef} className="pdf-viewer-frame">
        <canvas ref={canvasRef} role="img" aria-label={`Page ${page} of ${shownPages || "?"} of ${label}`} hidden={state !== "ready"} />
        {state === "loading" && <p className="pdf-viewer-status" role="status">Loading PDF…</p>}
        {state === "failed" && <p className="pdf-viewer-status" role="alert">This PDF could not be shown. It may be damaged.</p>}
        {state === "password" && <p className="pdf-viewer-status" role="alert">This PDF is password-protected, so it can't be previewed.</p>}
      </div>
      {state === "ready" && (
        <div className="pdf-viewer-meta">
          <span className="pdf-viewer-facts" aria-live="polite">
            <span>Page {page} of {shownPages}</span>
            {limited && <span>First {shownPages} of {pageCount} pages</span>}
          </span>
          <span className="pdf-viewer-buttons">
            <button type="button" className="quiet-button" disabled={page <= 1 || drawing} aria-label="Previous page" onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={14} /></button>
            <button type="button" className="quiet-button" disabled={page >= shownPages || drawing} aria-label="Next page" onClick={() => setPage((current) => Math.min(shownPages, current + 1))}><ChevronRight size={14} /></button>
          </span>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Search } from "lucide-react";
import type { PdfLink, PdfPages, PdfTextLayer } from "../pdfPages";
import { findInPdfPage, hasPdfText, MAX_PDF_MATCHES, type PdfMatch } from "../pdfSearch";
import { openWebLink } from "../webLink";

interface PdfViewerProps {
  data: ArrayBuffer;
  /** File name, for the canvas's accessible name. */
  label: string;
  /** The preview window's layout; only there can text be selected and searched and links be followed. */
  large?: boolean;
  /** Called once the first page is drawn. */
  onShown?: () => void;
}

type ViewerState = "loading" | "ready" | "failed" | "password";

/** Wait after the last typed character before searching. */
const SEARCH_DELAY_MS = 250;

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

/**
 * One PDF page at a time with Previous and Next. pdf.js loads with the first viewer, so the start-up bundle stays small.
 * A password typed here is held only while this viewer shows this file.
 */
export function PdfViewer({ data, label, large = false, onShown }: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const shownRef = useRef(false);
  const [state, setState] = useState<ViewerState>("loading");
  const [password, setPassword] = useState<{ data: ArrayBuffer; value: string } | null>(null);
  const [wrongPassword, setWrongPassword] = useState(false);
  const [pages, setPages] = useState<PdfPages | null>(null);
  const [shownPages, setShownPages] = useState(0);
  const [page, setPage] = useState(1);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [drawing, setDrawing] = useState(false);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  // A password belongs to the file it was typed for.
  const givenPassword = password?.data === data ? password.value : undefined;

  useEffect(() => { setPage(1); setWrongPassword(false); }, [data]);

  useEffect(() => {
    let disposed = false;
    let opened: PdfPages | null = null;
    shownRef.current = false;
    setState("loading");
    setPages(null);
    void loadPages().then(async ({ openPdf, MAX_PDF_PAGES, PdfPasswordError }) => {
      if (disposed) return;
      let next: PdfPages;
      try {
        next = await openPdf(data, givenPassword);
      } catch (error) {
        if (disposed) return;
        const locked = error instanceof PdfPasswordError;
        if (locked) setWrongPassword(error.incorrect);
        setState(locked ? "password" : "failed");
        return;
      }
      if (disposed) { next.destroy(); return; }
      opened = next;
      // The password field is about to go away; the window keeps the keys (Space, Tab) if it had them.
      if (passwordRef.current && passwordRef.current === document.activeElement) passwordRef.current.closest<HTMLElement>('[role="dialog"]')?.focus();
      setPages(next);
      setShownPages(Math.min(next.pageCount, MAX_PDF_PAGES));
      setState("ready");
    }).catch(() => { if (!disposed) setState("failed"); });
    return () => {
      disposed = true;
      opened?.destroy();
    };
  }, [data, givenPassword]);

  // Pressing Open takes focus off the field, so a refused password is given back selected, ready to be typed over.
  useEffect(() => {
    if (state !== "password" || !wrongPassword) return;
    const field = passwordRef.current;
    const focused = document.activeElement;
    if (!field || (focused && focused !== document.body && !field.form?.contains(focused) && focused.getAttribute("role") !== "dialog")) return;
    field.focus();
    field.select();
  }, [state, wrongPassword]);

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
  }, [state, pages, page, box.width, box.height]);

  const search = usePdfSearch(large && state === "ready" ? pages : null, shownPages, page, setPage);
  const pageCount = pages?.pageCount ?? 0;
  const limited = pageCount > shownPages;
  const checkingPassword = state === "loading" && givenPassword !== undefined;
  return (
    <div className={`pdf-viewer${large ? " pdf-viewer-large" : ""}`}>
      {large && state === "ready" && <PdfSearchBar search={search} />}
      <div ref={frameRef} className="pdf-viewer-frame">
        <div className="pdf-page">
          <canvas ref={canvasRef} role="img" aria-label={`Page ${page} of ${shownPages || "?"} of ${label}`} hidden={state !== "ready"} />
          {large && state === "ready" && pages && box.width > 0 && <PdfPageOverlay pages={pages} page={page} lastPage={shownPages} width={box.width} height={box.height} matches={search.onPage} current={search.current} onPage={setPage} />}
        </div>
        {state === "loading" && !checkingPassword && <p className="pdf-viewer-status" role="status">Loading PDF…</p>}
        {state === "failed" && <p className="pdf-viewer-status" role="alert">This PDF could not be shown. It may be damaged.</p>}
        {(state === "password" || checkingPassword) && (
          <form className="pdf-password" onSubmit={(event: FormEvent) => { event.preventDefault(); const value = passwordRef.current?.value; if (value && !checkingPassword) setPassword({ data, value }); }}>
            <label>This PDF is password-protected.<input ref={passwordRef} type="password" placeholder="Password" aria-label="PDF password" autoComplete="off" autoFocus={large} readOnly={checkingPassword} /></label>
            <button type="submit" className="quiet-button" disabled={checkingPassword}>{checkingPassword ? "Opening…" : "Open"}</button>
            {wrongPassword && !checkingPassword && <p role="alert">That password didn't open the file.</p>}
          </form>
        )}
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

interface PageMatch extends PdfMatch {
  page: number;
}

interface PdfSearch {
  query: string;
  setQuery: (query: string) => void;
  step: (by: 1 | -1) => void;
  /** Matches on the page being shown, and which of them is the chosen one. */
  onPage: PageMatch[];
  current: PageMatch | null;
  status: string;
  hasMatches: boolean;
}

/** Searches the offered pages one after another, and moves the viewer to the chosen match. */
function usePdfSearch(pages: PdfPages | null, shownPages: number, page: number, setPage: (page: number) => void): PdfSearch {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ pages: PdfPages; query: string; matches: PageMatch[]; anyText: boolean; unread: number } | null>(null);
  const [index, setIndex] = useState(0);
  const pageRef = useRef(page);
  pageRef.current = page;
  const wanted = query.trim();

  useEffect(() => {
    if (!pages || wanted === "") { setResult(null); return; }
    let stale = false;
    const timer = window.setTimeout(async () => {
      const matches: PageMatch[] = [];
      let anyText = false;
      let unread = 0;
      for (let number = 1; number <= shownPages && matches.length < MAX_PDF_MATCHES; number += 1) {
        try {
          const items = await pages.text(number);
          anyText ||= hasPdfText(items);
          matches.push(...findInPdfPage(items, wanted, MAX_PDF_MATCHES - matches.length).map((match) => ({ ...match, page: number })));
        } catch { unread += 1; }
        if (stale) return;
      }
      // Start from the page being read, not from the front of the file.
      const first = Math.max(0, matches.findIndex((match) => match.page >= pageRef.current));
      setResult({ pages, query: wanted, matches, anyText, unread });
      setIndex(first);
      if (matches[first]) setPage(matches[first].page);
    }, SEARCH_DELAY_MS);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [pages, shownPages, wanted, setPage]);

  const done = result && result.pages === pages && result.query === wanted ? result : null;
  const matches = done?.matches;
  const onPage = useMemo(() => matches?.filter((match) => match.page === page) ?? [], [matches, page]);
  const count = matches?.length ?? 0;
  const unread = done && done.unread > 0 ? ` · ${done.unread} ${done.unread === 1 ? "page" : "pages"} could not be read` : "";
  const status = wanted === "" || !pages ? ""
    : !done ? "Searching…"
      : count > 0 ? `${index + 1} of ${count}${count >= MAX_PDF_MATCHES ? "+" : ""}${unread}`
        : done.anyText || done.unread > 0 ? `No matches${unread}` : "This PDF has no text to search";
  return {
    query, setQuery, onPage, status, current: matches?.[index] ?? null, hasMatches: count > 0,
    step(by) {
      if (!matches?.length) return;
      const next = (index + by + matches.length) % matches.length;
      setIndex(next);
      setPage(matches[next].page);
    },
  };
}

function PdfSearchBar({ search }: { search: PdfSearch }) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Also keeps the web view's own find bar away, which would search the app behind the window.
    const find = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", find, true);
    return () => window.removeEventListener("keydown", find, true);
  }, []);
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    search.step(event.shiftKey ? -1 : 1);
  }
  return (
    <div className="pdf-search" role="search">
      <Search size={14} aria-hidden="true" />
      <input ref={inputRef} type="text" value={search.query} onChange={(event) => search.setQuery(event.target.value)} onKeyDown={onKeyDown} placeholder="Find in PDF" aria-label="Find in PDF" autoComplete="off" spellCheck={false} />
      <span className="pdf-search-status" role="status">{search.status}</span>
      <button type="button" className="quiet-button" disabled={!search.hasMatches} aria-label="Previous match" onClick={() => search.step(-1)}><ChevronUp size={14} /></button>
      <button type="button" className="quiet-button" disabled={!search.hasMatches} aria-label="Next match" onClick={() => search.step(1)}><ChevronDown size={14} /></button>
    </div>
  );
}

interface Mark {
  left: number;
  top: number;
  width: number;
  height: number;
  current: boolean;
}

/** Where a match lies over the drawn text, as boxes relative to `container`. */
function matchBoxes(layer: PdfTextLayer, container: HTMLElement, match: PdfMatch, current: boolean): Mark[] {
  const startNode = layer.elements[match.start.item]?.firstChild;
  const endNode = layer.elements[match.end.item]?.firstChild;
  if (!startNode || !endNode) return [];
  const range = document.createRange();
  range.setStart(startNode, match.start.offset);
  range.setEnd(endNode, match.end.offset);
  const origin = container.getBoundingClientRect();
  return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => ({ left: rect.left - origin.left, top: rect.top - origin.top, width: rect.width, height: rect.height, current }));
}

/** Text to select, search marks and links over the drawn page. */
function PdfPageOverlay({ pages, page, lastPage, width, height, matches, current, onPage }: {
  pages: PdfPages;
  page: number;
  lastPage: number;
  width: number;
  height: number;
  matches: PageMatch[];
  current: PageMatch | null;
  onPage: (page: number) => void;
}) {
  const textRef = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<{ page: number; layer: PdfTextLayer } | null>(null);
  const [links, setLinks] = useState<{ page: number; links: PdfLink[] } | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [asking, setAsking] = useState<{ url: string; from: HTMLElement } | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  useEffect(() => {
    // Drawn into an element of its own, so a slower earlier page can't mix its text into this one.
    const holder = textRef.current;
    if (!holder) return;
    let stale = false;
    const container = document.createElement("div");
    container.className = "pdf-text";
    holder.replaceChildren(container);
    setLayer(null);
    // Without its text the page is still readable, so a failure only leaves it unselectable.
    pages.textLayer(page, container, width, height).then((drawn) => { if (!stale) setLayer({ page, layer: drawn }); }).catch(() => {});
    return () => { stale = true; };
  }, [pages, page, width, height]);

  useEffect(() => {
    let stale = false;
    setAsking(null);
    setLinkError(null);
    pages.links(page).then((found) => { if (!stale) setLinks({ page, links: found }); }).catch(() => {});
    return () => { stale = true; };
  }, [pages, page]);

  useEffect(() => {
    const container = textRef.current;
    setMarks(layer?.page === page && container ? matches.flatMap((match) => matchBoxes(layer.layer, container, match, match === current)) : []);
  }, [layer, matches, current, page]);

  const shownLinks = links?.page === page ? links.links.filter(({ target }) => "url" in target || target.page <= lastPage) : [];
  function answer(open: boolean) {
    const request = asking;
    setAsking(null);
    if (!request) return;
    (request.from.isConnected ? request.from : textRef.current?.closest<HTMLElement>('[role="dialog"]'))?.focus();
    if (open) void openWebLink(request.url).catch(() => setLinkError("The link could not be opened."));
  }
  return (
    <>
      <div className="pdf-marks" aria-hidden="true">{marks.map(({ current: chosen, ...place }, index) => <span key={index} className={chosen ? "pdf-mark pdf-mark-current" : "pdf-mark"} style={place} />)}</div>
      <div ref={textRef} className="pdf-text-holder" />
      {shownLinks.map(({ target, left, top, width: linkWidth, height: linkHeight }, index) => {
        const name = "url" in target ? target.url : `Go to page ${target.page}`;
        return <button key={`${page}:${index}`} type="button" className="pdf-link" title={name} aria-label={"url" in target ? `Web link: ${name}` : name}
          style={{ left: `${left * 100}%`, top: `${top * 100}%`, width: `${linkWidth * 100}%`, height: `${linkHeight * 100}%` }}
          onClick={(event) => { setLinkError(null); if ("url" in target) setAsking({ url: target.url, from: event.currentTarget }); else onPage(target.page); }} />;
      })}
      {asking && (
        <div className="pdf-link-question" role="group" aria-label="Open web link">
          <p>Open this address in your browser?</p>
          <p className="pdf-link-address">{asking.url}</p>
          <div><button type="button" className="quiet-button" autoFocus onClick={() => answer(false)}>Cancel</button><button type="button" className="quiet-button" onClick={() => answer(true)}>Open in browser</button></div>
        </div>
      )}
      {linkError && <p className="pdf-link-question" role="alert">{linkError}</p>}
    </>
  );
}

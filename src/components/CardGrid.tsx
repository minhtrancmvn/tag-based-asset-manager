import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { gridMetrics, gridWindow, GRID_GAP, keepTopCard, nextCardIndex, rowsPerPage, scrollTopToReveal } from "../cardGrid";
import type { ThumbnailApi } from "../thumbnailApi";
import type { Inside } from "../catalog";
import type { Asset } from "../types";
import { AssetCard } from "./AssetCard";

export interface CardGridProps {
  /** The rows to show, already filtered and sorted. */
  assets: Asset[];
  libraryId: string | null;
  /** The rows come from several folders, so each card says where its item is. */
  showFolders: boolean;
  /** The words searched for; a card whose name lacks one shows where its notes hold it. */
  searchWords: readonly string[];
  insideOf?: ReadonlyMap<string, Inside>;
  selectedIds: string[];
  /** One of `CARD_WIDTHS`. */
  size?: number;
  /** The scan index: what is directly inside each folder, for folder collages. */
  folderTree: Map<string, Asset[]>;
  /** The picture chosen for a folder, by folder. */
  folderPictures?: ReadonlyMap<string, string>;
  thumbnails: ThumbnailApi;
  /** The scrolling element that holds the grid. Its scroll position is `scrollTop`. */
  scrollRef: RefObject<HTMLDivElement | null>;
  scrollTop: number;
  viewportHeight: number;
  onSelect: (event: MouseEvent<HTMLElement>, asset: Asset) => void;
  onOpen: (event: MouseEvent<HTMLElement>, asset: Asset) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, asset: Asset) => void;
  /** Enter or Space on a card: select it alone, and with Space open its preview window. */
  onChoose: (asset: Asset, openPreview: boolean) => void;
  /** Shift with an arrow, Page, Home or End key: select from the anchor to where the focus goes. */
  onExtend: (from: Asset, to: Asset) => void;
  /** The tag button on a card; null while no tag can be changed. */
  onEditTags: ((asset: Asset, button: HTMLElement) => void) | null;
  /** Focus this card, because the focused row went away. A new object asks again. `take`: also when something else has the focus. */
  restoreFocus?: { id: string; take?: boolean } | null;
}

/** Width assumed before the first measurement, and in tests where nothing has a size. */
const FALLBACK_WIDTH = 960;
const NO_PICTURES: ReadonlyMap<string, string> = new Map();

/** The catalog as cards: a windowed grid, so only the cards near the viewport exist. */
export function CardGrid({
  assets, libraryId, showFolders, searchWords, insideOf, selectedIds, size, folderTree, folderPictures = NO_PICTURES, thumbnails, scrollRef, scrollTop, viewportHeight,
  onSelect, onOpen, onContextMenu, onChoose, onExtend, onEditTags, restoreFocus,
}: CardGridProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const pendingFocus = useRef<string | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const measure = () => { if (root.clientWidth) setWidth(root.clientWidth); };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const metrics = useMemo(() => gridMetrics(width, size), [width, size]);
  const drawn = useRef({ size, metrics });
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = { size, metrics };
    const scroll = scrollRef.current;
    if (before.size !== size && scroll) scroll.scrollTop = keepTopCard(scroll.scrollTop, before.metrics, metrics);
  }, [size, metrics, scrollRef]);
  const visible = useMemo(
    () => gridWindow(scrollTop, viewportHeight, assets.length, metrics),
    [scrollTop, viewportHeight, assets.length, metrics],
  );
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const mounted = useMemo(() => assets.slice(visible.firstIndex, visible.endIndex), [assets, visible.firstIndex, visible.endIndex]);

  // Switching from the list: bring the selected item into view once.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const last = selectedIds[selectedIds.length - 1];
    if (!scroll || last === undefined) return;
    const index = assets.findIndex((asset) => asset.id === last);
    if (index < 0) return;
    const target = scrollTopToReveal(index, gridMetrics(rootRef.current?.clientWidth || FALLBACK_WIDTH, size), scroll.scrollTop, scroll.clientHeight || viewportHeight);
    if (target !== scroll.scrollTop) scroll.scrollTop = target;
    // Once, on entering the card view.
  }, []);

  // One card is in the tab order: the one last focused, else the selected one, else the first drawn.
  const tabbableId = useMemo(() => {
    if (focusedId && mounted.some((asset) => asset.id === focusedId)) return focusedId;
    const selectedHere = mounted.find((asset) => selectedSet.has(asset.id));
    return (selectedHere ?? mounted[0])?.id ?? null;
  }, [focusedId, mounted, selectedSet]);

  /** Scrolls a card into view when it is out of it, so the window draws it. */
  const reveal = useCallback((index: number) => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const target = scrollTopToReveal(index, metrics, scroll.scrollTop, scroll.clientHeight || viewportHeight);
    if (target !== scroll.scrollTop) scroll.scrollTop = target;
  }, [metrics, scrollRef, viewportHeight]);

  // A request made before this grid existed is old news: switching to Cards must not move focus.
  const handledFocus = useRef(restoreFocus);
  // Declared before the effect below, which then focuses the card.
  useLayoutEffect(() => {
    if (restoreFocus === handledFocus.current) return;
    handledFocus.current = restoreFocus;
    if (restoreFocus?.take && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (!restoreFocus || document.activeElement !== document.body) return;
    const index = assets.findIndex((asset) => asset.id === restoreFocus.id);
    if (index < 0) return;
    reveal(index);
    pendingFocus.current = restoreFocus.id;
    setFocusedId(restoreFocus.id);
    // Once per request.
  }, [restoreFocus]);

  // Arrow keys can move focus to a card that isn't drawn yet; focus it once it is.
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    // A wait that outlived the user's next move never takes focus back.
    if (document.activeElement !== document.body && !rootRef.current?.contains(document.activeElement)) { pendingFocus.current = null; return; }
    const card = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-asset-id]") ?? [])].find((item) => item.dataset.assetId === id);
    if (card) {
      pendingFocus.current = null;
      card.focus({ preventScroll: true });
    }
  });

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLElement>, asset: Asset) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      // Holding Space must not open the window that the first press just closed.
      if (!event.repeat) onChoose(asset, event.key === " ");
      return;
    }
    // Together with these, the arrows belong to the app: folder up, back, forward and open.
    if (event.metaKey || event.altKey || event.ctrlKey && event.key.startsWith("Arrow")) return;
    const index = assets.findIndex((item) => item.id === asset.id);
    const pageRows = rowsPerPage(metrics, scrollRef.current?.clientHeight || viewportHeight);
    const next = index < 0 ? null : nextCardIndex(index, event.key, metrics.columns, assets.length, pageRows);
    if (next === null) return;
    event.preventDefault();
    if (event.shiftKey) onExtend(asset, assets[next]);
    reveal(next);
    pendingFocus.current = assets[next].id;
    setFocusedId(assets[next].id);
  }, [assets, metrics, onChoose, onExtend, reveal, scrollRef, viewportHeight]);

  const handleFocus = useCallback((asset: Asset) => setFocusedId(asset.id), []);

  return (
    <div ref={rootRef} className="card-grid" role="listbox" aria-multiselectable="true" aria-label="Assets" style={{ height: visible.totalHeight }}>
      <div
        className="card-grid-window"
        role="presentation"
        style={{
          transform: `translateY(${visible.offsetTop}px)`,
          gridTemplateColumns: `repeat(${metrics.columns}, ${metrics.cardWidth}px)`,
          gridAutoRows: metrics.cardHeight,
          gap: GRID_GAP,
        }}
      >
        {mounted.map((asset, offset) => (
          <AssetCard
            key={asset.id}
            asset={asset}
            libraryId={libraryId}
            showFolder={showFolders}
            searchWords={searchWords}
            inside={insideOf?.get(asset.id)}
            folderTree={asset.kind === "folder" ? folderTree : undefined}
            folderPictures={folderPictures}
            selected={selectedSet.has(asset.id)}
            tabbable={asset.id === tabbableId}
            position={visible.firstIndex + offset + 1}
            total={assets.length}
            width={metrics.cardWidth}
            thumbnailHeight={metrics.thumbnailHeight}
            thumbnails={thumbnails}
            onClick={onSelect}
            onDoubleClick={onOpen}
            onContextMenu={onContextMenu}
            onKeyDown={handleKeyDown}
            onFocus={handleFocus}
            onEditTags={onEditTags}
          />
        ))}
      </div>
    </div>
  );
}

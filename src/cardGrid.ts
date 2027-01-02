/** Layout of the card view. Cards have one fixed height per width, so the grid can be windowed like the list. */

/** Space around the grid and between cards, in CSS pixels. */
export const GRID_PADDING = 20;
export const GRID_GAP = 16;
/** The narrowest a card gets in each size. Columns are added as soon as one more card of this width fits. */
export const CARD_WIDTHS = [140, 196, 270, 360] as const;
export const DEFAULT_CARD_SIZE = 1;
export const CARD_MIN_WIDTH = CARD_WIDTHS[DEFAULT_CARD_SIZE];
/** The thumbnail frame is 4:3. */
export const THUMBNAIL_RATIO = 3 / 4;
/** Height of the name, type line and tag row under the thumbnail. */
export const CARD_TEXT_HEIGHT = 92;
/** Rows drawn above and below the visible ones. */
export const GRID_OVERSCAN_ROWS = 2;

export interface GridMetrics {
  columns: number;
  cardWidth: number;
  thumbnailHeight: number;
  cardHeight: number;
  /** Distance from one row's top to the next. */
  rowStride: number;
}

export function gridMetrics(width: number, size: number = DEFAULT_CARD_SIZE): GridMetrics {
  const narrowest = CARD_WIDTHS[size] ?? CARD_MIN_WIDTH;
  const usable = Math.max(0, width - GRID_PADDING * 2);
  // One card as wide as a small window would hide all the others.
  const fewest = usable >= CARD_MIN_WIDTH * 2 + GRID_GAP ? 2 : 1;
  const columns = Math.max(fewest, Math.floor((usable + GRID_GAP) / (narrowest + GRID_GAP)));
  const cardWidth = Math.max(120, Math.floor((usable - GRID_GAP * (columns - 1)) / columns));
  const thumbnailHeight = Math.round(cardWidth * THUMBNAIL_RATIO);
  const cardHeight = thumbnailHeight + CARD_TEXT_HEIGHT;
  return { columns, cardWidth, thumbnailHeight, cardHeight, rowStride: cardHeight + GRID_GAP };
}

/** Scroll position after the cards got another size, with the first card of the row on top still on top. */
export function keepTopCard(scrollTop: number, before: GridMetrics, after: GridMetrics): number {
  if (scrollTop <= GRID_PADDING) return scrollTop;
  const first = Math.floor((scrollTop - GRID_PADDING) / before.rowStride + 0.5) * before.columns;
  return GRID_PADDING + Math.floor(first / after.columns) * after.rowStride;
}

export interface GridWindow {
  firstIndex: number;
  /** One past the last card to draw. */
  endIndex: number;
  /** Distance of the first drawn row from the top of the scroll area. */
  offsetTop: number;
  /** Height of all rows, so the scroll bar is true. */
  totalHeight: number;
}

export function gridWindow(scrollTop: number, viewportHeight: number, count: number, metrics: GridMetrics, overscanRows = GRID_OVERSCAN_ROWS): GridWindow {
  const rows = Math.ceil(count / metrics.columns);
  const totalHeight = rows === 0 ? 0 : GRID_PADDING * 2 + rows * metrics.rowStride - GRID_GAP;
  const firstVisibleRow = Math.floor(Math.max(0, scrollTop - GRID_PADDING) / metrics.rowStride);
  const lastVisibleRow = Math.ceil(Math.max(0, scrollTop + viewportHeight - GRID_PADDING) / metrics.rowStride);
  const firstRow = Math.min(Math.max(0, rows - 1), Math.max(0, firstVisibleRow - overscanRows));
  const endRow = Math.min(rows, lastVisibleRow + overscanRows);
  return {
    firstIndex: firstRow * metrics.columns,
    endIndex: Math.min(count, Math.max(endRow, firstRow + 1) * metrics.columns),
    offsetTop: GRID_PADDING + firstRow * metrics.rowStride,
    totalHeight,
  };
}

/** Scroll position that brings card `index` fully into view, or the current one when it already is. */
export function scrollTopToReveal(index: number, metrics: GridMetrics, scrollTop: number, viewportHeight: number): number {
  const row = Math.floor(index / metrics.columns);
  const top = GRID_PADDING + row * metrics.rowStride;
  const bottom = top + metrics.cardHeight;
  if (top - GRID_PADDING < scrollTop) return Math.max(0, top - GRID_PADDING);
  if (bottom + GRID_PADDING > scrollTop + viewportHeight) return Math.max(0, bottom + GRID_PADDING - viewportHeight);
  return scrollTop;
}

/** How many whole rows of cards fit on the screen, at least one. */
export function rowsPerPage(metrics: GridMetrics, viewportHeight: number): number {
  return Math.max(1, Math.floor(viewportHeight / metrics.rowStride));
}

/**
 * Where an arrow, Page, Home or End key moves focus from `index`, or null for any other key. A key that would leave the
 * grid stays; a page keeps the column. `pageRows`: rows a page key moves.
 */
export function nextCardIndex(index: number, key: string, columns: number, count: number, pageRows = 1): number | null {
  if (count <= 0) return null;
  const lastRow = Math.floor((count - 1) / columns);
  const row = Math.floor(index / columns);
  switch (key) {
    case "ArrowRight": return Math.min(index + 1, count - 1);
    case "ArrowLeft": return Math.max(index - 1, 0);
    case "ArrowDown":
      if (index + columns < count) return index + columns;
      // From the row above a shorter last row, the last card.
      return Math.floor(index / columns) < Math.floor((count - 1) / columns) ? count - 1 : index;
    case "ArrowUp": return index - columns >= 0 ? index - columns : index;
    case "PageDown": return Math.min(count - 1, index + Math.min(pageRows, lastRow - row) * columns);
    case "PageUp": return index - Math.min(pageRows, row) * columns;
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}

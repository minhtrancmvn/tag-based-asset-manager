import { describe, expect, it } from "vitest";
import { CARD_MIN_WIDTH, keepTopCard, CARD_TEXT_HEIGHT, GRID_GAP, GRID_PADDING, gridMetrics, gridWindow, nextCardIndex, scrollTopToReveal } from "./cardGrid";

describe("gridMetrics", () => {
  it("fits as many narrowest-width cards as the width allows, and widens them to fill the row", () => {
    const narrow = gridMetrics(CARD_MIN_WIDTH + GRID_PADDING * 2);
    expect(narrow.columns).toBe(1);
    expect(narrow.cardWidth).toBe(CARD_MIN_WIDTH);
    const two = gridMetrics(CARD_MIN_WIDTH * 2 + GRID_GAP + GRID_PADDING * 2);
    expect(two.columns).toBe(2);
    const one = gridMetrics(CARD_MIN_WIDTH * 2 + GRID_GAP + GRID_PADDING * 2 - 1);
    expect(one.columns).toBe(1);
    expect(one.cardWidth).toBeGreaterThan(CARD_MIN_WIDTH);
  });

  it("always has one column, even when there is no width", () => {
    expect(gridMetrics(0).columns).toBe(1);
    expect(gridMetrics(40).columns).toBe(1);
  });

  it("gives every card a 4:3 thumbnail and a fixed text block", () => {
    const metrics = gridMetrics(1200);
    expect(metrics.thumbnailHeight).toBe(Math.round(metrics.cardWidth * 0.75));
    expect(metrics.cardHeight).toBe(metrics.thumbnailHeight + CARD_TEXT_HEIGHT);
    expect(metrics.rowStride).toBe(metrics.cardHeight + GRID_GAP);
    // The columns, their gaps and the padding never exceed the width.
    expect(metrics.columns * metrics.cardWidth + (metrics.columns - 1) * GRID_GAP + GRID_PADDING * 2).toBeLessThanOrEqual(1200);
  });
});

describe("gridWindow", () => {
  const metrics = gridMetrics(1000);

  it("is empty for no cards", () => {
    expect(gridWindow(0, 600, 0, metrics)).toEqual({ firstIndex: 0, endIndex: 0, offsetTop: GRID_PADDING, totalHeight: 0 });
  });

  it("draws the visible rows plus two above and below, whole rows only", () => {
    const count = 500;
    const top = gridWindow(0, 600, count, metrics);
    expect(top.firstIndex).toBe(0);
    expect(top.endIndex % metrics.columns).toBe(0);
    expect(top.endIndex).toBeGreaterThan(0);
    expect(top.endIndex).toBeLessThan(count);
    const scrolled = gridWindow(metrics.rowStride * 20 + GRID_PADDING, 600, count, metrics);
    expect(scrolled.firstIndex).toBe(metrics.columns * 18);
    expect(scrolled.firstIndex % metrics.columns).toBe(0);
    expect(scrolled.offsetTop).toBe(GRID_PADDING + 18 * metrics.rowStride);
  });

  it("ends at the last card and reports the height of every row", () => {
    const count = 7;
    const all = gridWindow(0, 100000, count, metrics);
    expect(all.endIndex).toBe(count);
    const rows = Math.ceil(count / metrics.columns);
    expect(all.totalHeight).toBe(GRID_PADDING * 2 + rows * metrics.rowStride - GRID_GAP);
  });

  it("stays on the last row when scrolled past the end", () => {
    const window = gridWindow(1e9, 600, 50, metrics);
    expect(window.firstIndex).toBeLessThan(50);
    expect(window.endIndex).toBe(50);
  });
});

describe("scrollTopToReveal", () => {
  const metrics = gridMetrics(1000);
  it("keeps the position when the card is fully visible", () => {
    expect(scrollTopToReveal(0, metrics, 0, 600)).toBe(0);
  });
  it("scrolls up to a card above and down to one below", () => {
    const index = metrics.columns * 10;
    const down = scrollTopToReveal(index, metrics, 0, 600);
    expect(down).toBeGreaterThan(0);
    const cardBottom = GRID_PADDING + 10 * metrics.rowStride + metrics.cardHeight;
    expect(down + 600).toBe(cardBottom + GRID_PADDING);
    expect(scrollTopToReveal(0, metrics, down, 600)).toBe(0);
  });
});

describe("nextCardIndex", () => {
  it("moves by one across and by a row up and down", () => {
    expect(nextCardIndex(4, "ArrowRight", 3, 10)).toBe(5);
    expect(nextCardIndex(4, "ArrowLeft", 3, 10)).toBe(3);
    expect(nextCardIndex(4, "ArrowDown", 3, 10)).toBe(7);
    expect(nextCardIndex(4, "ArrowUp", 3, 10)).toBe(1);
  });
  it("stays at the edges", () => {
    expect(nextCardIndex(0, "ArrowLeft", 3, 10)).toBe(0);
    expect(nextCardIndex(9, "ArrowRight", 3, 10)).toBe(9);
    expect(nextCardIndex(1, "ArrowUp", 3, 10)).toBe(1);
    expect(nextCardIndex(9, "ArrowDown", 3, 10)).toBe(9);
  });
  it("goes to the last card from the row above a shorter last row", () => {
    // 10 cards in 3 columns: the last row holds only index 9.
    expect(nextCardIndex(7, "ArrowDown", 3, 10)).toBe(9);
    expect(nextCardIndex(8, "ArrowDown", 3, 10)).toBe(9);
  });
  it("jumps to the ends and ignores other keys", () => {
    expect(nextCardIndex(4, "Home", 3, 10)).toBe(0);
    expect(nextCardIndex(4, "End", 3, 10)).toBe(9);
    expect(nextCardIndex(4, "a", 3, 10)).toBeNull();
    expect(nextCardIndex(1, "PageDown", 3, 30, 4)).toBe(13);
    expect(nextCardIndex(13, "PageUp", 3, 30, 4)).toBe(1);
    expect(nextCardIndex(5, "PageUp", 3, 30, 4)).toBe(2);
    expect(nextCardIndex(5, "PageDown", 3, 10, 4)).toBe(9);
    expect(nextCardIndex(9, "PageDown", 3, 10, 4)).toBe(9);
    expect(nextCardIndex(0, "ArrowDown", 3, 0)).toBeNull();
  });
});

describe("card sizes", () => {
  it("fits fewer cards the larger they are, and the usual size is the old one", () => {
    expect([0, 1, 2, 3].map((size) => gridMetrics(1000, size).columns)).toEqual([6, 4, 3, 2]);
    expect(gridMetrics(1000, 1)).toEqual(gridMetrics(1000));
    expect([gridMetrics(600, 3).columns, gridMetrics(400, 3).columns]).toEqual([2, 1]);
    expect(gridMetrics(1000, 9)).toEqual(gridMetrics(1000));
  });
  it("keeps the card on top when the size changes", () => {
    const [small, large] = [gridMetrics(1000, 0), gridMetrics(1000, 3)];
    expect(keepTopCard(0, small, large)).toBe(0);
    // Ten rows of six cards are gone by: card 60 is in the 31st row of two.
    expect(keepTopCard(GRID_PADDING + 10 * small.rowStride, small, large)).toBe(GRID_PADDING + 30 * large.rowStride);
    expect(keepTopCard(GRID_PADDING + 30 * large.rowStride, large, small)).toBe(GRID_PADDING + 10 * small.rowStride);
  });
});

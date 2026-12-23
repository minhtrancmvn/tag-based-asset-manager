import { describe, expect, it } from "vitest";
import { findInPdfPage, hasPdfText, type PdfTextItem } from "./pdfSearch";

const items = (...lines: (string | [string, boolean])[]): PdfTextItem[] => lines.map((line) => typeof line === "string" ? { str: line, hasEOL: false } : { str: line[0], hasEOL: line[1] });
const at = (item: number, offset: number) => ({ item, offset });

describe("findInPdfPage", () => {
  it("ignores case and finds every separate occurrence", () => {
    expect(findInPdfPage(items("Gear GEAR gear"), "gear").map((match) => match.start.offset)).toEqual([0, 5, 10]);
    expect(findInPdfPage(items("aaaa"), "aa")).toHaveLength(2);
  });
  it("finds words split over runs and line ends", () => {
    expect(findInPdfPage(items("Ge", "ar box"), "gear b")).toEqual([{ start: at(0, 0), end: at(1, 4) }]);
    expect(findInPdfPage(items(["left", true], "hand"), "left hand")).toEqual([{ start: at(0, 0), end: at(1, 4) }]);
    expect(findInPdfPage(items("left", "hand"), "left hand")).toEqual([]);
    expect(findInPdfPage(items("left", "   ", "hand"), "left  hand")).toHaveLength(1);
  });
  it("maps joined letters and characters outside the basic plane back to the original text", () => {
    expect(findInPdfPage(items("a ﬁle"), "file")).toEqual([{ start: at(0, 2), end: at(0, 5) }]);
    expect(findInPdfPage(items("😀 İx y"), "y")).toEqual([{ start: at(0, 6), end: at(0, 7) }]);
  });
  it("treats special characters as plain text and an empty query as no search", () => {
    expect(findInPdfPage(items("a.c abc (x"), "a.c")).toHaveLength(1);
    expect(findInPdfPage(items("a.c abc (x"), "(x")).toHaveLength(1);
    expect(findInPdfPage(items("abc"), "  ")).toEqual([]);
  });
  it("stops at the limit", () => {
    expect(findInPdfPage(items("x".repeat(50)), "x", 7)).toHaveLength(7);
  });
  it("tells pages with text from pages without", () => {
    expect(hasPdfText(items("", " "))).toBe(false);
    expect(hasPdfText(items("", "a"))).toBe(true);
  });
});

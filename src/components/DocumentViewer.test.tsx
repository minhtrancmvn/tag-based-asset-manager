// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentViewer } from "./DocumentViewer";
import type { DocumentPreview } from "../documentPreview";

afterEach(cleanup);

describe("DocumentViewer", () => {
  it("shows headings, paragraphs and table rows as plain text, never as HTML", () => {
    const preview: DocumentPreview = {
      kind: "text", truncated: false, picturesLeftOut: 0,
      blocks: [
        { style: "heading", level: 1, text: "Report" },
        { style: "paragraph", level: 0, text: "<img src=x onerror=alert(1)> & more" },
        { style: "heading", level: 3, text: "Details" },
        { style: "row", level: 0, text: "Item | Price" },
      ],
    };
    const { container } = render(<DocumentViewer preview={preview} />);
    expect(screen.getByRole("heading", { name: "Report" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Details" })).toBeTruthy();
    expect(screen.getByText("<img src=x onerror=alert(1)> & more")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Item | Price").className).toBe("document-row");
    expect(screen.queryByText(/first 100,000/)).toBeNull();
  });

  it("says when the text was cut and when there is none", () => {
    const { rerender } = render(<DocumentViewer preview={{ kind: "text", truncated: true, picturesLeftOut: 0, blocks: [{ style: "paragraph", level: 0, text: "x" }] }} />);
    expect(screen.getByText("Showing the first 100,000 characters.")).toBeTruthy();
    rerender(<DocumentViewer preview={{ kind: "text", truncated: false, picturesLeftOut: 0, blocks: [] }} />);
    expect(screen.getByText("This document has no text.")).toBeTruthy();
  });

  it("lists slides in order with their text and says what was left out", () => {
    const preview: DocumentPreview = {
      kind: "slides", totalSlides: 40, truncated: true, picturesLeftOut: 0,
      slides: [{ number: 1, paragraphs: ["Opening", "Agenda"], pictures: [] }, { number: 2, paragraphs: [], pictures: [] }],
    };
    render(<DocumentViewer preview={preview} />);
    const first = screen.getByRole("region", { name: "Slide 1" });
    expect(within(first).getAllByText(/Opening|Agenda/).map((node) => node.textContent)).toEqual(["Opening", "Agenda"]);
    expect(within(screen.getByRole("region", { name: "Slide 2" })).getByText("No text on this slide.")).toBeTruthy();
    expect(screen.getByText("Showing the text of 2 of 40 slides.")).toBeTruthy();
  });

  it("draws one sheet as a table, pads short rows and switches sheets with tabs", () => {
    const preview: DocumentPreview = {
      kind: "sheets", totalSheets: 2,
      sheets: [
        { name: "Prices", rows: [["Item", "Price"], ["Gear"]], totalRows: 2, totalColumns: 2 },
        { name: "Notes", rows: [["second"]], totalRows: 1, totalColumns: 1 },
      ],
    };
    render(<DocumentViewer preview={preview} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => [tab.textContent, tab.getAttribute("aria-selected")])).toEqual([["Prices", "true"], ["Notes", "false"]]);
    expect(screen.getAllByRole("row").map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([["Item", "Price"], ["Gear", ""]]);
    fireEvent.click(tabs[1]);
    expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["second"]);
    expect(screen.getByRole("tab", { name: "Notes" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByText(/Showing/)).toBeNull();
  });

  it("says how much of a sheet and of the workbook is shown", () => {
    const preview: DocumentPreview = {
      kind: "sheets", totalSheets: 9,
      sheets: [{ name: "Big", rows: [["a", "b"]], totalRows: 12345, totalColumns: 60 }],
    };
    render(<DocumentViewer preview={preview} />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("Showing the first 1 of 12,345 rows and the first 2 of 60 columns.")).toBeTruthy();
    expect(screen.getByText("Showing the first 1 of 9 sheets.")).toBeTruthy();
  });

  it("handles an empty sheet, and a workbook with no visible sheets", () => {
    const { rerender } = render(<DocumentViewer preview={{ kind: "sheets", totalSheets: 1, sheets: [{ name: "Empty", rows: [], totalRows: 0, totalColumns: 0 }] }} />);
    expect(screen.getByText("This sheet is empty.")).toBeTruthy();
    rerender(<DocumentViewer preview={{ kind: "sheets", totalSheets: 0, sheets: [] }} />);
    expect(screen.getByText("This workbook has no visible sheets.")).toBeTruthy();
  });

  it("reports itself shown once", () => {
    const onShown = vi.fn();
    const { rerender } = render(<DocumentViewer preview={{ kind: "text", truncated: false, picturesLeftOut: 0, blocks: [] }} onShown={onShown} />);
    rerender(<DocumentViewer preview={{ kind: "text", truncated: true, picturesLeftOut: 0, blocks: [] }} onShown={onShown} />);
    expect(onShown).toHaveBeenCalledOnce();
  });

  it("draws pictures where they belong and says how many are missing", () => {
    const { rerender } = render(<DocumentViewer preview={{
      kind: "text", truncated: false, picturesLeftOut: 1,
      blocks: [{ style: "paragraph", level: 0, text: "Before" }, { style: "picture", level: 0, text: "", picture: "data:image/png;base64,AA==" }, { style: "paragraph", level: 0, text: "After" }],
    }} />);
    const picture = screen.getByRole("img", { name: "Picture in the document" });
    expect(picture.getAttribute("src")).toBe("data:image/png;base64,AA==");
    expect(picture.previousElementSibling?.textContent).toBe("Before");
    expect(picture.nextElementSibling?.textContent).toBe("After");
    expect(screen.getByText("1 picture isn't shown.")).toBeTruthy();
    rerender(<DocumentViewer preview={{ kind: "slides", totalSlides: 1, truncated: false, picturesLeftOut: 3, slides: [{ number: 1, paragraphs: [], pictures: ["data:image/png;base64,AA=="] }] }} />);
    expect(within(screen.getByRole("region", { name: "Slide 1" })).getByRole("img", { name: "Picture on slide 1" })).toBeTruthy();
    expect(screen.queryByText("No text on this slide.")).toBeNull();
    expect(screen.getByText("3 pictures aren't shown.")).toBeTruthy();
  });

  it("lets the keyboard scroll the text", () => {
    render(<DocumentViewer preview={{ kind: "text", truncated: false, picturesLeftOut: 0, blocks: [{ style: "paragraph", level: 0, text: "x" }] }} />);
    expect(screen.getByLabelText("Document text").getAttribute("tabindex")).toBe("0");
  });
});

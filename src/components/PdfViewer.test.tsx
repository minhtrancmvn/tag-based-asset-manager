// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PdfViewer } from "./PdfViewer";
import { openPdf, PdfPasswordError, type PdfLink, type PdfTextLayer } from "../pdfPages";
import type { PdfTextItem } from "../pdfSearch";
import { openWebLink } from "../webLink";

// jsdom has no canvas; pages are drawn by this stand-in.
vi.mock("../pdfPages", () => {
  class PdfPasswordError extends Error {
    constructor(readonly incorrect = false) { super("locked"); }
  }
  return { MAX_PDF_PAGES: 50, PdfPasswordError, openPdf: vi.fn() };
});

vi.mock("../webLink", () => ({ openWebLink: vi.fn(async () => {}) }));

const pages = (count = 3) => ({
  pageCount: count,
  text: vi.fn(async (_number: number): Promise<PdfTextItem[]> => []),
  textLayer: vi.fn(async (_number: number, _container: HTMLElement, _width: number, _height: number): Promise<PdfTextLayer> => ({ elements: [] })),
  links: vi.fn(async (_number: number): Promise<PdfLink[]> => []),
  render: vi.fn(async (_number: number, _canvas: HTMLCanvasElement, _width: number, _height: number) => {}), cancel: vi.fn(), destroy: vi.fn(),
});
const data = new ArrayBuffer(8);

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", undefined);
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 300 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 400 });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(openPdf).mockReset();
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
});

describe("PdfViewer", () => {
  it("draws the first page at the width of its frame and reports itself shown once", async () => {
    const opened = pages();
    vi.mocked(openPdf).mockResolvedValue(opened);
    const onShown = vi.fn();
    render(<PdfViewer data={data} label="Spec.pdf" onShown={onShown} />);
    expect(screen.getByRole("status").textContent).toBe("Loading PDF…");
    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
    await waitFor(() => expect(onShown).toHaveBeenCalledOnce());
    expect(opened.render).toHaveBeenCalledWith(1, expect.any(HTMLCanvasElement), 300, 400);
    expect(screen.getByRole("img", { name: "Page 1 of 3 of Spec.pdf" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("moves between pages and stops at both ends", async () => {
    const opened = pages(2);
    vi.mocked(openPdf).mockResolvedValue(opened);
    render(<PdfViewer data={data} label="Spec.pdf" />);
    const next = await screen.findByRole("button", { name: "Next page" });
    await waitFor(() => expect((next as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(next);
    expect(await screen.findByText("Page 2 of 2")).toBeTruthy();
    await waitFor(() => expect(opened.render).toHaveBeenLastCalledWith(2, expect.any(HTMLCanvasElement), 300, 400));
    await waitFor(() => expect((screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(await screen.findByText("Page 1 of 2")).toBeTruthy();
  });

  it("offers only the first 50 pages of a longer file and says so", async () => {
    vi.mocked(openPdf).mockResolvedValue(pages(120));
    render(<PdfViewer data={data} label="Book.pdf" />);
    expect(await screen.findByText("Page 1 of 50")).toBeTruthy();
    expect(screen.getByText("First 50 of 120 pages")).toBeTruthy();
  });

  it("puts the wrong password up for retyping, unless the person has moved on", async () => {
    vi.mocked(openPdf).mockRejectedValueOnce(new PdfPasswordError()).mockRejectedValueOnce(new PdfPasswordError(true)).mockRejectedValueOnce(new PdfPasswordError(true));
    render(<><PdfViewer data={data} label="a.pdf" /><button type="button">Elsewhere</button></>);
    const field = await screen.findByLabelText("PDF password") as HTMLInputElement;
    expect(document.activeElement).not.toBe(field);
    fireEvent.change(field, { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByRole("alert");
    // The focus moves in an effect, which can run after the message is on the page.
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4]);
    fireEvent.change(field, { target: { value: "no" } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await screen.findByRole("alert");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Elsewhere" }));
  });

  it("asks for a password, says when it is wrong, and opens the file with the right one", async () => {
    const opened = pages();
    vi.mocked(openPdf).mockRejectedValueOnce(new PdfPasswordError()).mockRejectedValueOnce(new PdfPasswordError(true)).mockResolvedValueOnce(opened);
    const { rerender } = render(<PdfViewer data={data} label="a.pdf" />);
    const field = await screen.findByLabelText("PDF password");
    expect(screen.queryByRole("alert")).toBeNull();
    const submit = (value: string) => { fireEvent.change(field, { target: { value } }); fireEvent.click(screen.getByRole("button", { name: /^Open/ })); };
    submit("nope");
    expect((await screen.findByRole("alert")).textContent).toBe("That password didn't open the file.");
    submit("right");
    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
    expect(vi.mocked(openPdf).mock.calls.map(([, password]) => password)).toEqual([undefined, "nope", "right"]);
    expect(screen.queryByLabelText("PDF password")).toBeNull();
    // Another file never gets the password typed for this one.
    vi.mocked(openPdf).mockResolvedValueOnce(pages());
    rerender(<PdfViewer data={new ArrayBuffer(16)} label="b.pdf" />);
    await waitFor(() => expect(openPdf).toHaveBeenCalledTimes(4));
    expect(vi.mocked(openPdf).mock.lastCall![1]).toBeUndefined();
  });

  it("names a damaged file", async () => {
    vi.mocked(openPdf).mockRejectedValueOnce(new Error("Invalid PDF structure"));
    render(<PdfViewer data={data} label="b.pdf" />);
    expect((await screen.findByRole("alert")).textContent).toBe("This PDF could not be shown. It may be damaged.");
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  });

  it("shows an error when a page can't be drawn", async () => {
    const opened = pages();
    opened.render.mockRejectedValueOnce(new Error("bad page"));
    vi.mocked(openPdf).mockResolvedValue(opened);
    render(<PdfViewer data={data} label="a.pdf" />);
    expect((await screen.findByRole("alert")).textContent).toBe("This PDF could not be shown. It may be damaged.");
  });

  it("does not treat a page replaced by the next one as an error", async () => {
    const opened = pages();
    opened.render.mockImplementation(async (number: number) => {
      if (number === 1) throw Object.assign(new Error("cancelled"), { name: "RenderingCancelledException" });
    });
    vi.mocked(openPdf).mockResolvedValue(opened);
    render(<PdfViewer data={data} label="a.pdf" />);
    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("releases the document when it goes away or the file changes, and never keeps one that arrived late", async () => {
    const first = pages();
    const second = pages();
    vi.mocked(openPdf).mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const { rerender, unmount } = render(<PdfViewer data={data} label="a.pdf" />);
    await screen.findByText("Page 1 of 3");
    rerender(<PdfViewer data={new ArrayBuffer(16)} label="b.pdf" />);
    await waitFor(() => expect(first.destroy).toHaveBeenCalledOnce());
    await screen.findByText("Page 1 of 3");
    unmount();
    expect(second.destroy).toHaveBeenCalledOnce();

    let finish!: (value: ReturnType<typeof pages>) => void;
    const late = pages();
    vi.mocked(openPdf).mockReturnValueOnce(new Promise((done) => { finish = done; }));
    render(<PdfViewer data={data} label="c.pdf" />);
    await waitFor(() => expect(openPdf).toHaveBeenCalledTimes(3));
    cleanup();
    await act(async () => finish(late));
    expect(late.destroy).toHaveBeenCalledOnce();
    expect(late.render).not.toHaveBeenCalled();
  });
});

describe("PdfViewer in the preview window", () => {
  const texts = ["Gear box", "Nothing here", "gear and GEAR"];
  function withText(items: string[]) {
    const opened = pages(items.length);
    opened.text.mockImplementation(async (number) => [{ str: items[number - 1], hasEOL: false }]);
    vi.mocked(openPdf).mockResolvedValue(opened);
    return opened;
  }
  const find = (query: string) => fireEvent.change(screen.getByLabelText("Find in PDF"), { target: { value: query } });
  const position = () => screen.getByRole("search").querySelector("[role=status]")!.textContent;

  it("searches every page and moves to each match in turn", async () => {
    withText(texts);
    render(<PdfViewer data={data} label="a.pdf" large />);
    await screen.findByText("Page 1 of 3");
    find("gear");
    await waitFor(() => expect(position()).toBe("1 of 3"));
    const field = screen.getByLabelText("Find in PDF");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(position()).toBe("2 of 3");
    expect(screen.getByText("Page 3 of 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(position()).toBe("1 of 3");
    expect(screen.getByText("Page 1 of 3")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(position()).toBe("3 of 3");
  });

  it("starts at the page being read, and says when nothing matches or there is no text", async () => {
    withText(texts);
    const { unmount } = render(<PdfViewer data={data} label="a.pdf" large />);
    await screen.findByText("Page 1 of 3");
    await waitFor(() => expect((screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    find("gear");
    await waitFor(() => expect(position()).toBe("2 of 3"));
    find("absent");
    await waitFor(() => expect(position()).toBe("No matches"));
    find(" ");
    expect(position()).toBe("");
    unmount();
    withText(["", " "]);
    render(<PdfViewer data={data} label="scan.pdf" large />);
    await screen.findByText("Page 1 of 2");
    find("gear");
    await waitFor(() => expect(position()).toBe("This PDF has no text to search"));
  });

  it("says when a page's text could not be read instead of counting it as searched", async () => {
    const opened = withText(texts);
    opened.text.mockImplementation(async (number) => { if (number === 2) throw new Error("bad page"); return [{ str: texts[number - 1], hasEOL: false }]; });
    render(<PdfViewer data={data} label="a.pdf" large />);
    await screen.findByText("Page 1 of 3");
    find("gear");
    await waitFor(() => expect(position()).toBe("1 of 3 · 1 page could not be read"));
  });

  it("focuses the search field with Cmd+F or Ctrl+F", async () => {
    withText(texts);
    render(<PdfViewer data={data} label="a.pdf" large />);
    await screen.findByText("Page 1 of 3");
    // The key listener is added in an effect, which can run after the text shows.
    await waitFor(() => expect(fireEvent.keyDown(window, { key: "f", ctrlKey: true })).toBe(false));
    expect(document.activeElement).toBe(screen.getByLabelText("Find in PDF"));
  });

  const place = { left: 0.1, top: 0.2, width: 0.3, height: 0.05 };
  it("follows links inside the file, and opens a web link only after its address was confirmed", async () => {
    const opened = pages();
    opened.links.mockImplementation(async (number) => number === 1 ? [{ ...place, target: { url: "https://example.com/spec" } }, { ...place, target: { page: 3 } }, { ...place, target: { page: 99 } }] : []);
    vi.mocked(openPdf).mockResolvedValue(opened);
    render(<PdfViewer data={data} label="a.pdf" large />);
    const web = await screen.findByRole("button", { name: "Web link: https://example.com/spec" });
    expect(web.style.left).toBe("10%");
    expect(screen.queryByRole("button", { name: "Go to page 99" })).toBeNull();
    fireEvent.click(web);
    expect(openWebLink).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Open web link" }).textContent).toContain("https://example.com/spec");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(openWebLink).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(web);
    fireEvent.click(web);
    fireEvent.click(screen.getByRole("button", { name: "Open in browser" }));
    expect(openWebLink).toHaveBeenCalledExactlyOnceWith("https://example.com/spec");
    fireEvent.click(screen.getByRole("button", { name: "Go to page 3" }));
    expect(screen.getByText("Page 3 of 3")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Web link/ })).toBeNull());
  });

  it("offers neither search, text nor links in the details panel", async () => {
    const opened = withText(texts);
    render(<PdfViewer data={data} label="a.pdf" />);
    await screen.findByText("Page 1 of 3");
    expect(screen.queryByRole("search")).toBeNull();
    expect(opened.textLayer).not.toHaveBeenCalled();
    expect(opened.links).not.toHaveBeenCalled();
  });
});

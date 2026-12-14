// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PdfViewer } from "./PdfViewer";
import { openPdf, PdfPasswordError } from "../pdfPages";

// jsdom has no canvas; pages are drawn by this stand-in.
vi.mock("../pdfPages", () => {
  class PdfPasswordError extends Error {}
  return { MAX_PDF_PAGES: 50, PdfPasswordError, openPdf: vi.fn() };
});

const pages = (count = 3) => ({ pageCount: count, render: vi.fn(async (_number: number, _canvas: HTMLCanvasElement, _width: number, _height: number) => {}), cancel: vi.fn(), destroy: vi.fn() });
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

  it("names a password-protected file and a damaged one", async () => {
    vi.mocked(openPdf).mockRejectedValueOnce(new PdfPasswordError());
    const { unmount } = render(<PdfViewer data={data} label="a.pdf" />);
    expect((await screen.findByRole("alert")).textContent).toBe("This PDF is password-protected, so it can't be previewed.");
    unmount();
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

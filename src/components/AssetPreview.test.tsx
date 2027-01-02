// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssetPreview, PreviewBody } from "./AssetPreview";
import { decodeModelMesh, encodeModelMesh } from "../modelMesh";
import { createModelScene } from "../modelScene";
import type { Asset, PreviewResult } from "../types";

// jsdom has no WebGL; the viewer draws through this stand-in.
vi.mock("../modelScene", () => ({ createModelScene: vi.fn(() => ({ reach: 1, setReach: vi.fn(), show: vi.fn(), onView: vi.fn(), direction: vi.fn((): [number, number, number] => [0, 0, 1]), resetView: vi.fn(), lookFrom: vi.fn(), turnTo: vi.fn(), measure: vi.fn(), resize: vi.fn(), dispose: vi.fn() })) }));
// jsdom has no canvas; PDF pages are drawn by this stand-in.
vi.mock("../pdfPages", () => {
  class PdfPasswordError extends Error {}
  return { MAX_PDF_PAGES: 50, PdfPasswordError, openPdf: vi.fn(async () => ({ pageCount: 3, text: vi.fn(async () => []), textLayer: vi.fn(async () => ({ elements: [] })), links: vi.fn(async () => []), render: vi.fn(async () => {}), cancel: vi.fn(), destroy: vi.fn() })) };
});

afterEach(cleanup);
const asset: Asset = { id: "path:readme.txt", name: "readme.txt", relativePath: "readme.txt", kind: "file", extension: "txt", modifiedAt: null, sizeBytes: 10, tags: [], status: "untagged" };
const text: PreviewResult = { kind: "text", content: "<script>not executed</script>", mimeType: "text/plain", truncated: true, message: null };

describe("AssetPreview", () => {
  it("renders text as plain content and identifies truncation", async () => {
    render(<AssetPreview asset={asset} libraryId="lib" disabled={false} load={vi.fn().mockResolvedValue(text)} />);
    expect(await screen.findByText(text.content!)).toBeTruthy();
    expect(screen.getByText("Showing first 64 KiB.")).toBeTruthy();
    expect(screen.getByLabelText("Asset preview").querySelector("script")).toBeNull();
  });
  it("says when only the first page of a picture is shown", async () => {
    const load = vi.fn(async (): Promise<PreviewResult> => ({ kind: "image", content: "data:image/png;base64,iVBORw0KGgo=", mimeType: "image/png", truncated: true, message: "Only the first page is shown." }));
    render(<AssetPreview asset={{ ...asset, name: "scan.tif", extension: "tif" }} libraryId="library-1" disabled={false} load={load} />);
    expect(await screen.findByRole("img")).toBeTruthy();
    expect(screen.getByText("Only the first page is shown.")).toBeTruthy();
  });

  it("renders a raster image", async () => {
    const image: PreviewResult = { kind: "image", content: "data:image/png;base64,iVBORw0KGgo=", mimeType: "image/png", truncated: false, message: null };
    render(<AssetPreview asset={{ ...asset, name: "photo.png" }} libraryId="lib" disabled={false} load={vi.fn().mockResolvedValue(image)} />);
    expect((await screen.findByRole<HTMLImageElement>("img", { name: "Preview of photo.png" })).src).toBe(image.content);
  });
  it("ignores late preview results after selecting another file", async () => {
    let resolve!: (value: PreviewResult) => void;
    const load = vi.fn().mockImplementationOnce(() => new Promise<PreviewResult>((done) => { resolve = done; })).mockResolvedValue({ ...text, content: "new preview", truncated: false });
    const { rerender } = render(<AssetPreview asset={asset} libraryId="lib" disabled={false} load={load} />);
    rerender(<AssetPreview asset={{ ...asset, id: "path:new.txt", name: "new.txt" }} libraryId="lib" disabled={false} load={load} />);
    expect(await screen.findByText("new preview")).toBeTruthy();
    await act(async () => resolve(text));
    expect(screen.queryByText(text.content!)).toBeNull();
    expect(screen.getByText("new preview")).toBeTruthy();
  });
  it("does not read missing files, folders or disabled previews", () => {
    const load = vi.fn();
    const { rerender } = render(<AssetPreview asset={{ ...asset, status: "missing" }} libraryId="lib" disabled={false} load={load} />);
    expect(screen.getByText("Missing file cannot be previewed.")).toBeTruthy();
    rerender(<AssetPreview asset={{ ...asset, kind: "folder" }} libraryId="lib" disabled={false} load={load} />);
    expect(screen.getByText(/Double-click this folder/)).toBeTruthy();
    rerender(<AssetPreview asset={asset} libraryId="lib" disabled={true} load={load} />);
    expect(load).not.toHaveBeenCalled();
  });
  it("shows an explicit preview error", async () => {
    render(<AssetPreview asset={asset} libraryId="lib" disabled={false} load={vi.fn().mockRejectedValue(new Error("missing"))} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Could not load preview"));
  });
  it("offers the larger preview only when it can be opened", () => {
    const onOpen = vi.fn();
    const { rerender } = render(<AssetPreview asset={asset} libraryId="lib" disabled={false} load={vi.fn().mockResolvedValue(text)} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: "Open larger preview" }));
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<AssetPreview asset={asset} libraryId="lib" disabled={false} load={vi.fn().mockResolvedValue(text)} />);
    expect(screen.queryByRole("button", { name: "Open larger preview" })).toBeNull();
  });
});

describe("AssetPreview for models", () => {
  const model: Asset = { ...asset, id: "path:dragon.3mf", name: "dragon.3mf", relativePath: "dragon.3mf", extension: "3mf", modifiedAt: "2026-12-01T00:00:00.000Z", sizeBytes: 900 };
  const mesh = decodeModelMesh(encodeModelMesh([0, 0, 0, 120, 0, 0, 0, 80, 45], [0, 1, 2]));

  it("reads models through the model loader and draws them, with their size", async () => {
    const load = vi.fn();
    const loadModel = vi.fn().mockResolvedValue(mesh);
    const onShown = vi.fn();
    render(<AssetPreview asset={model} libraryId="lib" disabled={false} load={load} loadModel={loadModel} onShown={onShown} />);
    expect(screen.getByRole("status").textContent).toBe("Loading model…");
    expect(await screen.findByText("120 × 80 × 45 mm")).toBeTruthy();
    expect(screen.getByText("1 triangle")).toBeTruthy();
    expect(screen.getByLabelText(/^3D view of dragon\.3mf/)).toBeTruthy();
    await waitFor(() => expect(onShown).toHaveBeenCalledWith("model"));
    expect(loadModel).toHaveBeenCalledWith(model);
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps a drawn model while an operation runs, and reloads only for a changed file", async () => {
    const loadModel = vi.fn().mockResolvedValue(mesh);
    const props = { libraryId: "lib", load: vi.fn(), loadModel };
    const { rerender } = render(<AssetPreview asset={model} disabled={false} {...props} />);
    expect(await screen.findByText("120 × 80 × 45 mm")).toBeTruthy();
    rerender(<AssetPreview asset={{ ...model }} disabled={true} {...props} />);
    expect(screen.getByText("120 × 80 × 45 mm")).toBeTruthy();
    expect(screen.queryByText("Preview unavailable while another operation is running.")).toBeNull();
    rerender(<AssetPreview asset={{ ...model }} disabled={false} {...props} />);
    expect(screen.getByText("120 × 80 × 45 mm")).toBeTruthy();
    expect(loadModel).toHaveBeenCalledTimes(1);
    rerender(<AssetPreview asset={{ ...model, sizeBytes: 901 }} disabled={false} {...props} />);
    await waitFor(() => expect(loadModel).toHaveBeenCalledTimes(2));
  });

  it("waits for an operation to end before reading a model it hasn't shown yet", async () => {
    const loadModel = vi.fn().mockResolvedValue(mesh);
    const { rerender } = render(<AssetPreview asset={model} libraryId="lib" disabled={true} load={vi.fn()} loadModel={loadModel} />);
    expect(screen.getByText("Preview unavailable while another operation is running.")).toBeTruthy();
    expect(loadModel).not.toHaveBeenCalled();
    rerender(<AssetPreview asset={model} libraryId="lib" disabled={false} load={vi.fn()} loadModel={loadModel} />);
    expect(await screen.findByText("120 × 80 × 45 mm")).toBeTruthy();
  });

  it("shows the native reason a model can't be previewed", async () => {
    const loadModel = vi.fn().mockRejectedValue({ message: "Model has more than 3,000,000 triangles, the preview limit.", path: null, details: null });
    render(<AssetPreview asset={model} libraryId="lib" disabled={false} load={vi.fn()} loadModel={loadModel} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Model has more than 3,000,000 triangles, the preview limit."));
  });

  it("says when the 3D view can't start", async () => {
    vi.mocked(createModelScene).mockImplementationOnce(() => { throw new Error("no WebGL"); });
    render(<AssetPreview asset={model} libraryId="lib" disabled={false} load={vi.fn()} loadModel={vi.fn().mockResolvedValue(mesh)} />);
    expect((await screen.findByRole("alert")).textContent).toBe("3D view isn't available on this computer.");
    expect((screen.getByRole("button", { name: "Reset view" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("resets the view and releases the 3D view when it goes away", async () => {
    const scene = { reach: 1, setReach: vi.fn(), show: vi.fn(), onView: vi.fn(), direction: vi.fn((): [number, number, number] => [0, 0, 1]), resetView: vi.fn(), lookFrom: vi.fn(), turnTo: vi.fn(), measure: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
    vi.mocked(createModelScene).mockReturnValueOnce(scene);
    const { unmount } = render(<AssetPreview asset={model} libraryId="lib" disabled={false} load={vi.fn()} loadModel={vi.fn().mockResolvedValue(mesh)} />);
    await waitFor(() => expect((screen.getByRole("button", { name: "Reset view" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(scene.resetView).toHaveBeenCalledOnce();
    unmount();
    expect(scene.dispose).toHaveBeenCalledOnce();
  });

  it("looks from a side, turns and measures in the large view only", async () => {
    const scene = { reach: 1, setReach: vi.fn(), show: vi.fn(), onView: vi.fn(), direction: vi.fn((): [number, number, number] => [0, 0, 1]), resetView: vi.fn(), lookFrom: vi.fn(), turnTo: vi.fn(), measure: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
    vi.mocked(createModelScene).mockReturnValue(scene);
    const props = { asset: model, libraryId: "lib", disabled: false, load: vi.fn(), loadModel: vi.fn().mockResolvedValue(mesh) };
    const { unmount } = render(<PreviewBody {...props} />);
    await waitFor(() => expect((screen.getByRole("button", { name: "Reset view" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "Measure" })).toBeNull();
    unmount();
    render(<PreviewBody {...props} large />);
    await waitFor(() => expect((screen.getByRole("button", { name: "Top" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Top" }));
    expect(scene.lookFrom).toHaveBeenCalledWith("top");
    fireEvent.click(screen.getByRole("button", { name: "Turn" }));
    expect(scene.turnTo).toHaveBeenCalledWith(1);
    expect(screen.getByText("120 × 45 × 80 mm")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Measure" }));
    expect(screen.getByText("Click two points on the model.")).toBeTruthy();
    const onPoints = scene.measure.mock.lastCall![0];
    act(() => onPoints([[0, 0, 0], [30, 40, 0]]));
    expect(screen.getByText("50 mm · X 30 · Y 40 · Z 0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Measure" }));
    expect(scene.measure).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText(/50 mm/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use on card" })).toBeNull();
    cleanup();
    // The card gets the turned model from where the view looks at it.
    const onUseOnCard = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("The picture could not be kept.");
    render(<PreviewBody {...props} large onUseOnCard={onUseOnCard} />);
    await waitFor(() => expect((screen.getByRole("button", { name: "Turn" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Turn" }));
    fireEvent.click(screen.getByRole("button", { name: "Use on card" }));
    expect(await screen.findByText("The card shows it from here now.")).toBeTruthy();
    expect(onUseOnCard).toHaveBeenCalledWith(model, mesh, [0, 0, 1, 1]);
    fireEvent.click(screen.getByRole("button", { name: "Use on card" }));
    expect(await screen.findByText("The picture could not be kept.")).toBeTruthy();
    vi.mocked(createModelScene).mockReset();
    vi.mocked(createModelScene).mockImplementation(() => scene);
  });
});

describe("PDF and document previews", () => {
  // jsdom has no layout; the viewer draws a page once its frame has a width.
  beforeEach(() => { Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 300 }); });
  afterEach(() => { delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth; });

  const pdf: Asset = { ...asset, id: "path:Spec.pdf", name: "Spec.pdf", relativePath: "Spec.pdf", extension: "pdf", modifiedAt: "2026-12-01T00:00:00Z", sizeBytes: 900 };
  const docx: Asset = { ...asset, id: "path:Brief.docx", name: "Brief.docx", relativePath: "Brief.docx", extension: "docx", modifiedAt: "2026-12-01T00:00:00Z", sizeBytes: 900 };
  const text = { kind: "text" as const, truncated: false, picturesLeftOut: 0, blocks: [{ style: "heading" as const, level: 1, text: "Quarterly report" }, { style: "paragraph" as const, level: 0, text: "Sales rose." }] };

  it("shows a PDF page with page controls and reports it shown", async () => {
    const onShown = vi.fn();
    const loadPdf = vi.fn().mockResolvedValue(new ArrayBuffer(8));
    render(<AssetPreview asset={pdf} libraryId="lib" disabled={false} load={vi.fn()} loadPdf={loadPdf} onShown={onShown} />);
    expect(screen.getByRole("status").textContent).toBe("Loading PDF…");
    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
    await waitFor(() => expect(onShown).toHaveBeenCalledWith("pdf"));
    expect(loadPdf).toHaveBeenCalledWith(pdf);
  });

  it("shows a document's text and reports it shown", async () => {
    const onShown = vi.fn();
    const loadDocument = vi.fn().mockResolvedValue(text);
    render(<AssetPreview asset={docx} libraryId="lib" disabled={false} load={vi.fn()} loadDocument={loadDocument} onShown={onShown} />);
    expect(screen.getByRole("status").textContent).toBe("Loading document…");
    expect(await screen.findByRole("heading", { name: "Quarterly report" })).toBeTruthy();
    expect(screen.getByText("Sales rose.")).toBeTruthy();
    await waitFor(() => expect(onShown).toHaveBeenCalledWith("document"));
    expect(loadDocument).toHaveBeenCalledWith(docx);
  });

  it("shows an older Word file like any other document", async () => {
    const onShown = vi.fn();
    const old = { ...docx, name: "Old.doc", relativePath: "Old.doc", extension: "doc" };
    render(<AssetPreview asset={old} libraryId="lib" disabled={false} load={vi.fn()} onShown={onShown} loadDocument={vi.fn().mockResolvedValue(text)} />);
    expect(await screen.findByText("Sales rose.")).toBeTruthy();
    await waitFor(() => expect(onShown).toHaveBeenCalledWith("document"));
  });

  it("shows the native reason a file can't be previewed", async () => {
    render(<AssetPreview asset={docx} libraryId="lib" disabled={false} load={vi.fn()} loadDocument={vi.fn().mockRejectedValue({ message: "This file is password-protected, so it can't be previewed.", path: null, details: null })} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This file is password-protected, so it can't be previewed."));
  });

  it("waits for an operation to end and reads a changed file again", async () => {
    const loadDocument = vi.fn().mockResolvedValue(text);
    const props = { libraryId: "lib", load: vi.fn(), loadDocument };
    const { rerender } = render(<AssetPreview asset={docx} disabled={true} {...props} />);
    expect(screen.getByText("Preview unavailable while another operation is running.")).toBeTruthy();
    expect(loadDocument).not.toHaveBeenCalled();
    rerender(<AssetPreview asset={docx} disabled={false} {...props} />);
    await screen.findByText("Quarterly report");
    // A shown document stays while an operation runs.
    rerender(<AssetPreview asset={docx} disabled={true} {...props} />);
    expect(screen.getByText("Quarterly report")).toBeTruthy();
    rerender(<AssetPreview asset={{ ...docx, sizeBytes: 901 }} disabled={false} {...props} />);
    await waitFor(() => expect(loadDocument).toHaveBeenCalledTimes(2));
  });

  it("uses the generic reader for these files when no loader is given", async () => {
    const load = vi.fn().mockResolvedValue({ kind: "unsupported", content: null, mimeType: null, truncated: false, message: "Preview unavailable for this file type" });
    render(<AssetPreview asset={pdf} libraryId="lib" disabled={false} load={load} />);
    expect(await screen.findByText("Preview unavailable for this file type")).toBeTruthy();
    expect(load).toHaveBeenCalledWith(pdf);
  });
});

describe("video previews", () => {
  const clip: Asset = { ...asset, id: "path:Clip.mp4", name: "Clip.mp4", relativePath: "Clip.mp4", extension: "mp4", modifiedAt: "2026-12-01T00:00:00Z", sizeBytes: 900 };
  const playable = { kind: "playable" as const, url: "tam-media://localhost/0123456789abcdef0123456789abcdef", mimeType: "video/mp4", sounds: [] };

  beforeEach(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: vi.fn() });
    Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: vi.fn() });
  });

  it("shows a player for a playable video and reports it shown once it has its length", async () => {
    const onShown = vi.fn();
    const loadVideo = vi.fn().mockResolvedValue(playable);
    render(<AssetPreview asset={clip} libraryId="lib" disabled={false} load={vi.fn()} loadVideo={loadVideo} onShown={onShown} />);
    expect(screen.getByRole("status").textContent).toBe("Preparing video…");
    const video = (await screen.findByLabelText("Video Clip.mp4")) as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(playable.url);
    expect(onShown).not.toHaveBeenCalled();
    Object.defineProperty(video, "duration", { configurable: true, value: 12 });
    fireEvent.loadedMetadata(video);
    expect(onShown).toHaveBeenCalledWith("video");
    expect(loadVideo).toHaveBeenCalledWith(clip);
  });

  it("gives a format that can't play its message and no player", async () => {
    const onShown = vi.fn();
    const old = { ...clip, name: "Old.mkv", relativePath: "Old.mkv", extension: "mkv" };
    render(<AssetPreview asset={old} libraryId="lib" disabled={false} load={vi.fn()} onShown={onShown} loadVideo={vi.fn().mockResolvedValue({ kind: "unsupported", message: "This video format (.mkv) can't be played here." })} />);
    expect(await screen.findByText("This video format (.mkv) can't be played here.")).toBeTruthy();
    expect(screen.queryByLabelText("Video Old.mkv")).toBeNull();
    expect(onShown).not.toHaveBeenCalled();
  });

  it("asks before reading a very large MKV and then plays it", async () => {
    const film = { ...clip, name: "Film.mkv", relativePath: "Film.mkv", extension: "mkv" };
    const loadVideo = vi.fn(async (_: Asset, readAll?: boolean) => readAll ? playable : { kind: "needsFullRead" as const, bytes: 5 * 1024 ** 3 });
    render(<AssetPreview asset={film} libraryId="lib" disabled={false} load={vi.fn()} loadVideo={loadVideo} />);
    expect((await screen.findByText(/has to read the whole file once/)).textContent).toContain("5");
    expect(loadVideo).toHaveBeenCalledExactlyOnceWith(film);
    fireEvent.click(screen.getByRole("button", { name: "Read and play" }));
    expect(screen.getByRole("status").textContent).toBe("Reading the whole video once…");
    expect(await screen.findByLabelText("Video Film.mkv")).toBeTruthy();
    expect(loadVideo).toHaveBeenLastCalledWith(film, true);
  });

  it("shows the native reason a video can't be prepared, waits for an operation, and reads a changed file again", async () => {
    const loadVideo = vi.fn().mockRejectedValueOnce({ message: "This file changed after the library was last read.", path: null, details: null }).mockResolvedValue(playable);
    const props = { libraryId: "lib", load: vi.fn(), loadVideo };
    const { rerender } = render(<AssetPreview asset={clip} disabled={true} {...props} />);
    expect(screen.getByText("Preview unavailable while another operation is running.")).toBeTruthy();
    expect(loadVideo).not.toHaveBeenCalled();
    rerender(<AssetPreview asset={clip} disabled={false} {...props} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This file changed after the library was last read."));
    rerender(<AssetPreview asset={{ ...clip, sizeBytes: 901 }} disabled={false} {...props} />);
    expect(await screen.findByLabelText("Video Clip.mp4")).toBeTruthy();
    expect(loadVideo).toHaveBeenCalledTimes(2);
  });

  it("uses the generic reader for a video when no loader is given", async () => {
    const load = vi.fn().mockResolvedValue({ kind: "unsupported", content: null, mimeType: null, truncated: false, message: "Preview unavailable for this file type" });
    render(<AssetPreview asset={clip} libraryId="lib" disabled={false} load={load} />);
    expect(await screen.findByText("Preview unavailable for this file type")).toBeTruthy();
  });
});

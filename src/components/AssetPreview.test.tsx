// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssetPreview } from "./AssetPreview";
import { decodeModelMesh, encodeModelMesh } from "../modelMesh";
import { createModelScene } from "../modelScene";
import type { Asset, PreviewResult } from "../types";

// jsdom has no WebGL; the viewer draws through this stand-in.
vi.mock("../modelScene", () => ({ createModelScene: vi.fn(() => ({ resetView: vi.fn(), resize: vi.fn(), dispose: vi.fn() })) }));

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
    const scene = { resetView: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
    vi.mocked(createModelScene).mockReturnValueOnce(scene);
    const { unmount } = render(<AssetPreview asset={model} libraryId="lib" disabled={false} load={vi.fn()} loadModel={vi.fn().mockResolvedValue(mesh)} />);
    await waitFor(() => expect((screen.getByRole("button", { name: "Reset view" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(scene.resetView).toHaveBeenCalledOnce();
    unmount();
    expect(scene.dispose).toHaveBeenCalledOnce();
  });
});

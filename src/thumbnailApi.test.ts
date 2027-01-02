import { beforeEach, describe, expect, it, vi } from "vitest";
import { createThumbnailApi, type ThumbnailApiOptions } from "./thumbnailApi";
import { ThumbnailStore } from "./thumbnails";
import type { Asset } from "./types";

const loadThumbnail = vi.hoisted(() => vi.fn());
const modelPicture = vi.hoisted(() => vi.fn(async () => "data:turned"));
vi.mock("./thumbnailLoaders", () => ({ loadThumbnail, modelPicture }));

const asset: Asset = { id: "path:a.png", name: "a.png", relativePath: "a.png", kind: "file", extension: "png", modifiedAt: "2026-12-27T00:00:00.000Z", sizeBytes: 5, tags: [], status: "ready" };
const file = { assetId: "path:a.png", sizeBytes: 5, modifiedAt: "2026-12-27T00:00:00.000Z" };
const flush = () => new Promise((done) => setTimeout(done, 0));

function setup(kept: string | null, live = () => true) {
  const client = { isDesktop: true, loadSavedThumbnail: vi.fn(async () => kept), saveThumbnail: vi.fn(async () => true) };
  const api = createThumbnailApi({ store: new ThumbnailStore(), client: client as unknown as ThumbnailApiOptions["client"], activeLibraryId: () => "lib", live });
  return { api, client, state: (of = asset) => api.get(api.keyFor(of) as string) };
}

describe("createThumbnailApi", () => {
  beforeEach(() => { loadThumbnail.mockReset(); loadThumbnail.mockResolvedValue("data:drawn"); });

  it("shows a kept picture during a scan and neither draws nor keeps one", async () => {
    const { api, client, state } = setup("data:kept", () => false);
    api.request(asset);
    await flush();
    expect(state()).toEqual({ status: "ready", url: "data:kept" });
    expect(client.loadSavedThumbnail).toHaveBeenCalledWith("lib", file);
    expect(loadThumbnail).not.toHaveBeenCalled();
    expect(client.saveThumbnail).not.toHaveBeenCalled();
  });

  it("draws a missing one and keeps it once, whether or not keeping works", async () => {
    const { api, client, state } = setup(null);
    client.saveThumbnail.mockRejectedValue(new Error("changed"));
    api.request(asset);
    await flush();
    expect(state()).toEqual({ status: "ready", url: "data:drawn" });
    expect(client.saveThumbnail).toHaveBeenCalledTimes(1);
    expect(client.saveThumbnail).toHaveBeenCalledWith("lib", file, "data:drawn");
  });

  it("keeps nothing for a file without a picture or one that wasn't finished", async () => {
    const { api, client } = setup(null);
    loadThumbnail.mockResolvedValueOnce(null);
    api.request(asset);
    await flush();
    loadThumbnail.mockImplementationOnce(async (_client, _library, _asset, _kind, onUnfinished: () => void) => { onUnfinished(); return "data:dark"; });
    api.request({ ...asset, id: "path:b.png" });
    await flush();
    expect(client.saveThumbnail).not.toHaveBeenCalled();
  });

  it("draws STL and photo cards while a STEP file is still being read", async () => {
    const { api, client, state } = setup(null);
    const named = (name: string): Asset => ({ ...asset, id: `path:${name}`, name, relativePath: name, extension: name.split(".").pop() as string });
    loadThumbnail.mockImplementation((_client, _library, of: Asset) => (of.name === "slow.step" ? new Promise(() => {}) : Promise.resolve("data:drawn")));
    const [slow, second, stl, photo] = ["slow.step", "second.stp", "part.stl", "a.png"].map(named);
    for (const one of [slow, second, stl, photo]) api.request(one);
    await flush();
    expect(state(slow)).toEqual({ status: "loading" });
    expect(state(second)).toEqual({ status: "loading" });
    expect(state(stl)).toEqual({ status: "ready", url: "data:drawn" });
    expect(state(photo)).toEqual({ status: "ready", url: "data:drawn" });
    expect(client.saveThumbnail).toHaveBeenCalledTimes(2);
  });

  it("neither looks for nor keeps a picture of a file whose time isn't known", async () => {
    const { api, client, state } = setup("data:kept");
    const unknown = { ...asset, modifiedAt: null };
    api.request(unknown);
    await flush();
    expect(state(unknown)).toEqual({ status: "ready", url: "data:drawn" });
    expect(client.loadSavedThumbnail).not.toHaveBeenCalled();
    expect(client.saveThumbnail).not.toHaveBeenCalled();
  });

  it("draws a model's card from a chosen view, keeps it under a new key, and changes nothing when that fails", async () => {
    const { api, client } = setup("data:kept");
    const model: Asset = { ...asset, id: "path:a.stl", name: "a.stl", relativePath: "a.stl", extension: "stl" };
    const mesh = {} as never;
    const usual = api.keyFor(model);
    client.saveThumbnail.mockResolvedValueOnce(false);
    expect(await api.useView(model, mesh, [0, 0, 1, 1])).toBe("The picture could not be kept.");
    expect(api.keyFor(model)).toBe(usual);
    expect(await api.useView(model, mesh, [0, 0, 1, 1])).toBeNull();
    expect(modelPicture).toHaveBeenLastCalledWith(mesh, [0, 0, 1, 1]);
    expect(client.saveThumbnail).toHaveBeenLastCalledWith("lib", { ...file, assetId: "path:a.stl" }, "data:turned");
    expect(api.keyFor(model)).not.toBe(usual);
    api.request(model);
    expect(await api.useView(model, mesh, null)).toBeNull();
    expect(api.keyFor(model)).toBe(usual);
    expect(await api.useView({ ...model, modifiedAt: null }, mesh, null)).toBe("The card of this file can't be changed.");
  });
});

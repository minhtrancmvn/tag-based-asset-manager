import { describe, expect, it, vi } from "vitest";
import { containRect, coverRect, loadThumbnail, type ThumbnailClient } from "./thumbnailLoaders";
import { THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH } from "./thumbnails";
import type { Asset } from "./types";

const asset: Asset = { id: "a", name: "a.png", relativePath: "a.png", kind: "file", extension: "png", modifiedAt: null, sizeBytes: 1, tags: [], status: "ready" };

function client(overrides: Partial<ThumbnailClient> = {}): ThumbnailClient {
  return {
    previewAsset: vi.fn(async () => ({ kind: "unsupported" as const, content: null, mimeType: null, truncated: false, message: "no" })),
    previewPdf: vi.fn(),
    previewModelThumbnail: vi.fn(),
    zipNames: vi.fn(),
    previewPrint: vi.fn(),
    previewModelFacts: vi.fn(),
    previewZipItem: vi.fn(async () => ({ kind: "unsupported" as const, content: null, mimeType: null, truncated: false, message: "no" })),
    previewZipModel: vi.fn(),
    prepareVideoThumbnail: vi.fn(async () => ({ kind: "unsupported" as const, message: "can't play" })),
    ...overrides,
  };
}

describe("coverRect", () => {
  it("crops the sides of a wide picture and the top and bottom of a tall one, centred, to the frame's ratio", () => {
    const frame = THUMBNAIL_WIDTH / THUMBNAIL_HEIGHT;
    const wide = coverRect(2000, 1000);
    expect(wide.sh).toBe(1000);
    expect(wide.sw / wide.sh).toBeCloseTo(frame);
    expect(wide.sx).toBeCloseTo((2000 - wide.sw) / 2);
    const tall = coverRect(900, 1400);
    expect(tall.sw).toBe(900);
    expect(tall.sw / tall.sh).toBeCloseTo(frame);
    expect(tall.sy).toBeCloseTo((1400 - tall.sh) / 2);
  });
  it("uses a picture that already has the frame's ratio whole", () => {
    expect(coverRect(800, 600)).toEqual({ sx: 0, sy: 0, sw: 800, sh: 600 });
  });
});

describe("containRect", () => {
  it("fits a picture inside the frame, centred, never larger than the frame", () => {
    const tall = containRect(100, 400);
    expect(tall.dh).toBe(THUMBNAIL_HEIGHT);
    expect(tall.dw).toBe(75);
    expect(tall.dx).toBe(Math.round((THUMBNAIL_WIDTH - 75) / 2));
    expect(tall.dy).toBe(0);
    const wide = containRect(4000, 100);
    expect(wide.dw).toBe(THUMBNAIL_WIDTH);
    expect(wide.dh).toBeGreaterThanOrEqual(1);
  });
});

describe("loadThumbnail", () => {
  it("gives no thumbnail for an image the preview refuses (too large or unreadable)", async () => {
    const c = client();
    await expect(loadThumbnail(c, "lib", asset, "image")).resolves.toBeNull();
    expect(c.previewAsset).toHaveBeenCalledWith("lib", "a");
  });
  it("gives no thumbnail for a video the webview can't play", async () => {
    const c = client();
    await expect(loadThumbnail(c, "lib", { ...asset, name: "a.mp4", extension: "mp4" }, "video")).resolves.toBeNull();
    expect(c.prepareVideoThumbnail).toHaveBeenCalledWith("lib", "a");
  });
  it("tries three files of a ZIP at most, and none of one that wasn't read", async () => {
    const zip = { ...asset, name: "a.zip", extension: "zip" };
    const named = (paths: string[] | null) => vi.fn(async () => [{ assetId: "a", paths, onlyInCloud: paths === null }]);
    const c = client({ zipNames: named(["x.stl", "b/1.png", "b/cover.jpg", "b/2.png"]) });
    vi.mocked(c.previewZipItem).mockRejectedValueOnce({ message: "damaged" });
    await expect(loadThumbnail(c, "lib", zip, "zip")).resolves.toBeNull();
    expect(vi.mocked(c.previewZipItem).mock.calls).toEqual(["b/cover.jpg", "b/1.png", "b/2.png"].map((inside) => ["lib", "a", inside, true]));
    expect(c.previewZipModel).not.toHaveBeenCalled();
    const cloud = client({ zipNames: named(null) });
    await expect(loadThumbnail(cloud, "lib", zip, "zip")).resolves.toBeNull();
    expect(cloud.previewZipItem).not.toHaveBeenCalled();
  });
  it("lets a native refusal through as a rejection, which the store turns into the icon", async () => {
    const c = client({ previewAsset: vi.fn().mockRejectedValue({ message: "Asset is unavailable" }) });
    await expect(loadThumbnail(c, "lib", asset, "image")).rejects.toBeTruthy();
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadThumbnail, type ThumbnailClient } from "./thumbnailLoaders";
import type { Asset } from "./types";

const asset: Asset = { id: "v", name: "a.mp4", relativePath: "a.mp4", kind: "file", extension: "mp4", modifiedAt: null, sizeBytes: 1, tags: [], status: "ready" };
const client = { prepareVideoThumbnail: vi.fn(async () => ({ kind: "playable" as const, url: "tam-media://localhost/t", mimeType: "video/mp4" })) } as unknown as ThumbnailClient;

/** What the next draws of the video give: the brightness of every pixel, the last one repeating. */
let frames: number[];
let draws: number;
/** Calls the callback the loader gave to `requestVideoFrameCallback`. */
let showFrame: (() => void) | undefined;
let video: HTMLVideoElement;

beforeEach(() => {
  vi.useFakeTimers();
  frames = [128];
  draws = 0;
  showFrame = undefined;
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    const element = create(tag);
    if (tag === "video") {
      video = element as HTMLVideoElement;
      Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 720 }, duration: { value: 6 } });
      video.load = () => {};
      Object.assign(video, { requestVideoFrameCallback: (callback: () => void) => { showFrame = callback; return 1; } });
    }
    if (tag === "canvas") {
      let shown = 0;
      Object.assign(element, {
        getContext: () => ({
          drawImage: () => { shown = frames[Math.min(draws, frames.length - 1)]!; draws += 1; },
          getImageData: () => ({ data: new Uint8ClampedArray([shown, shown, shown, 255, shown, shown, shown, 255]) }),
        }),
        toDataURL: () => `frame:${shown}`,
      });
    }
    return element;
  }) as typeof document.createElement);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

/** Starts a thumbnail and takes the video to the end of its seek. */
async function start() {
  let value: string | null | undefined;
  const result = loadThumbnail(client, "lib", asset, "video").then((url) => { value = url; });
  await vi.advanceTimersByTimeAsync(0);
  video.dispatchEvent(new Event("loadedmetadata"));
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(0);
  return { result, value: () => value };
}

describe("video thumbnails", () => {
  it("waits for the frame to be shown, since macOS ends the seek before there is one", async () => {
    const thumbnail = await start();
    expect(video.currentTime).toBe(1);
    expect(draws).toBe(0);
    showFrame!();
    await thumbnail.result;
    expect(thumbnail.value()).toBe("frame:128");
    expect(draws).toBe(1);
  });

  it("draws after a short wait when the web view never reports the frame (WebM on macOS)", async () => {
    const thumbnail = await start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(thumbnail.value()).toBe("frame:128");
  });

  it("draws again when the first picture is black", async () => {
    frames = [0, 128];
    const thumbnail = await start();
    showFrame!();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(thumbnail.value()).toBe("frame:128");
    expect(draws).toBe(2);
  });

  it("keeps a frame that stays black, after a few tries", async () => {
    frames = [0];
    const thumbnail = await start();
    showFrame!();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(thumbnail.value()).toBe("frame:0");
    expect(draws).toBeLessThanOrEqual(4);
  });
});

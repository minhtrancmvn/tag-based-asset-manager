// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadThumbnail, type ThumbnailClient } from "./thumbnailLoaders";
import type { Asset } from "./types";

const asset: Asset = { id: "v", name: "a.mp4", relativePath: "a.mp4", kind: "file", extension: "mp4", modifiedAt: null, sizeBytes: 1, tags: [], status: "ready" };
const client = { prepareVideoThumbnail: vi.fn(async () => ({ kind: "playable" as const, url: "tam-media://localhost/t", mimeType: "video/mp4", sounds: [] })) } as unknown as ThumbnailClient;

/** What the next draws of the video give: the brightness of every pixel, the last one repeating. */
let frames: number[];
let draws: number;
/** The part of the picture that has that brightness; the rest is black. */
let lit: number;
/** Calls the callback the loader gave to `requestVideoFrameCallback`. */
let showFrame: (() => void) | undefined;
let video: HTMLVideoElement;

beforeEach(() => {
  vi.useFakeTimers();
  frames = [128];
  draws = 0;
  lit = 1;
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
          getImageData: () => ({ data: new Uint8ClampedArray(400).map((_, index) => index % 4 === 3 ? 255 : index < 400 * lit ? shown : 0) }),
        }),
        toDataURL: () => `frame:${shown}`,
      });
    }
    return element;
  }) as typeof document.createElement);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

/** Starts a thumbnail and takes the video to the end of its first seek. */
async function start() {
  let value: string | null | undefined;
  const unfinished = vi.fn();
  const result = loadThumbnail(client, "lib", asset, "video", unfinished).then((url) => { value = url; });
  await vi.advanceTimersByTimeAsync(0);
  video.dispatchEvent(new Event("loadedmetadata"));
  await seeked();
  return { result, unfinished, value: () => value };
}

/** Ends the seek the loader is waiting for. */
async function seeked() {
  video.dispatchEvent(new Event("seeked"));
  await vi.advanceTimersByTimeAsync(0);
}

/** Shows the frame after a seek, and lets the loader draw it as often as it wants. */
async function shown() {
  showFrame!();
  await vi.advanceTimersByTimeAsync(450);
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

  it("looks at 10%, 25% and 50% of the video while the picture is dark", async () => {
    frames = [0, 0, 0, 20, 128];
    const thumbnail = await start();
    await shown();
    expect(video.currentTime).toBeCloseTo(0.6);
    await seeked();
    await shown();
    expect(video.currentTime).toBe(1.5);
    expect(thumbnail.value()).toBeUndefined();
    await seeked();
    await shown();
    expect(thumbnail.value()).toBe("frame:128");
  });

  it("doesn't look further when the first picture isn't dark", async () => {
    const thumbnail = await start();
    await shown();
    expect(thumbnail.value()).toBe("frame:128");
    expect(video.currentTime).toBe(1);
  });

  it("takes white titles on black as dark, and a night scene as it is", async () => {
    lit = 0.02;
    frames = [255, 128];
    const titles = await start();
    await shown();
    expect(titles.value()).toBeUndefined();
    lit = 0.2;
    await seeked();
    await shown();
    expect(titles.value()).toBe("frame:128");
  });

  it("shows the brightest picture when all are dark", async () => {
    lit = 0;
    frames = [10];
    const thumbnail = await start();
    await shown();
    lit = 0.03;
    frames = [200];
    await seeked();
    await shown();
    lit = 0.01;
    frames = [100];
    for (let place = 0; place < 2; place += 1) {
      await seeked();
      await shown();
    }
    expect(video.currentTime).toBe(3);
    expect(thumbnail.value()).toBe("frame:200");
  });

  it("shows a black picture when the whole video is black", async () => {
    frames = [0];
    const thumbnail = await start();
    await shown();
    for (let place = 0; place < 3; place += 1) {
      await seeked();
      await shown();
    }
    expect(thumbnail.value()).toBe("frame:0");
    expect(thumbnail.unfinished).not.toHaveBeenCalled();
  });

  it("shows the best picture so far when a later one takes too long", async () => {
    frames = [10];
    const thumbnail = await start();
    await shown();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(thumbnail.value()).toBe("frame:10");
    // Another try may get further, so this one isn't kept for the next start.
    expect(thumbnail.unfinished).toHaveBeenCalledTimes(1);
  });
});

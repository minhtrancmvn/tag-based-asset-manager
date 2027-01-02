import { describe, expect, it, vi } from "vitest";
import { ThumbnailStore, thumbnailKind, thumbnailLane, type ThumbnailJob } from "./thumbnails";

function file(name: string, extra: Partial<Parameters<typeof thumbnailKind>[0]> = {}) {
  return { kind: "file" as const, status: "ready" as const, name, extension: name.split(".").pop() ?? null, ...extra };
}

describe("thumbnailKind", () => {
  it("draws images, PDFs, playable videos and models", () => {
    expect(thumbnailKind(file("a.PNG"))).toBe("image");
    expect(thumbnailKind(file("a.svg"))).toBe("image");
    expect(thumbnailKind(file("a.pdf"))).toBe("pdf");
    for (const name of ["a.mp4", "a.m4v", "a.MOV", "a.webm", "a.mkv"]) expect(thumbnailKind(file(name))).toBe("video");
    expect(thumbnailKind(file("a.FCStd"))).toBe("design");
    for (const name of ["a.gcode", "a.BGCODE"]) expect(thumbnailKind(file(name))).toBe("print");
    for (const name of ["a.stl", "a.3mf", "a.obj", "a.step", "a.STP"]) expect(thumbnailKind(file(name))).toBe("model");
    expect(thumbnailKind(file("a.ZIP"))).toBe("zip");
    expect(thumbnailLane(file("a.zip"), "zip")).toBe("model");
  });

  it("leaves unplayable video, documents, text, folders and missing files with the icon", () => {
    for (const name of ["a.avi", "a.docx", "a.xlsx", "a.txt"]) {
      expect(thumbnailKind(file(name)), name).toBeNull();
    }
    expect(thumbnailKind({ ...file("Folder"), kind: "folder", extension: null })).toBeNull();
    expect(thumbnailKind(file("gone.png", { status: "missing" }))).toBeNull();
  });
});

describe("thumbnailLane", () => {
  it("keeps STEP files apart from the other models, whatever the case of the extension", () => {
    expect(thumbnailLane(file("a.step"), "model")).toBe("step");
    expect(thumbnailLane(file("A.STP"), "model")).toBe("step");
    expect(thumbnailLane({ name: "a.Step", extension: null }, "model")).toBe("step");
    expect(thumbnailLane(file("a.stl"), "model")).toBe("model");
    for (const kind of ["image", "pdf", "video"] as const) expect(thumbnailLane(file("a.png"), kind)).toBe("light");
  });
});

/** A job whose result the test settles by hand. */
function manualJob(key: string, lane: ThumbnailJob["lane"] = "light") {
  let resolve!: (value: string | null) => void;
  let reject!: (reason: unknown) => void;
  const load = vi.fn(() => new Promise<string | null>((done, fail) => { resolve = done; reject = fail; }));
  return { job: { key, lane, load } satisfies ThumbnailJob, load, resolve: (value: string | null) => resolve(value), reject: (reason: unknown) => reject(reason) };
}

const flush = () => new Promise((done) => setTimeout(done, 0));

describe("ThumbnailStore", () => {
  it("starts a request, reports loading, then the picture", async () => {
    const store = new ThumbnailStore();
    const a = manualJob("a");
    store.request(a.job);
    expect(store.get("a")).toEqual({ status: "loading" });
    a.resolve("data:image/png;base64,AA");
    await flush();
    expect(store.get("a")).toEqual({ status: "ready", url: "data:image/png;base64,AA" });
  });

  it("tells a subscriber when the state changes", async () => {
    const store = new ThumbnailStore();
    const listener = vi.fn();
    store.subscribe("a", listener);
    const a = manualJob("a");
    store.request(a.job);
    expect(listener).toHaveBeenCalledTimes(1);
    a.resolve("data:x");
    await flush();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("reads a file once however many cards ask for it", async () => {
    const store = new ThumbnailStore();
    const a = manualJob("a");
    store.request(a.job);
    store.request(a.job);
    a.resolve("data:x");
    await flush();
    store.request(a.job);
    expect(a.load).toHaveBeenCalledTimes(1);
  });

  it("runs three light jobs at a time and one model job at a time, in order", async () => {
    const store = new ThumbnailStore();
    const lights = [0, 1, 2, 3, 4].map((n) => manualJob(`l${n}`));
    const models = [0, 1].map((n) => manualJob(`m${n}`, "model"));
    for (const item of [...lights, ...models]) store.request(item.job);
    expect(lights.map((item) => item.load.mock.calls.length)).toEqual([1, 1, 1, 0, 0]);
    expect(models.map((item) => item.load.mock.calls.length)).toEqual([1, 0]);
    lights[0].resolve("data:0");
    models[0].resolve("data:m");
    await flush();
    expect(lights[3].load).toHaveBeenCalledTimes(1);
    expect(lights[4].load).not.toHaveBeenCalled();
    expect(models[1].load).toHaveBeenCalledTimes(1);
  });

  it("draws one STEP file at a time and lets nothing else wait for it", async () => {
    const store = new ThumbnailStore();
    const steps = [0, 1, 2].map((n) => manualJob(`s${n}`, "step"));
    const others = [manualJob("m", "model"), manualJob("l")];
    const release = [...steps, ...others].map((item) => store.request(item.job));
    expect(steps.map((item) => item.load.mock.calls.length)).toEqual([1, 0, 0]);
    for (const item of others) expect(item.load).toHaveBeenCalledTimes(1);
    // The second card scrolls away before its turn, so its file is never read.
    release[1]();
    steps[0].reject(new Error("too slow"));
    await flush();
    expect(store.get("s0")).toEqual({ status: "none" });
    expect(steps[1].load).not.toHaveBeenCalled();
    expect(steps[2].load).toHaveBeenCalledTimes(1);
  });

  it("never starts a request every card has let go of", async () => {
    const store = new ThumbnailStore({ lanes: { light: 1, model: 1 } });
    const first = manualJob("first");
    const second = manualJob("second");
    store.request(first.job);
    const release = store.request(second.job);
    release();
    expect(store.get("second")).toEqual({ status: "idle" });
    first.resolve("data:1");
    await flush();
    expect(second.load).not.toHaveBeenCalled();
    // And it can be asked for again later.
    store.request(second.job);
    expect(second.load).toHaveBeenCalledTimes(1);
  });

  it("lets a running read finish and keeps its picture after the card is gone", async () => {
    const store = new ThumbnailStore();
    const a = manualJob("a");
    const release = store.request(a.job);
    release();
    a.resolve("data:kept");
    await flush();
    expect(store.get("a")).toEqual({ status: "ready", url: "data:kept" });
  });

  it("keeps a request another card still wants when one card lets go", () => {
    const store = new ThumbnailStore({ lanes: { light: 0, model: 0 } });
    const a = manualJob("a");
    const releaseOne = store.request(a.job);
    store.request(a.job);
    releaseOne();
    releaseOne();
    expect(store.get("a")).toEqual({ status: "loading" });
  });

  it("gives a file with no thumbnail, or a failed read, the icon and does not try again", async () => {
    const store = new ThumbnailStore();
    const empty = manualJob("empty");
    const broken = manualJob("broken");
    store.request(empty.job);
    store.request(broken.job);
    empty.resolve(null);
    broken.reject(new Error("damaged"));
    await flush();
    expect(store.get("empty")).toEqual({ status: "none" });
    expect(store.get("broken")).toEqual({ status: "none" });
    store.request(empty.job);
    store.request(broken.job);
    expect(empty.load).toHaveBeenCalledTimes(1);
    expect(broken.load).toHaveBeenCalledTimes(1);
  });

  it("forgets the least recently shown pictures past its limit, but not one a card still wants", async () => {
    const store = new ThumbnailStore({ limit: 2, lanes: { light: 5, model: 1 } });
    const jobs = ["a", "b", "c", "d"].map((key) => manualJob(key));
    const release = jobs.map((item) => store.request(item.job));
    jobs.forEach((item, index) => item.resolve(`data:${index}`));
    await flush();
    // a and b were let go and are the oldest; c and d are still wanted, so they stay whatever the limit.
    release[0]();
    release[1]();
    const extra = manualJob("e");
    store.request(extra.job);
    extra.resolve("data:e");
    await flush();
    expect(store.get("a").status).toBe("idle");
    expect(store.get("b").status).toBe("idle");
    expect(store.get("c").status).toBe("ready");
    expect(store.get("d").status).toBe("ready");
    expect(store.get("e").status).toBe("ready");
  });

  it("clear forgets everything and ignores a read that finishes afterwards", async () => {
    const store = new ThumbnailStore();
    const a = manualJob("a");
    const listener = vi.fn();
    store.subscribe("a", listener);
    store.request(a.job);
    store.clear();
    expect(store.get("a")).toEqual({ status: "idle" });
    a.resolve("data:late");
    await flush();
    expect(store.get("a")).toEqual({ status: "idle" });
  });

  it("frees the lane for the next job even when a read fails", async () => {
    const store = new ThumbnailStore({ lanes: { light: 1, model: 1 } });
    const a = manualJob("a");
    const b = manualJob("b");
    store.request(a.job);
    store.request(b.job);
    a.reject(new Error("x"));
    await flush();
    expect(b.load).toHaveBeenCalledTimes(1);
  });

  describe("with a kept picture", () => {
    const kept = (value: string | null) => vi.fn(async () => value);

    it("shows it without reading the file, also while files can't be read", async () => {
      const store = new ThumbnailStore();
      const a = manualJob("a");
      store.request({ ...a.job, saved: kept("data:kept"), mayLoad: () => false });
      await flush();
      expect(store.get("a")).toEqual({ status: "ready", url: "data:kept" });
      expect(a.load).not.toHaveBeenCalled();
    });

    it("draws the picture when none was kept or looking failed", async () => {
      const store = new ThumbnailStore();
      const a = manualJob("a");
      const b = manualJob("b", "model");
      store.request({ ...a.job, saved: kept(null) });
      store.request({ ...b.job, saved: vi.fn(async () => { throw new Error("no"); }) });
      await flush();
      expect(store.get("a")).toEqual({ status: "loading" });
      a.resolve("data:a");
      b.resolve("data:b");
      await flush();
      expect(store.get("a")).toEqual({ status: "ready", url: "data:a" });
      expect(store.get("b")).toEqual({ status: "ready", url: "data:b" });
    });

    it("waits when files can't be read yet, and draws when asked again", async () => {
      const store = new ThumbnailStore();
      const a = manualJob("a");
      let may = false;
      const job = { ...a.job, saved: kept(null), mayLoad: () => may };
      const release = store.request(job);
      await flush();
      expect(store.get("a")).toEqual({ status: "idle" });
      expect(a.load).not.toHaveBeenCalled();
      may = true;
      release();
      store.request(job);
      await flush();
      expect(a.load).toHaveBeenCalledTimes(1);
    });

    it("doesn't draw for a card that is gone when nothing was kept", async () => {
      const store = new ThumbnailStore();
      const a = manualJob("a");
      store.request({ ...a.job, saved: kept(null) })();
      await flush();
      expect(a.load).not.toHaveBeenCalled();
      expect(store.get("a")).toEqual({ status: "idle" });
    });

    it("is shown while films and models are being drawn", async () => {
      const store = new ThumbnailStore({ lanes: { light: 1, model: 1 } });
      store.request(manualJob("film").job);
      store.request({ ...manualJob("a").job, saved: kept("data:kept") });
      await flush();
      expect(store.get("a").status).toBe("ready");
    });

    it("is dropped when it arrives after clear", async () => {
      const store = new ThumbnailStore();
      const a = manualJob("a");
      store.request({ ...a.job, saved: kept("data:late") });
      store.request({ ...manualJob("b").job, saved: kept(null) });
      store.clear();
      await flush();
      expect(store.get("a")).toEqual({ status: "idle" });
      expect(store.get("b")).toEqual({ status: "idle" });
    });
  });
});

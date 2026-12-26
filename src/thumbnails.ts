import type { Asset } from "./types";
import { previewKind } from "./previewKinds";

/** Which thumbnail reader draws this asset, or null when it gets the default icon. */
export type ThumbnailKind = "image" | "pdf" | "video" | "model";

/** Video types the webview can play, so the only ones that can give a frame. Mirrors `playable_mime` in media_stream.rs. */
const PLAYABLE_VIDEO = new Set(["mp4", "m4v", "mov", "webm", "mkv"]);
/** STEP is left out on purpose: its mesher runs in a helper process for up to 30 seconds per file. */
const STEP_EXTENSIONS = new Set(["step", "stp"]);

export function thumbnailKind(asset: Pick<Asset, "kind" | "status" | "extension" | "name">): ThumbnailKind | null {
  const kind = previewKind(asset);
  if (kind === "image" || kind === "pdf") return kind;
  const extension = (asset.extension ?? asset.name.split(".").pop() ?? "").toLowerCase();
  if (kind === "video") return PLAYABLE_VIDEO.has(extension) ? "video" : null;
  if (kind === "model") return STEP_EXTENSIONS.has(extension) ? null : "model";
  return null;
}

/** Longest thumbnail side in pixels. Cards show a 4:3 frame; this is twice the usual card for sharp high-density screens. */
export const THUMBNAIL_WIDTH = 400;
export const THUMBNAIL_HEIGHT = 300;

export type ThumbnailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; url: string }
  /** Nothing can be drawn for this file (unsupported, too large, damaged); the card keeps its icon. */
  | { status: "none" };

export const IDLE_THUMBNAIL: ThumbnailState = { status: "idle" };
const IDLE = IDLE_THUMBNAIL;
const LOADING: ThumbnailState = { status: "loading" };
const NONE: ThumbnailState = { status: "none" };

export type ThumbnailLane = "light" | "model";

export interface ThumbnailJob {
  /** Names the file and its scanned size and time, so a changed file asks again. */
  key: string;
  lane: ThumbnailLane;
  /** Resolves to a data URL, or null when this file has no thumbnail. A rejection also means no thumbnail. */
  load: () => Promise<string | null>;
}

interface Entry {
  state: ThumbnailState;
  /** Cards that currently want it. A job nobody wants and that hasn't started is dropped. */
  interest: number;
  listeners: Set<() => void>;
  job: ThumbnailJob | null;
  started: boolean;
}

export interface ThumbnailStoreOptions {
  /** Finished thumbnails kept; the least recently shown is forgotten first. */
  limit?: number;
  /** Jobs running at once per lane. */
  lanes?: Record<ThumbnailLane, number>;
}

/**
 * Draws thumbnails one small batch at a time and remembers them for the session, in memory only. A card asks for its
 * file when it is shown and lets go when it scrolls away; a request nobody wants any more never starts. Reading a
 * thumbnail never touches a library file by itself: `load` does that through the same checked native commands the
 * previews use.
 */
export class ThumbnailStore {
  private readonly entries = new Map<string, Entry>();
  private readonly queues: Record<ThumbnailLane, string[]> = { light: [], model: [] };
  private readonly running: Record<ThumbnailLane, number> = { light: 0, model: 0 };
  private readonly limit: number;
  private readonly lanes: Record<ThumbnailLane, number>;
  /** Raised by `clear`; a job that finishes under an older number is dropped. */
  private epoch = 0;

  constructor(options: ThumbnailStoreOptions = {}) {
    this.limit = options.limit ?? 400;
    this.lanes = options.lanes ?? { light: 3, model: 1 };
  }

  get(key: string): ThumbnailState {
    const entry = this.entries.get(key);
    if (!entry) return IDLE;
    if (entry.state.status === "ready") {
      // Most recently shown last, so the oldest is first in line to go.
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    return entry.state;
  }

  subscribe(key: string, listener: () => void): () => void {
    const entry = this.entryFor(key);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      this.prune(key);
    };
  }

  /** Wants this thumbnail. Returns the function that lets go of it. */
  request(job: ThumbnailJob): () => void {
    const entry = this.entryFor(job.key);
    entry.interest += 1;
    let released = false;
    if (entry.state.status === "idle") {
      entry.job = job;
      entry.started = false;
      this.setState(entry, LOADING);
      this.queues[job.lane].push(job.key);
      this.pump(job.lane);
    }
    return () => {
      if (released) return;
      released = true;
      entry.interest -= 1;
      if (entry.interest <= 0 && !entry.started && entry.state.status === "loading") {
        const queue = this.queues[job.lane];
        const index = queue.indexOf(job.key);
        if (index >= 0) queue.splice(index, 1);
        entry.job = null;
        this.setState(entry, IDLE);
      }
      this.prune(job.key);
    };
  }

  /** Forgets everything, for a library change. Jobs already running finish and are ignored. */
  clear(): void {
    this.epoch += 1;
    this.queues.light.length = 0;
    this.queues.model.length = 0;
    // Counts of running jobs stay: they really are still running and free their lane when they end.
    const old = [...this.entries.values()];
    this.entries.clear();
    for (const entry of old) {
      entry.state = IDLE;
      entry.job = null;
      for (const listener of [...entry.listeners]) listener();
    }
  }

  private entryFor(key: string): Entry {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { state: IDLE, interest: 0, listeners: new Set(), job: null, started: false };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private setState(entry: Entry, state: ThumbnailState): void {
    entry.state = state;
    for (const listener of [...entry.listeners]) listener();
  }

  /** Drops an entry nobody listens to, wants or has a result for. */
  private prune(key: string): void {
    const entry = this.entries.get(key);
    if (entry && entry.interest <= 0 && entry.listeners.size === 0 && entry.state.status === "idle") this.entries.delete(key);
  }

  private pump(lane: ThumbnailLane): void {
    while (this.running[lane] < this.lanes[lane] && this.queues[lane].length > 0) {
      const key = this.queues[lane].shift() as string;
      const entry = this.entries.get(key);
      const job = entry?.job;
      if (!entry || !job) continue;
      entry.started = true;
      this.running[lane] += 1;
      const epoch = this.epoch;
      void job.load().then(
        (url) => this.finish(lane, key, entry, epoch, url ? { status: "ready", url } : NONE),
        () => this.finish(lane, key, entry, epoch, NONE),
      );
    }
  }

  private finish(lane: ThumbnailLane, key: string, entry: Entry, epoch: number, state: ThumbnailState): void {
    this.running[lane] -= 1;
    if (epoch === this.epoch && this.entries.get(key) === entry) {
      entry.job = null;
      this.setState(entry, state);
      this.evict();
    }
    this.pump(lane);
  }

  private evict(): void {
    let ready = 0;
    for (const entry of this.entries.values()) if (entry.state.status === "ready") ready += 1;
    if (ready <= this.limit) return;
    for (const [key, entry] of this.entries) {
      if (ready <= this.limit) break;
      // Never forget one a card is showing right now.
      if (entry.state.status !== "ready" || entry.interest > 0) continue;
      this.entries.delete(key);
      entry.state = IDLE;
      for (const listener of [...entry.listeners]) listener();
      ready -= 1;
    }
  }
}

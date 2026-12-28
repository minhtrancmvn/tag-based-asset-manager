import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Asset } from "./types";
import { continueAt, filmOf, percentWatched, placeAt, type Film, type WatchPlace } from "./watchPlace";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn() }));

// Native reads and writes the same object (`watch_places.rs`).
const saved = JSON.parse(readFileSync(resolve("fixtures/watch-place.json"), "utf8")) as WatchPlace;
const film: Film = { libraryId: "one", sizeBytes: 5, modifiedAt: "2026-12-28T06:00:00.000Z" };

describe("which places count", () => {
  it.each([
    ["a clip", 200, 299, undefined],
    ["no known length", 200, Infinity, undefined],
    ["no length yet", 200, NaN, undefined],
    ["the first minute", 59, 1000, null],
    ["after a minute", 60, 1000, { at: 60, length: 1000 }],
    ["before the credits", 950, 1000, { at: 950, length: 1000 }],
    ["the credits", 951, 1000, null],
    ["the shortest film", 100, 300, { at: 100, length: 300 }],
  ])("%s", (_name, at, length, expected) => expect(placeAt(at, length)).toEqual(expected));

  it("continues a little earlier, and only a film of the same length", () => {
    expect(continueAt(saved, saved.length + 0.9)).toBe(saved.at - 5);
    expect(continueAt(saved, saved.length + 1.1)).toBeNull();
    expect(continueAt(saved, NaN)).toBeNull();
    expect(continueAt(null, 1000)).toBeNull();
  });
});

describe("what a card shows", () => {
  it.each([[370, 1000, 37], [60, 14400, 1], [950, 1000, 95], [100, 300, 33]])("%s of %s seconds is %s%%", (at, length, expected) => {
    expect(percentWatched({ at, length })).toBe(expected);
  });

  it("knows only films the player plays", () => {
    const row: Asset = { id: "a", name: "a.mkv", relativePath: "a.mkv", kind: "file", extension: "mkv", modifiedAt: film.modifiedAt, sizeBytes: 5, tags: [], status: "ready", metadataState: "valid" };
    expect(filmOf("one", row)).toEqual(film);
    expect(filmOf(null, row)).toBeNull();
    for (const other of [{ extension: "avi" }, { extension: "png" }, { status: "missing" }, { kind: "folder" }, { sizeBytes: null }, { modifiedAt: null }] as Partial<Asset>[]) expect(filmOf("one", { ...row, ...other })).toBeNull();
  });
});

describe("keeping places", () => {
  let store: typeof import("./watchPlace");
  const calls = (name: string) => vi.mocked(invoke).mock.calls.filter(([command]) => command === name).map(([, args]) => args);
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (command) => command === "load_watch_place" ? saved : undefined);
    store = await import("./watchPlace");
  });

  it("asks native once per film, and saves only changes, in order", async () => {
    expect(await store.loadPlace(film)).toEqual(saved);
    expect(await store.loadPlace({ ...film })).toEqual(saved);
    expect(calls("load_watch_place")).toEqual([film]);
    store.keepPlace(film, saved);
    store.keepPlace(film, { ...saved, at: 90 });
    store.keepPlace(film, null);
    store.keepPlace(film, null);
    await vi.waitFor(() => expect(calls("save_watch_place")).toEqual([{ ...film, place: { ...saved, at: 90 } }, { ...film, place: null }]));
    expect(await store.loadPlace(film)).toBeNull();
  });

  it("keeps a place noted before the saved one arrives", async () => {
    const loading = store.loadPlace(film);
    store.keepPlace(film, { at: 90, length: 1000 });
    expect(await loading).toEqual({ at: 90, length: 1000 });
  });

  it("asks once while the first answer is on its way", async () => {
    expect(await Promise.all([store.loadPlace(film), store.loadPlace({ ...film })])).toEqual([saved, saved]);
    expect(calls("load_watch_place")).toHaveLength(1);
  });

  it("tells listeners about places that appear, change and go, and about nothing else", async () => {
    const heard = vi.fn();
    const stop = store.subscribePlaces(heard);
    await store.loadPlace(film);
    expect(heard).toHaveBeenCalledTimes(1);
    store.keepPlace(film, saved);
    expect(heard).toHaveBeenCalledTimes(1);
    store.keepPlace(film, { ...saved, at: 90 });
    store.keepPlace(film, null);
    expect(heard).toHaveBeenCalledTimes(3);
    vi.mocked(invoke).mockResolvedValue(null);
    await store.loadPlace({ ...film, sizeBytes: 6 });
    expect(heard).toHaveBeenCalledTimes(3);
    stop();
    store.keepPlace(film, saved);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("forgets a film for good and tells the open players", async () => {
    await store.loadPlace(film);
    const player = { covered: vi.fn(), uncovered: vi.fn() };
    store.openPlayer(player, false);
    store.forgetPlace(film);
    expect(store.knownPlace(film)).toBeNull();
    expect(player.uncovered).toHaveBeenCalledWith(film);
    await vi.waitFor(() => expect(calls("save_watch_place")).toEqual([{ ...film, place: null }]));
  });

  it("goes on without a word when nothing can be read or written", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("no"));
    expect(await store.loadPlace(film)).toBeNull();
    store.keepPlace(film, { at: 90, length: 1000 });
    store.keepPlace(film, { at: 100, length: 1000 });
    await vi.waitFor(() => expect(calls("save_watch_place")).toHaveLength(2));
    expect(store.knownPlace(film)?.at).toBe(100);
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/card-views.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [string, string];
let store: typeof import("./cardViews");

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_card_views" ? saved : undefined);
  vi.resetModules();
  store = await import("./cardViews");
});

describe("views of models on their cards", () => {
  it("remembers a direction of length one, and nothing for the usual view", () => {
    expect(store.cardView([0, 0, 250], 0)).toEqual([0, 0, 1, 0]);
    expect(store.cardView([3, 4, 0], 2)).toEqual([0.6, 0.8, 0, 2]);
    expect(store.cardView([75.01, 55, 100], 0)).toBeNull();
    // The usual side of a turned model is a view of its own.
    expect(store.cardView([75, 55, 100], 1)).toEqual([0.549, 0.403, 0.732, 1]);
  });

  it("saves what the fixture shows, and tells when a view changed", async () => {
    const heard = vi.fn();
    store.subscribeCardViews(heard);
    expect(await store.setCardView(second, "a.stl", null)).toBeNull();
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("save_card_views", { views: { [first]: saved[first as keyof typeof saved] } });
    expect(await store.setCardView(second, "constructor", [0, 0, 1, 0])).toBeNull();
    expect([store.cardViewOf(second, "a.stl"), store.cardViewOf(second, "constructor"), store.cardViewOf(second, "toString"), store.cardViewOf("none", "a.stl")]).toEqual([null, [0, 0, 1, 0], null, null]);
    expect(heard).toHaveBeenCalled();
    vi.mocked(invoke).mockClear();
    expect(await store.setCardView(second, "never.stl", null)).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("follows a renamed model and a moved folder", async () => {
    await store.followCardViews(first, [{ from: "Models", to: "Old/Models" }, { from: "hook.3mf", to: "Wall/hook.3mf" }]);
    expect(store.cardViewOf(first, "Old/Models/Đèn lồng/lamp.stl")).toEqual([-0.6, 0.48, -0.64, 0]);
    expect(store.cardViewOf(first, "Wall/hook.3mf")).toEqual([0, 0, 1, 1]);
    expect(store.cardViewOf(first, "hook.3mf")).toBeNull();
  });
});

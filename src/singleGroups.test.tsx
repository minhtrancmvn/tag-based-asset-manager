// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/single-groups.json";
import type { Asset } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [string, string];
let store: typeof import("./singleGroups");
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_single_groups").map(([, args]) => (args as { groups: object }).groups);

afterEach(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_single_groups" ? saved : undefined);
  vi.resetModules();
  store = await import("./singleGroups");
});

const singles = ["status:", "size:"];

it("takes off the other tags of such a group, and only those", () => {
  const items = [{ tags: ["Status:Todo", "status", "color:red", "size:big"] }, { tags: ["status:failed", "status:printed"] }];
  expect(store.replacedTags(singles, items, ["status:printed"])).toEqual(["status:todo", "status:failed"]);
  expect(store.replacedTags(singles, items, ["color:blue", "status", ":x"])).toEqual([]);
  expect(store.replacedTags([], items, ["status:printed"])).toEqual([]);
});

it("keeps the last of several new tags of a group", () => {
  expect(store.oneOfEach(singles, ["status:todo", "a", "color:red", "color:blue", "status:printed", "size:big"])).toEqual(["a", "color:red", "color:blue", "status:printed", "size:big"]);
});

it("works for changes that differ by item", () => {
  const asset = { id: "a", tags: ["status:todo", "x"] } as Asset;
  expect(store.withReplaced(singles, [{ asset, addTags: ["status:failed", "status:printed"], removeTags: ["x"] }])).toEqual([{ asset, addTags: ["status:printed"], removeTags: ["x", "status:todo"] }]);
  expect(store.withReplaced(singles, [{ asset, addTags: ["y"], removeTags: [] }])).toEqual([{ asset, addTags: ["y"], removeTags: [] }]);
});

it("saves the choice for one library and follows a renamed group", async () => {
  const shown = renderHook(() => store.useSingleGroups(first)).result;
  await act(async () => {
    expect(await store.setSingleGroup(first, "status:", true)).toBeNull();
    await store.followGroupRename(first, { mode: "exact", source: "status", destination: "state" });
    await store.followGroupRename(first, { mode: "prefix", source: "other", destination: "state" });
  });
  expect(saves()).toEqual([]);
  await act(async () => { await store.followGroupRename(first, { mode: "prefix", source: "status", destination: "state" }); });
  expect(shown.current).toEqual(["màu:", "state:", "status:"]);
  await act(async () => { for (const group of shown.current.slice()) await store.setSingleGroup(first, group, false); });
  expect(saves().slice(-1)[0]).toEqual({ [second]: ["size:"] });
  expect(shown.current).toEqual([]);
});

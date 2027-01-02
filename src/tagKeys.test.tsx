// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/tag-keys.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [string, string];
let store: typeof import("./tagKeys");
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_tag_keys").map(([, args]) => (args as { keys: object }).keys);

afterEach(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_tag_keys" ? saved : undefined);
  vi.resetModules();
  store = await import("./tagKeys");
});

it("gives a tag one key and a key one tag", async () => {
  const shown = renderHook(() => store.useTagKeys(first)).result;
  await act(async () => { await store.setTagKey(first, "Status:Printed", "1"); });
  expect(saves()).toEqual([]);
  expect(store.keyOfTag(shown.current, " Status:Printed")).toBe("1");
  await act(async () => { await store.setTagKey(first, "status:printed", "2"); });
  expect(shown.current).toEqual({ 2: "status:printed" });
  await act(async () => { await store.setTagKey(first, "status:printed", null); await store.setTagKey(first, "other", null); });
  expect(shown.current).toEqual({});
  expect(saves().slice(-1)[0]).toEqual({ [second]: { 9: "favorite" } });
});

it("follows a renamed tag or group, also when two tags become one", async () => {
  const shown = renderHook(() => store.useTagKeys(first)).result;
  await act(async () => { await store.followKeyRename(first, { mode: "exact", source: "status", destination: "x" }); });
  expect(saves()).toEqual([]);
  await act(async () => { await store.followKeyRename(first, { mode: "prefix", source: "status", destination: "state" }); });
  expect(shown.current).toEqual({ 1: "state:printed", 2: "màu:đỏ" });
  await act(async () => { await store.followKeyRename(first, { mode: "exact", source: "màu:đỏ", destination: "State:Printed" }); });
  expect(shown.current).toEqual({ 1: "state:printed" });
});

it("takes a tag off only when all items have it", () => {
  expect(store.keyTakesOff([{ tags: ["A", "b"] }, { tags: [" a"] }], "a")).toBe(true);
  expect(store.keyTakesOff([{ tags: ["a"] }, { tags: [] }], "a")).toBe(false);
});

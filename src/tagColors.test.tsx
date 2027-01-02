// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/tag-colors.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [string, string];
let store: typeof import("./tagColors");
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_tag_colors").map(([, args]) => (args as { colors: Record<string, object> }).colors);
const start = async () => { vi.resetModules(); store = await import("./tagColors"); };
const shown = (id: string | null = first) => renderHook(() => store.useTagColors(id)).result;

afterEach(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_tag_colors" ? saved : undefined);
  await start();
});

it("colors a tag as chosen, else as its group, whatever its case", () => {
  const colors = { "status:": "gray", "status:printed": "green", later: "ultraviolet" };
  const of = (tag: string) => store.colorOf(colors, tag);
  expect([of(" Status:Printed "), of("status:todo"), of("status"), of("plain"), of("later"), of("constructor"), of("toString:x")]).toEqual(["green", "gray", null, null, null, null, null]);
  expect(store.groupColor(colors, "status:printed")).toBe("gray");
});

it("sets, replaces and removes colors, and keeps those of other libraries", async () => {
  const result = shown();
  await act(async () => {
    expect(await store.setTagColor(first, "gấu", "pink")).toBeNull();
    expect(await store.setTagColor(first, "new", null)).toBeNull();
  });
  expect(saves()).toEqual([]);
  await act(async () => {
    await store.setTagColor(first, "gấu", "blue");
    await store.setTagColor(first, "status:", null);
    await store.setTagColor(second, "favorite", null);
  });
  expect(result.current).toEqual({ "status:printed": "green", "gấu": "blue" });
  expect(saves().slice(-1)[0]).toEqual({ [first]: { "status:printed": "green", "gấu": "blue" } });
  expect(shown(null).current).toEqual({});
});

it("gives renamed tags the color of the old ones, which keep theirs for Undo", async () => {
  const result = shown();
  await act(async () => { await store.followTagRename(first, { mode: "exact", source: "gấu", destination: "animal:bear" }); });
  expect(result.current).toEqual({ ...saved[first as keyof typeof saved], "animal:bear": "pink" });
  await act(async () => {
    await store.setTagColor(first, "state:printed", "red");
    await store.followTagRename(first, { mode: "prefix", source: "status", destination: "state" });
  });
  expect(result.current).toMatchObject({ "status:": "gray", "state:": "gray", "state:printed": "red" });
  const count = saves().length;
  await act(async () => { await store.followTagRename(first, { mode: "exact", source: "other", destination: "else" }); });
  expect(saves()).toHaveLength(count);
});

it("forgets removed libraries, and never saves over a file it could not read", async () => {
  const result = shown();
  await act(async () => { await store.keepTagColorsOf([second]); });
  expect(result.current).toEqual({});
  vi.clearAllMocks();
  vi.mocked(invoke).mockRejectedValue("The tag colors could not be read");
  await start();
  expect(await store.setTagColor(first, "a", "red")).toBe("The tag colors could not be read");
  expect(saves()).toEqual([]);
});

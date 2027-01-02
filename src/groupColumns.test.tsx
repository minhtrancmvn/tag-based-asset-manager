// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/group-columns.json";
import type { Asset } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [string, string];
let store: typeof import("./groupColumns");
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_group_columns").map(([, args]) => (args as { groups: object }).groups);

afterEach(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_group_columns" ? saved : undefined);
  vi.resetModules();
  store = await import("./groupColumns");
});

const item = (name: string, tags: string[], kind = "file") => ({ name, tags, kind }) as Asset;

it("reads the values of a group in order, each once", () => {
  expect(store.groupValues({ tags: ["Status:Printed", "status:failed", "status:printed", "status:", "statusx:no", "red"] }, "status:")).toEqual(["failed", "printed"]);
});

it("sorts by a group with folders first and items without a value last, whichever way", () => {
  const items = [item("none", []), item("b", ["size:10"]), item("z", ["size:9"]), item("a", ["size:10"]), item("folder", ["size:99"], "folder"), item("empty", [], "folder")];
  const names = (direction: "asc" | "desc") => store.sortByGroup(items, "size:", direction).map(({ name }) => name);
  expect(names("asc")).toEqual(["folder", "empty", "z", "a", "b", "none"]);
  expect(names("desc")).toEqual(["folder", "empty", "a", "b", "z", "none"]);
});

it("keeps the order of choice, a limit, and the column of a renamed group", async () => {
  const shown = renderHook(() => store.useGroupColumns(first)).result;
  await act(async () => { for (const group of ["a:", "b:", "c:", "status:"]) expect(await store.setGroupColumn(first, group, true)).toBeNull(); });
  expect(shown.current).toEqual(["status:", "màu:", "a:", "b:"]);
  await act(async () => {
    await store.followColumnRename(first, { mode: "exact", source: "a", destination: "x" });
    await store.followColumnRename(first, { mode: "prefix", source: "A", destination: "status" });
  });
  expect(shown.current).toEqual(["status:", "màu:", "b:"]);
  await act(async () => { for (const group of shown.current.slice()) await store.setGroupColumn(first, group, false); });
  expect(saves().slice(-1)[0]).toEqual({ [second]: ["size:"] });
});

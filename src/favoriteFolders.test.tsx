// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/favorite-folders.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [keyof typeof saved, keyof typeof saved];
let store: typeof import("./favoriteFolders");
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_favorite_folders").map(([, args]) => (args as { folders: object }).folders);
const start = async () => { vi.resetModules(); store = await import("./favoriteFolders"); };
const shown = (id: string | null = first) => renderHook(() => store.useFavorites(id)).result;

afterEach(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_favorite_folders" ? saved : undefined);
  await start();
});

it("adds, removes and sorts, one change after the other", async () => {
  const result = shown();
  await act(async () => {
    void store.setFavorite(first, "Archive", true);
    void store.setFavorite(first, "Archive", true);
    expect(await store.setFavorite(first, "To print", false)).toBeNull();
  });
  expect(result.current).toEqual(["Archive", "Models/Đèn lồng"]);
  expect(saves()).toEqual([
    { ...saved, [first]: ["Archive", "Models/Đèn lồng", "To print"] },
    { ...saved, [first]: ["Archive", "Models/Đèn lồng"] },
  ]);
  expect(shown(null).current).toEqual([]);
});

it("follows a renamed folder and everything in it, and forgets removed libraries", async () => {
  const result = shown();
  await act(async () => { await store.followFavorites(first, [{ from: "Other", to: "Else" }]); });
  expect(saves()).toEqual([]);
  await act(async () => { await store.followFavorites(first, [{ from: "Models", to: "Prints" }]); });
  expect(result.current).toEqual(["Prints/Đèn lồng", "To print"]);
  await act(async () => { await store.setFavorite(second, "Clips", false); });
  expect(saves().slice(-1)[0]).toEqual({ [first]: ["Prints/Đèn lồng", "To print"] });
  await act(async () => { await store.keepFavoritesOf([second]); });
  expect(result.current).toEqual([]);
});

it("shows only what was saved, and never saves over a file it could not read", async () => {
  const result = shown();
  vi.mocked(invoke).mockRejectedValueOnce("The disk is full");
  await act(async () => { expect(await store.setFavorite(first, "New", true)).toBe("The disk is full"); });
  expect(result.current).toEqual(saved[first]);
  vi.clearAllMocks();
  vi.mocked(invoke).mockRejectedValue("The favorite folders could not be read");
  await start();
  expect(await store.setFavorite(first, "New", true)).toBe("The favorite folders could not be read");
  expect(saves()).toEqual([]);
});

it("names the folder around those that share a name", () => {
  expect(store.favoriteLabels(["Dragon/STL", "STL", "Fox/STL", "Archive"])).toEqual([
    { path: "Archive", name: "Archive", within: "" },
    { path: "Dragon/STL", name: "STL", within: "Dragon" },
    { path: "Fox/STL", name: "STL", within: "Fox" },
    { path: "STL", name: "STL", within: "library folder" },
  ]);
});

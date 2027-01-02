import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import sample from "../fixtures/backup-looks.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

let looks: typeof import("./backupLooks");
const saved = (command: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === command).map(([, args]) => args);
const files = { load_tag_colors: { l: { favorite: "red" } }, load_favorite_folders: { l: ["Old"] }, load_single_groups: { l: ["size:"] } } as Record<string, unknown>;

beforeEach(async () => {
  vi.resetModules();
  vi.mocked(invoke).mockReset().mockImplementation(async (command) => files[command]);
  looks = await import("./backupLooks");
});

it("compares a backup as native hands it over", () => {
  const plan = looks.planLooks(sample, { "gấu": "pink" }, [], [], (folder) => folder === "sub");
  expect(plan).toEqual({
    newColors: [{ tag: "status:", before: null, after: "blue" }], differing: [{ tag: "gấu", before: "pink", after: "red" }],
    newFavorites: ["sub"], newGroups: ["status:"], upToDate: 0, unknownColors: [], absentFolders: ["Models/Đèn lồng"],
  });
  expect(looks.looksChange(plan, false).colors).toHaveLength(1);
  expect(looks.looksChange(plan, true).colors).toHaveLength(2);
});

it("leaves out what it can't use, and takes tags as they are stored", () => {
  const plan = looks.planLooks({ tagColors: { " Favorite ": "red", constructor: "blue", later: "ultraviolet" }, favoriteFolders: ["Old", "Old", ""], singleGroups: [" Status:", "size:", "size:", "plain", ":", "a:b"] }, { favorite: "red" }, ["Old"], ["size:"], () => true);
  expect(plan).toEqual({ newColors: [{ tag: "constructor", before: null, after: "blue" }], differing: [], newFavorites: [], newGroups: ["status:"], upToDate: 3, unknownColors: ["later"], absentFolders: [""] });
});

it("saves each kind once and takes back only what is still as imported", async () => {
  const change = { colors: [{ tag: "favorite", before: "red", after: "green" }, { tag: "new", before: null, after: "blue" }], folders: ["Models", "Old"], groups: ["size:", "status:"] };
  expect(await looks.saveLooks("l", change)).toEqual({ colors: 2, folders: 1, groups: 1, left: false, error: null });
  expect(saved("save_tag_colors")).toEqual([{ colors: { l: { favorite: "green", new: "blue" } } }]);
  expect(saved("save_favorite_folders")).toEqual([{ folders: { l: ["Models", "Old"] } }]);
  expect(saved("save_single_groups")).toEqual([{ groups: { l: ["size:", "status:"] } }]);
  const { setTagColor } = await import("./tagColors");
  await setTagColor("l", "new", "gray");
  expect(await looks.saveLooks("l", { ...change, folders: ["Models"], groups: ["status:"] }, true)).toEqual({ colors: 1, folders: 1, groups: 1, left: false, error: null });
  expect(saved("save_tag_colors").slice(-1)[0]).toEqual({ colors: { l: { new: "gray", favorite: "red" } } });
  expect(saved("save_favorite_folders").slice(-1)[0]).toEqual({ folders: { l: ["Old"] } });
  expect(saved("save_single_groups").slice(-1)[0]).toEqual({ groups: { l: ["size:"] } });
});

it("says which save failed and counts only the others", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => { if (command === "save_favorite_folders") throw "The disk is full"; return files[command]; });
  expect(await looks.saveLooks("l", { colors: [{ tag: "a", before: null, after: "red" }], folders: ["Models"], groups: ["status:"] })).toEqual({ colors: 1, folders: 0, groups: 1, left: true, error: "The disk is full" });
});

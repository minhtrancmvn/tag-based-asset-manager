import { beforeEach, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/last-folders.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [keyof typeof saved, keyof typeof saved];
let folders: typeof import("./lastFolders");
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_last_folders").map(([, args]) => (args as { folders: object }).folders);
const start = async () => { vi.resetModules(); folders = await import("./lastFolders"); };

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_last_folders" ? saved : undefined);
  await start();
});

it("gives what was saved, and saves only changes, in order", async () => {
  expect(await folders.lastFolder(first)).toBe(saved[first]);
  expect(await folders.lastFolder("new")).toBe("");
  folders.rememberFolder(first, saved[first]);
  folders.rememberFolder(first, "Other");
  folders.rememberFolder(second, "");
  await vi.waitFor(() => expect(saves()).toEqual([{ ...saved, [first]: "Other" }, { [first]: "Other" }]));
});

it("forgets removed libraries", async () => {
  folders.keepFoldersOf([first, second, "another"]);
  folders.keepFoldersOf([second]);
  await vi.waitFor(() => expect(saves()).toEqual([{ [second]: saved[second] }]));
});

it("goes on without a word when nothing can be read or written, and does nothing in a browser", async () => {
  vi.mocked(invoke).mockRejectedValue(new Error("no"));
  await start();
  folders.rememberFolder("new", "a");
  await vi.waitFor(() => expect(saves()).toHaveLength(1));
  expect(await folders.lastFolder("new")).toBe("a");
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(false);
  await start();
  folders.rememberFolder("new", "a");
  expect(await folders.lastFolder("new")).toBe("a");
  expect(invoke).not.toHaveBeenCalled();
});

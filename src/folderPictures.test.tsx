// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import saved from "../fixtures/folder-pictures.json";
import { folderIndex } from "./folderBrowse";
import type { Asset } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));

const [first, second] = Object.keys(saved) as [string, string];
let store: typeof import("./folderPictures");

afterEach(cleanup);
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => command === "load_folder_pictures" ? saved : undefined);
  vi.resetModules();
  store = await import("./folderPictures");
});

const item = (relativePath: string, kind: Asset["kind"] = "file") => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind, extension: kind === "file" ? relativePath.split(".").pop()! : null, status: "ready", tags: [] }) as unknown as Asset;

describe("the chosen pictures", () => {
  it("keeps one for each folder, and saves what the fixture shows", async () => {
    const shown = renderHook(() => store.useFolderPictures(second)).result;
    await act(async () => { expect(await store.setFolderPicture(second, "Clips/b.png", true)).toBeNull(); });
    expect(shown.current).toEqual(["Clips/b.png"]);
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("save_folder_pictures", { pictures: { [first]: saved[first as keyof typeof saved], [second]: ["Clips/b.png"] } });
    await act(async () => { await store.setFolderPicture(second, "Other/a.png", true); await store.setFolderPicture(second, "Clips/b.png", false); });
    expect(shown.current).toEqual(["Other/a.png"]);
    expect(store.picturesByFolder(shown.current)).toEqual(new Map([["Other", "Other/a.png"]]));
  });

  it("follows a new name and a moved folder, not a file that left its folder", async () => {
    const shown = renderHook(() => store.useFolderPictures(first)).result;
    const follow = (from: string, to: string) => act(async () => { await store.followFolderPictures(first, [{ from, to }]); });
    await follow("Models", "Old/Models");
    await follow("cover.png", "front.png");
    expect(shown.current).toEqual(["Old/Models/\u0110\u00e8n l\u1ed3ng/photo.jpg", "front.png"]);
    await follow("front.png", "Old/front.png");
    expect(shown.current).toEqual(["Old/Models/\u0110\u00e8n l\u1ed3ng/photo.jpg"]);
  });
});

describe("what a folder shows", () => {
  const show = (folder: string, paths: string[], chosen: string[] = []) => {
    const folders = new Set(paths.flatMap((path) => path.split("/").slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join("/"))));
    const assets = [...[...folders].map((path) => item(path, "folder")), ...paths.map((path) => item(path))];
    return store.picturesOfFolder(item(folder, "folder"), folderIndex(assets), store.picturesByFolder(chosen)).map(({ relativePath }) => relativePath);
  };

  it("takes the first four by name, and nothing for a file or a folder without pictures", () => {
    expect(show("F", ["F/img10.png", "F/img2.png", "F/img1.png", "F/a.txt", "F/b.zip"])).toEqual(["F/img1.png", "F/img2.png", "F/img10.png"]);
    expect(show("F", Array.from({ length: 9 }, (_, index) => `F/p${index}.png`))).toHaveLength(4);
    expect(show("F", ["F/a.txt"])).toEqual([]);
    expect(store.picturesOfFolder(item("a.png"), new Map(), new Map())).toEqual([]);
  });

  it("looks into the subfolders in turn only when the folder itself has none", () => {
    const model = ["M/readme.txt", "M/files/a.stl", "M/files/b.stl", "M/files/c.stl", "M/files/d.stl", "M/images/photo.jpg"];
    expect(show("M", model)).toEqual(["M/files/a.stl", "M/images/photo.jpg", "M/files/b.stl", "M/files/c.stl"]);
    expect(show("M", [...model, "M/own.png"])).toEqual(["M/own.png"]);
    expect(show("M", ["M/1/2/3/a.png"])).toEqual(["M/1/2/3/a.png"]);
    expect(show("M", ["M/1/2/3/4/a.png"])).toEqual([]);
  });

  it("shows only the chosen one, also for the folder above, and the usual ones once it is gone", () => {
    const model = ["M/files/a.stl", "M/images/photo.jpg", "M/images/other.jpg"];
    expect(show("M/images", model, ["M/images/photo.jpg"])).toEqual(["M/images/photo.jpg"]);
    expect(show("M", model, ["M/images/photo.jpg"])).toEqual(["M/images/photo.jpg"]);
    expect(show("M/images", model, ["M/images/gone.jpg"])).toEqual(["M/images/other.jpg", "M/images/photo.jpg"]);
  });
});

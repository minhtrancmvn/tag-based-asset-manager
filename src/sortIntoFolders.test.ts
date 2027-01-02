import { describe, expect, it } from "vitest";
import { folderCount, folderNameFor, groupsToSortBy, joinResults, NOTHING_MOVED, notRun, planSort, sortNotice } from "./sortIntoFolders";
import type { Asset } from "./types";

const row = (relativePath: string, tags: string[] = [], more: Partial<Asset> = {}) => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop(), relativePath, kind: "file", extension: relativePath.split(".").pop(), status: "ok", metadataState: "valid", tags, ...more }) as unknown as Asset;
const folder = (relativePath: string, tags: string[] = []) => row(relativePath, tags, { kind: "folder", extension: null });

const cat = row("In/cat.stl", ["category:Toys", "status:new"]);
const vase = row("In/vase.stl", ["category:home"]);
const both = row("In/both.stl", ["category:home", "category:toys"]);
const plain = row("In/plain.stl", ["red"]);
const plan = (targets: Asset[], siblings = targets, names = new Map<string, string>(), inside: Record<string, Asset[]> = {}) => planSort(targets, "category:", names, siblings, (item) => inside[item.relativePath] ?? [], () => null);
const lines = (found: ReturnType<typeof plan>) => found.steps.map(({ name, folder: there, items, problem }) => `${name}${there ? " (there)" : ""}: ${items.map((item) => item.name).join(",")}${problem ? ` ! ${problem}` : ""}`);

describe("sorting into folders", () => {
  it("offers the groups these items have, the most used first", () => {
    expect(groupsToSortBy([cat, vase, both, plain, row("x", [":a", "b:"])])).toEqual([{ group: "category:", count: 3 }, { group: "status:", count: 1 }]);
  });

  it("gives each value a folder and says what stays", () => {
    const found = plan([cat, vase, both, plain]);
    expect(lines(found)).toEqual(["home: vase.stl", "toys: cat.stl"]);
    expect(found.staying.map(({ asset, reason }) => `${asset.name}: ${reason}`)).toEqual(["both.stl: several category: tags", "plain.stl: no category: tag"]);
  });

  it("uses a folder that is there, but replaces nothing in it", () => {
    const toys = folder("In/Toys");
    const other = row("In/dog.stl", ["category:toys"]);
    const found = plan([cat, other], [cat, other, toys], undefined, { "In/Toys": [row("In/Toys/CAT.stl")] });
    expect(lines(found)).toEqual(["toys (there): dog.stl"]);
    expect(found.staying[0]!.reason).toBe("“toys” already has an item with this name");
  });

  it("never puts a folder into itself", () => {
    const toys = folder("In/toys", ["category:toys"]);
    expect(lines(plan([cat, toys]))).toEqual(["toys (there): cat.stl"]);
    expect(plan([cat, toys]).staying.map(({ asset }) => asset.name)).toEqual(["toys"]);
  });

  it("checks the names, typed or from the tag", () => {
    expect(folderNameFor("toys/cars: old")).toBe("toys-cars- old");
    expect(lines(plan([cat, vase], undefined, new Map([["toys", "con"], ["home", " "]])))).toEqual([" : vase.stl ! A name can't end with a dot or a space.", "con: cat.stl ! Windows reserves this name, so it can't be used."]);
    expect(lines(plan([cat], [cat, row("In/toys")]))).toEqual(["toys: cat.stl ! A file here has this name."]);
    const same = plan([cat, vase], undefined, new Map([["toys", "Things"], ["home", "things"]]));
    expect([same.steps.length, folderCount(same.steps)]).toEqual([2, 1]);
  });

  it("takes subtitles along with their video", () => {
    const film = row("In/film.mp4", ["category:home"]);
    const subtitles = row("In/film.en.srt");
    expect(plan([film], [film, subtitles]).steps[0]!.subtitles).toEqual([subtitles]);
  });

  it("offers one Undo for all folders", () => {
    const { steps } = plan([cat, vase]);
    const moved = (asset: Asset, to: string) => ({ ...NOTHING_MOVED, moved: [{ assetId: asset.id, from: asset.relativePath, to, newId: `path:${to}` }] });
    const result = joinResults(moved(vase, "In/home/vase.stl"), moved(cat, "In/toys/cat.stl"));
    const notice = sortNotice(steps, { result, made: ["home", "toys"], stopped: false }, "Lib")!;
    expect(notice.text).toBe("Moved 2 items into 2 folders");
    expect(notice.undo).toMatchObject({ kind: "move", backTo: "In", doneText: "Moved 2 items back to In. The new folders stay, empty" });
    expect(joinResults(moved(vase, "In/home/vase.stl"), notRun(steps[1]!, null)).notMoved).toEqual([cat.id]);
    expect(sortNotice(steps, { result: NOTHING_MOVED, made: [], stopped: true }, "Lib")).toBeNull();
  });
});

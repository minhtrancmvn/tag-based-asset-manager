import { describe, expect, it } from "vitest";
import { foldersIn, likelyGroup, planFolderTags, showsPaths } from "./folderTags";
import type { Asset } from "./types";

const at = (relativePath: string, tags: string[] = [], over: Partial<Asset> = {}) => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop(), relativePath, kind: /\.\w+$/.test(relativePath) ? "file" : "folder", status: "ready", metadataState: "valid", metadataRevision: "r", tags, ...over }) as unknown as Asset;
const assets = [at("."), at("Toys"), at("Toys/car.stl"), at("Toys/Trains"), at("Toys/Trains/loco.stl"), at("Toys/old.stl", ["category:home"]), at("Desk-Clamps"), at("Desk-Clamps/a.stl"), at("Desk-Clamps/b.stl", ["Category:Desk Clamps"]), at("Desk-Clamps/gone.stl", [], { status: "missing" })];
const get = (...paths: string[]) => paths.map((path) => assets.find((asset) => asset.relativePath === path)!);
const plan = (folders: Asset[], group: string, values: Record<string, string> = {}, tags: string[] = []) => {
  const { rows, changes } = planFolderTags(folders, assets, group, new Map(Object.entries(values).map(([path, value]) => [`path:${path}`, value])), tags);
  return { rows: rows.map(({ tag, files, have }) => [tag, files.map(({ name }) => name).join(","), have]), changes: changes.map(({ asset, addTags }) => `${asset.relativePath} ${addTags.join()}`) };
};

describe("tags from folders", () => {
  it("gives every file below a folder its tag, except where the group is taken", () => {
    expect(plan(get("Toys", "Desk-Clamps"), "Category: ")).toEqual({
      rows: [["category:toys", "car.stl,loco.stl", 1], ["category:desk-clamps", "a.stl", 1]],
      changes: ["Toys/car.stl category:toys", "Toys/Trains/loco.stl category:toys", "Desk-Clamps/a.stl category:desk-clamps"],
    });
  });

  it("uses the library's own spelling, and the typed text before that", () => {
    const tags = ["category:desk clamps", "toys"];
    expect(plan(get("Toys", "Desk-Clamps"), "category", {}, tags).rows.map(([tag]) => tag)).toEqual(["category:toys", "category:desk clamps"]);
    expect(plan(get("Toys", "Desk-Clamps"), "category", { Toys: " Play ", "Desk-Clamps": " " }, tags).rows).toEqual([["category:play", "car.stl,loco.stl", 1], [null, "", 0]]);
    expect(plan(get("Toys"), "", {}, tags).changes).toEqual(["Toys/car.stl toys", "Toys/Trains/loco.stl toys", "Toys/old.stl toys"]);
  });

  it("leaves a file to the inner folder, also when that one is left out", () => {
    expect(plan(get("Toys", "Toys/Trains"), "category").rows).toEqual([["category:toys", "car.stl", 1], ["category:trains", "loco.stl", 0]]);
    expect(plan(get("Toys", "Toys/Trains"), "category", { "Toys/Trains": "" }).changes).toEqual(["Toys/car.stl category:toys"]);
  });

  it("finds the folders inside and the group that fits them", () => {
    expect(foldersIn(assets, get(".")).map(({ name }) => name)).toEqual(["Desk-Clamps", "Toys"]);
    expect(foldersIn(assets, get("Toys")).map(({ name }) => name)).toEqual(["Trains"]);
    expect(likelyGroup(get("Toys", "Desk-Clamps"), ["material:toys", "category:toys", "category:desk clamps", "toys"])).toBe("category");
    expect(likelyGroup(get("Toys"), ["toys", "material:pla"])).toBe("");
    expect([showsPaths(get("Toys", "Desk-Clamps")), showsPaths(get("Toys", "Toys/Trains"))]).toEqual([false, true]);
  });
});

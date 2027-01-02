import { describe, expect, it } from "vitest";
import { suggestedForNew, suggestedTags, type SuggestionSources } from "./suggestedTags";
import type { Asset } from "./types";

const item = (relativePath: string, tags: string[] = [], kind: Asset["kind"] = "file", more: Partial<Asset> = {}) => ({ id: relativePath, name: relativePath.split("/").pop()!, relativePath, kind, extension: null, status: "ready", metadataState: "valid", metadataRevision: "r", tags, ...more }) as Asset;
const available = ["category:dragon", "category:animal", "material:pla", "material:petg", "status:printed", "supported", "2"];
const ask = (asset: Asset, more: Partial<SuggestionSources> = {}) => suggestedTags(asset, { available, singles: [], related: [], neighbors: [], materials: [], ...more }).map(({ tag, why }) => `${tag}: ${why}`);

describe("suggestedTags", () => {
  it("reads the name first, then the file, then the folders, one tag of each group", () => {
    const asset = item("PETG/Dragon_supported.3mf");
    expect(ask(asset)).toEqual(["category:dragon: in its name", "supported: in its name", "material:petg: in the folder name PETG"]);
    expect(ask(asset, { materials: ["PLA"] })).toEqual(["category:dragon: in its name", "supported: in its name", "material:pla: the file names PLA"]);
  });
  it("leaves out what the item has, its groups, and what the name only may mean", () => {
    expect(ask(item("dragon pla 2.stl", ["Category:Animal", "material:pla"]))).toEqual([]);
    expect(ask(item("dragon.stl", [], "file", { metadataState: "blocked" }))).toEqual([]);
  });
  it("takes what all files that belong to it have", () => {
    const related = [item("x.stl", ["status:printed", "category:animal"]), item("x.gcode", ["status:printed"])];
    expect(ask(item("x.jpg"), { related })).toEqual(["status:printed: on all 2 files that belong to it"]);
    expect(ask(item("x.jpg"), { related: related.slice(1) })).toEqual(["status:printed: on x.gcode"]);
  });
  it("takes what at least half of the other files in its folder have, not at the top of the library", () => {
    const asset = item("F/new.stl");
    const neighbors = [asset, item("F/a.stl", ["category:animal"]), item("F/b.stl", ["category:animal", "supported"]), item("F/c.stl"), item("F/d", ["supported"], "folder")];
    expect(ask(asset, { neighbors })).toEqual(["category:animal: on 2 of 3 other files here"]);
    expect(ask(asset, { neighbors: neighbors.slice(0, 2) })).toEqual([]);
    expect(ask({ ...asset, relativePath: "new.stl" }, { neighbors })).toEqual([]);
  });
  it("says what fits files that are about to come into a folder", () => {
    const folder = item("PETG", [], "folder");
    const neighbors = [item("PETG/a.stl", ["category:animal"]), item("PETG/b.stl", ["category:animal"])];
    const coming = (name: string | null, tags: string[] = [], into = folder) => suggestedForNew(into, name, tags, { available, singles: [], neighbors }).map(({ tag }) => tag);
    expect(coming("Dragon.stl")).toEqual(["category:dragon", "material:petg"]);
    expect(coming(null)).toEqual(["material:petg", "category:animal"]);
    expect(coming(null, ["category:dragon"])).toEqual(["material:petg"]);
    expect(coming(null, [], item(".", [], "folder"))).toEqual([]);
  });
  it("offers four at most", () => {
    expect(ask(item("a b c d e.stl"), { available: ["a:a", "b:b", "aa", "bb", "cc", "dd", "ee"], neighbors: [] })).toEqual([]);
    expect(ask(item("aa bb cc dd ee.stl"), { available: ["aa", "bb", "cc", "dd", "ee"] })).toHaveLength(4);
  });
});

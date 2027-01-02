import { describe, expect, it } from "vitest";
import { findPlaces, knownCommands, knownPlaces, MAX_PLACES, MAX_RECENT, startPlaces, withRecent } from "./goTo";
import type { Asset, SavedSearch } from "./types";

const at = (relativePath: string, over: Partial<Asset> = {}) => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop(), relativePath, kind: relativePath.includes(".") ? "file" : "folder", status: "ready", ...over }) as Asset;
const search = { id: "s1", libraryId: "lib", name: "Dragons to print", filters: {} } as SavedSearch;
const assets = [at("Models"), at("Models/Dragon"), at("Models/Dragon/dragon.stl"), at("Models/Dragon/Wing v2.stl"), at("Snapdragon.stl"), at("Flexi Dragon.3mf"), at("Lost dragon.stl", { status: "missing" }), at("Đèn.stl")];
const known = knownPlaces(assets, ["animal:dragon", "pla"], [search]);
const find = (text: string) => findPlaces(known, text).map(({ name }) => name);

describe("the Go to window", () => {
  it("puts the whole name first, then its start, then a whole word, then any part", () => {
    expect(find("dragon")).toEqual(["Dragon", "Dragons to print", "dragon.stl", "animal:dragon", "Flexi Dragon.3mf", "Snapdragon.stl"]);
  });

  it("looks for the other words in the folders above, but never only there", () => {
    expect(find("dragon wing")).toEqual(["Wing v2.stl"]);
    expect(find("models")).toEqual(["Models"]);
    expect(find("models wing dragon")).toEqual(["Wing v2.stl"]);
    expect(find("wing cat")).toEqual([]);
  });

  it("finds both ways of writing an accent, and nothing for spaces", () => {
    expect(find("ĐÈN".normalize("NFD"))).toEqual(["Đèn.stl"]);
    expect(find("  ")).toEqual([]);
  });

  it("starts with favorite folders that are still there, and saved searches", () => {
    expect(startPlaces(known, ["Gone", "Models/Dragon"]).map(({ key }) => key)).toEqual(["path:Models/Dragon", "search:s1"]);
  });

  it("finds commands also by other words, after places that fit as well", () => {
    const run = () => {};
    const both = [...knownCommands([{ id: "dup", name: "Find duplicates", words: "same copies", run }, { id: "new", name: "New folder", run }]), ...knownPlaces([at("Copies"), at("Copies/new.stl")], [], [])];
    expect(findPlaces(both, "copies").map(({ key }) => key)).toEqual(["path:Copies", "command:dup"]);
    expect(findPlaces(both, "dupl")[0]).toMatchObject({ name: "Find duplicates", within: "Command", run });
    expect(findPlaces(both, "new").map(({ key }) => key)).toEqual(["command:new", "path:Copies/new.stl"]);
  });

  it("takes a typed path as its words", () => {
    expect(find("dragon/wing")).toEqual(find("dragon wing"));
    expect(find("models/dragon/wing v2.stl")).toEqual(["Wing v2.stl"]);
  });

  it("starts with what was opened before, each place once", () => {
    const keys = startPlaces(known, ["Models/Dragon"], ["tag:pla", "path:Gone.stl", "search:s1", "path:Snapdragon.stl"]).map(({ key }) => key);
    expect(keys).toEqual(["tag:pla", "search:s1", "path:Snapdragon.stl", "path:Models/Dragon"]);
    expect(withRecent(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(withRecent(Array.from({ length: MAX_RECENT }, (_, index) => `${index}`), "new")).toHaveLength(MAX_RECENT);
  });

  it("stays quick with a hundred thousand items", () => {
    const many = knownPlaces(Array.from({ length: 100_000 }, (_, index) => at(`Folder/part ${index}.stl`)), [], []);
    const start = performance.now();
    expect(findPlaces(many, "part 9")).toHaveLength(MAX_PLACES);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

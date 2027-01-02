import { describe, expect, it } from "vitest";
import { choiceKey, doubtSummary, findNameTags, nameTagChanges, nameTagsSummary, shownName } from "./nameTags";
import type { Asset } from "./types";

function item(name: string, over: Partial<Asset> = {}): Asset {
  return { id: `path:${name}`, name, relativePath: name, kind: "file", extension: null, size: 1, modifiedAt: null, tags: [], status: "untagged", metadataState: "absent", metadataRevision: "r", ...over } as Asset;
}
/** Each found tag with the reason it isn't ticked. */
const found = (asset: Asset, tags: string[]) => Object.fromEntries(findNameTags([asset], tags).found.map(({ tag, matches }) => [tag, matches[0]!.doubt]));
const finds = (name: string, tag: string, over: Partial<Asset> = {}) => tag.trim().toLowerCase() in found(item(name, over), [tag]);

describe("finding tags in names", () => {
  it.each([
    ["dragon_PLA.stl", "material:pla"], ["DragonPLA.stl", "material:pla"], ["pla2.stl", "material:pla"], ["PLAPrinted.stl", "material:pla"], ["a (pla).stl", "material:pla"],
    ["desk-clamp_v2.stl", "desk clamp"], ["DeskClamp.stl", "desk clamp"], ["deskclamp.stl", "households:desk clamp"], ["Desk Clamp.stl", "desk-clamp"],
    ["lamp_3mf_v2.stl", "3mf"], ["part M3x10.stl", "screw:m3"], ["My favorite.stl", "Favorite"], ["model.pla.stl", "material:pla"],
    ["lamp pla+.stl", "material:pla+"], ["đèn_bàn.stl", "loại:đèn bàn"], ["竜_pla.stl", "pla"], ["竜-赤.stl", "竜"], ["pla", "pla"], [".pla", "pla"],
  ])("%s has %s", (name, tag) => expect(finds(name, tag)).toBe(true));

  it.each([
    ["plate.stl", "material:pla"], ["part.stl", "stl"], ["material.stl", "material:pla"], ["lamp pla+.stl", "material:pla"], ["lamp pla.stl", "material:pla+"],
    ["unprinted.stl", "status:printed"], ["M30.stl", "screw:m3"], ["lamp.stl", "status:"], ["lamp.stl", "***"], ["desk_big_clamp.stl", "desk clamp"],
  ])("%s has no %s", (name, tag) => expect(finds(name, tag)).toBe(false));

  it("keeps a plus sign between two words as a border", () => expect(finds("bolt+nut.stl", "bolt")).toBe(true));

  it("looks in the names of the folders on request, where the nearer one counts", () => {
    const lamp = item("lamp.stl", { relativePath: "PLA/Printed things/Lamps blue/lamp.stl" });
    const tags = ["material:pla", "status:printed", "color:blue", "color:red"];
    expect(findNameTags([lamp], tags).found).toEqual([]);
    const { found: inFolders } = findNameTags([lamp, item("red.stl", { relativePath: "Blue/red.stl" })], tags, [], true);
    expect(inFolders.map(({ tag, matches }) => [tag, matches.map((match) => `${match.text.slice(match.start, match.end)} in ${match.text}, ${match.inFolder}, ${match.doubt}`)])).toEqual([
      ["color:blue", ["blue in Lamps blue, true, null"]],
      ["color:red", ["red in red.stl, false, null"]],
      ["material:pla", ["PLA in PLA, true, null"]],
      ["status:printed", ["Printed in Printed things, true, null"]],
    ]);
  });

  it("looks at the whole name of a folder", () => {
    expect(finds("Lamp.pla", "pla", { kind: "folder" })).toBe(true);
    expect(finds("Lamp.pla", "pla")).toBe(false);
  });

  it("finds letters in either Unicode form and marks the right place", () => {
    const asset = item("Gấu_đỏ.stl".normalize("NFD"));
    const match = findNameTags([asset], ["gấu".normalize("NFC")]).found[0]!.matches[0]!;
    expect(shownName(asset).slice(match.start, match.end)).toBe("Gấu".normalize("NFC"));
    expect(findNameTags([item("gấu.stl".normalize("NFC"))], ["gấu".normalize("NFD")]).found).toHaveLength(1);
  });

  it("leaves out tags an item has, in any case, and items that can't be changed", () => {
    const result = findNameTags([item("pla a.stl", { tags: ["Material:PLA"] }), item("pla b.stl"), item("pla c.stl", { status: "missing" }), item("pla d.stl", { metadataState: "blocked" })], [" Material:PLA "]);
    expect(result.found.map(({ tag, matches }) => [tag, matches.map((match) => match.asset.name)])).toEqual([["material:pla", ["pla b.stl"]]]);
    expect(result.blocked).toBe(2);
  });

  it("lists the tag with the most items first", () => {
    const { found: tags } = findNameTags([item("lamp a.stl"), item("red lamp.stl"), item("blue.stl")], ["red", "lamp", "blue"]);
    expect(tags.map(({ tag }) => tag)).toEqual(["lamp", "blue", "red"]);
  });
});

describe("what starts unticked", () => {
  it("is another tag of the same group on the item", () => {
    expect(found(item("lamp_printed.stl", { tags: ["status:todo", "favorite"] }), ["status:printed"])).toEqual({ "status:printed": "has status:todo" });
    expect(findNameTags([item("lamp_printed.stl", { tags: ["status:todo", "status:failed"] })], ["status:printed"], ["status:"]).found[0]!.matches[0]!.doubt).toBe("would replace status:todo, status:failed");
  });
  it("is two tags of one group in the name", () => {
    expect(found(item("pla_petg_test.stl"), ["material:pla", "material:petg", "test"])).toEqual({ "material:pla": "name also has material:petg", "material:petg": "name also has material:pla", test: null });
  });
  it("is a word of several tags", () => {
    expect(found(item("silver.stl"), ["color:silver", "material:silver"])).toEqual({ "color:silver": "could also be material:silver", "material:silver": "could also be color:silver" });
  });
  it("is a number or a single letter", () => {
    expect(found(item("a 100.stl"), ["size:100", "grade:a"])).toEqual({ "size:100": "only a number", "grade:a": "only one letter" });
  });
  it("is not the longer one of two that overlap, and the shorter isn't offered", () => {
    expect(found(item("desk_clamp.stl"), ["households:desk", "households:desk clamp"])).toEqual({ "households:desk clamp": null });
    expect(found(item("desk.stl"), ["households:desk", "households:desk clamp"])).toEqual({ "households:desk": null });
  });
  it("has one reason when all items share it, and a number otherwise", () => {
    const of = (...assets: Asset[]) => doubtSummary(findNameTags(assets, ["status:printed"]).found[0]!.matches);
    const todo = item("printed a.stl", { tags: ["status:todo"] });
    expect(of(todo)).toBe("has status:todo");
    expect(of(todo, item("printed b.stl"))).toBe("1 unclear");
    expect(of(item("printed b.stl"))).toBeNull();
  });
});

describe("what is saved", () => {
  const assets = [item("red lamp.stl"), item("lamp.stl"), item("lamp printed.stl", { tags: ["status:todo"] })];
  const { found: tags } = findNameTags(assets, ["red", "lamp", "status:printed"]);
  const sent = (choices: [string, boolean][]) => nameTagChanges(tags, new Map(choices)).map(({ asset, addTags, removeTags }) => [asset.name, addTags, removeTags]);

  it("is every ticked tag, once per item", () => {
    expect(sent([])).toEqual([["red lamp.stl", ["lamp", "red"], []], ["lamp.stl", ["lamp"], []], ["lamp printed.stl", ["lamp"], []]]);
    expect(sent([[choiceKey("lamp", assets[1]!), false], [choiceKey("status:printed", assets[2]!), true]])).toEqual([["red lamp.stl", ["lamp", "red"], []], ["lamp printed.stl", ["lamp", "status:printed"], []]]);
  });

  it("is counted", () => {
    expect(nameTagsSummary(2, 4, 1)).toBe("2 items get tags. 1 item gets none. 1 item can't be changed and is left out.");
    expect(nameTagsSummary(1, 1, 0)).toBe("1 item gets tags.");
    expect(nameTagsSummary(0, 3, 0)).toBe("No tag is ticked.");
  });
});

it("is quick with a big library", () => {
  const assets = Array.from({ length: 10_000 }, (_, index) => item(`Some long model name part${index} v2 final tag${index % 500}x.stl`));
  const tags = Array.from({ length: 500 }, (_, index) => `group${index % 20}:tag${index}x`);
  const start = performance.now();
  expect(findNameTags(assets, tags).found.length).toBe(500);
  expect(performance.now() - start).toBeLessThan(2000);
});

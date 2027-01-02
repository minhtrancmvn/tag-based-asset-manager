import type { Asset } from "./types";
import { describe, expect, it } from "vitest";
import { MAX_SUGGESTIONS, offeredTags, suggestTags, withRecentTags } from "./tagSuggestions";

const tags = ["material:flexible", "style:flexi", "flexi", "category:reflex", "theme:fantasy"];

describe("suggestTags", () => {
  it("finds the text anywhere, with the best matches first", () => {
    expect(suggestTags(" FLEX ", tags, [])).toEqual(["flexi", "material:flexible", "style:flexi", "category:reflex"]);
  });
  it("leaves out tags the item already has, whatever their case", () => {
    expect(suggestTags("flex", tags, ["Style:Flexi"])).not.toContain("style:flexi");
  });
  it("offers the first of the list for an empty box, as they are, without tags the item has", () => {
    expect(suggestTags("  ", tags, ["FLEXI"])).toEqual(["material:flexible", "style:flexi", "category:reflex", "theme:fantasy"]);
  });
  it("offers nothing without a match, and a limited number otherwise", () => {
    expect(suggestTags("zzz", tags, [])).toEqual([]);
    expect(suggestTags("t", Array.from({ length: 30 }, (_, index) => `t${index}`), [])).toHaveLength(MAX_SUGGESTIONS);
  });
});

describe("offeredTags", () => {
  const items = [["b", "common"], [" Common ", "a"], ["common", "b"]].map((own) => ({ tags: own })) as Asset[];
  it("puts recent tags that are still used first, then the most used ones", () => {
    expect(offeredTags(items, [])).toEqual(["common", "b", "a"]);
    expect(offeredTags(items, ["a", "gone", "a"])).toEqual(["a", "common", "b"]);
  });
  it("remembers the latest tags, each once", () => {
    expect(withRecentTags(["x", "y"], ["y", "z"])).toEqual(["y", "z", "x"]);
    expect(withRecentTags(Array.from({ length: 8 }, (_, index) => `t${index}`), ["new"])).toHaveLength(MAX_SUGGESTIONS);
  });
});

import { describe, expect, it } from "vitest";
import { MAX_SUGGESTIONS, suggestTags } from "./tagSuggestions";

const tags = ["material:flexible", "style:flexi", "flexi", "category:reflex", "theme:fantasy"];

describe("suggestTags", () => {
  it("finds the text anywhere, with the best matches first", () => {
    expect(suggestTags(" FLEX ", tags, [])).toEqual(["flexi", "material:flexible", "style:flexi", "category:reflex"]);
  });
  it("leaves out tags the item already has, whatever their case", () => {
    expect(suggestTags("flex", tags, ["Style:Flexi"])).not.toContain("style:flexi");
  });
  it("offers nothing for an empty box or no match, and a limited number otherwise", () => {
    expect(suggestTags("  ", tags, [])).toEqual([]);
    expect(suggestTags("zzz", tags, [])).toEqual([]);
    expect(suggestTags("t", Array.from({ length: 30 }, (_, index) => `t${index}`), [])).toHaveLength(MAX_SUGGESTIONS);
  });
});

import { expect, it } from "vitest";
import { similarTags } from "./similarTags";
import type { Asset } from "./types";

const found = (...items: string[][]) => similarTags(items.map((tags) => ({ tags }) as Asset)).map(({ tags, reason }) => `${tags[0].name} ${tags[0].count}, ${tags[1].name} ${tags[1].count}: ${reason}`);

it("finds the same tag in two spellings, the more used one first", () => {
  expect(found(["pet-g"], ["petg"], ["PETG"])).toEqual(["petg 2, pet-g 1: Only spaces, hyphens or accents differ"]);
  expect(found(["gấu"], ["gau"], ["đèn lồng", "den long"])).toHaveLength(2);
  expect(found(["desk clamp", "desk_clamps"])).toEqual(["desk clamp 1, desk_clamps 1: Singular and plural"]);
  expect(found(["category:toys", "category:toy"], ["battery", "batteries"])).toEqual(["batteries 1, battery 1: Singular and plural", "category:toy 1, category:toys 1: Singular and plural"]);
});

it("finds one wrong, missing, extra or swapped letter in longer words", () => {
  for (const other of ["printad", "prined", "printted", "pritned"]) expect(found(["status:printed", `status:${other}`])).toEqual([expect.stringContaining("One letter differs")]);
  for (const [a, b] of [["lamp", "lamb"], ["printed", "print"], ["version1", "version2"], ["size10", "size100"]]) expect(found([a!, b!])).toEqual([]);
  // Both in regular use, so both are meant.
  const often = Array.from({ length: 4 }, () => ["printed", "painted"]);
  expect(found(...often)).toEqual([]);
  expect(found(["painted"], ["printed"])).toHaveLength(1);
});

it("compares groups as a whole, and a tag with the same one in a group", () => {
  expect(found(["category:home", "categories:home"], ["categories:home"])).toEqual(["categories 2, category 1: Singular and plural"]);
  expect(found(["printed", "status:printed"])).toEqual(["printed 1, status:printed 1: The same, with and without a group"]);
  expect(found(["room:office", "job:office", "xl", "size:xl"])).toEqual([]);
});

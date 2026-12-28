import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { copiesOf, copyToKeep, leftOutTexts, lostText, stayingCopies, wastedBytes } from "./duplicates";
import type { Asset, Duplicates } from "./types";

const golden = (JSON.parse(readFileSync(resolve("fixtures/duplicates-result.json"), "utf8")) as { result: Duplicates }).result;
const copy = (relativePath: string, over: Partial<Asset> = {}): Asset => ({
  id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind: "file", extension: "stl",
  modifiedAt: "2026-05-01T00:00:00Z", sizeBytes: 10, tags: [], status: "untagged", metadataRevision: "rev", ...over,
});
const byId = (...assets: Asset[]) => new Map(assets.map((asset) => [asset.id, asset]));

describe("copies on screen", () => {
  it("turns native's groups into rows and adds up what could be freed", () => {
    const rows = golden.groups.flatMap(({ assetIds }) => assetIds.map((id) => copy(id.slice("path:".length))));
    const copies = copiesOf(golden.groups, byId(...rows));
    expect(copies.map(({ assets }) => assets.length)).toEqual([3, 2]);
    expect(wastedBytes(copies)).toBe(2 * 2048 + 512);
  });

  it("leaves out a copy that is gone, and a group with one copy left", () => {
    const groups = [{ sizeBytes: 10, assetIds: ["path:a", "path:b", "path:gone"] }, { sizeBytes: 10, assetIds: ["path:c", "path:gone"] }];
    expect(copiesOf(groups, byId(copy("a"), copy("b"), copy("c"))).map(({ assets }) => assets.map(({ name }) => name))).toEqual([["a", "b"]]);
  });
});

describe("the copy that stays", () => {
  const old = copy("Projects/2025/old.stl", { modifiedAt: "2025-01-01T00:00:00Z" });
  const recent = copy("a.stl");

  it.each([
    ["tags", { tags: ["status:printed"] }],
    ["notes", { notes: "PLA" }],
  ])("is the one with %s, although another is older", (_, over) => {
    const known = copy("Downloads/known.stl", over);
    expect(copyToKeep([old, recent, known])).toBe(known);
  });
  it("is then the oldest, and one without a date comes last", () => {
    expect(copyToKeep([copy("b", { modifiedAt: null }), recent, old])).toBe(old);
    expect(copyToKeep([copy("b", { notes: "  ", modifiedAt: null }), recent])).toBe(recent);
  });
  it("is then the one with the shortest path, in any order", () => {
    const deep = copy("Deep/a.stl");
    const other = copy("b.stl");
    expect(copyToKeep([deep, other, recent])).toBe(recent);
    expect(copyToKeep([recent, other, deep])).toBe(recent);
  });
  it("is named once for each group with a chosen copy", () => {
    const copies = [{ sizeBytes: 1, assets: [copy("a"), copy("b"), copy("c")] }, { sizeBytes: 1, assets: [copy("d"), copy("e")] }];
    expect(stayingCopies(copies, new Set(["path:a"]))).toEqual(["path:b"]);
    expect(stayingCopies(copies, new Set())).toEqual([]);
  });
});

describe("texts", () => {
  it("names tags and notes that would be lost", () => {
    const assets = [copy("a", { tags: ["x", "both"], notes: "Mine" }), copy("b", { tags: ["both"] }), copy("c", { tags: ["both", "x"], notes: "Mine" })];
    expect(lostText(assets, new Set())).toBeNull();
    expect(lostText(assets, new Set(["path:a"]))).toBeNull();
    expect(lostText(assets, new Set(["path:a", "path:c"]))).toBe("Tags only on copies you delete: x. Notes only on copies you delete.");
  });
  it("says what was not compared, and nothing when all was", () => {
    expect(leftOutTexts(golden)).toEqual([
      "3 files only in the cloud were not compared, because reading them would download them.",
      "1 file changed since the last scan and was not compared.",
      "2 files could not be read.",
    ]);
    expect(leftOutTexts({ groups: [], groupsLeftOut: 2, onlineOnly: 1, changed: 0, unreadable: 0 })).toEqual([
      "1 file only in the cloud was not compared, because reading it would download it.",
      "2 more groups not shown. Search again after deleting some of these.",
    ]);
    expect(leftOutTexts({ groups: [], groupsLeftOut: 0, onlineOnly: 0, changed: 0, unreadable: 0 })).toEqual([]);
  });
});

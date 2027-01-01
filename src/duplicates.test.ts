import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { additionChanges, additionText, chooseOtherFolders, copiesOf, copyToKeep, folderCopies, leftOutTexts, lostText, stayingCopies, tagAddition, wastedBytes } from "./duplicates";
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

describe("tags for the copy that stays", () => {
  const plain = copy("a.stl");
  const known = copy("Models/dragon.stl", { tags: ["theme:dragon"] });
  const lamp = copy("Lamp/wyrm.stl", { tags: ["project:lamp", "theme:dragon"] });

  it("are those that no staying copy has", () => {
    expect(tagAddition([known, lamp], new Set([lamp.id]))).toEqual({ to: known, tags: ["project:lamp"] });
    expect(tagAddition([known, lamp], new Set([known.id]))).toBeNull();
    expect(tagAddition([known, lamp], new Set())).toBeNull();
  });
  it("go to one copy when several stay, the one that is also checked before the Delete", () => {
    const chosen = new Set([lamp.id]);
    expect(tagAddition([plain, known, lamp], chosen)!.to).toBe(known);
    expect(stayingCopies([{ sizeBytes: 1, assets: [plain, known, lamp] }], chosen)).toEqual([known.id]);
  });
  it("are worked out on the rows of now", () => {
    const additions = [{ to: known, tags: ["one", "two"] }, { to: plain, tags: ["one"] }];
    const now = { ...known, tags: ["one"], metadataRevision: "new" };
    expect(additionChanges(additions, byId(now))).toEqual([{ asset: now, addTags: ["two"], removeTags: [] }]);
  });
  it("are named, or only counted", () => {
    const change = (asset: Asset, ...addTags: string[]) => ({ asset, addTags, removeTags: [] });
    expect(additionText([])).toBeNull();
    expect(additionText([change(known, "x")])).toBe("x is added to dragon.stl, which stays.");
    expect(additionText([change(known, "x", "y")])).toBe("2 tags are added to dragon.stl, which stays.");
    expect(additionText([change(known, "x"), change(plain, "x")])).toBe("Tags are added to 2 copies that stay.");
  });
});

describe("texts", () => {
  it("names tags and notes that would be lost", () => {
    const assets = [copy("a", { tags: ["x", "both"], notes: "Mine" }), copy("b", { tags: ["both"] }), copy("c", { tags: ["both", "x"], notes: "Mine" })];
    expect(lostText(assets, new Set())).toBeNull();
    expect(lostText(assets, new Set(["path:a"]))).toBeNull();
    expect(lostText(assets, new Set(["path:a", "path:c"]))).toBe("Tags only on copies you delete: x. Notes only on copies you delete.");
    expect(lostText(assets, new Set(["path:a", "path:c"]), true)).toBe("Notes only on copies you delete.");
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

describe("folders that are copies as a whole", () => {
  /** Rows for these files and the folders around them; the text is the contents, and equal contents make a group. */
  function library(files: Record<string, string>, empty: string[] = []) {
    const folders = new Set(empty);
    for (const path of [...Object.keys(files), ...empty]) for (let cut = path.lastIndexOf("/"); cut > 0; cut = path.lastIndexOf("/", cut - 1)) folders.add(path.slice(0, cut));
    const byText = new Map<string, string[]>();
    for (const [path, text] of Object.entries(files)) if (text) byText.set(text, [...byText.get(text) ?? [], `path:${path}`]);
    const groups = [...byText.values()].filter((ids) => ids.length > 1).map((assetIds) => ({ sizeBytes: 10, assetIds }));
    const rows = byId(...[...folders].map((path) => copy(path, { kind: "folder", sizeBytes: null })), ...Object.entries(files).map(([path, text]) => copy(path, { sizeBytes: text ? 10 : 0 })));
    return { groups, rows, names: () => folderCopies(groups, rows).map(({ folders: same }) => same.map(({ relativePath }) => relativePath)) };
  }

  it("names only the outermost ones, with subfolders, empty files and empty folders compared too", () => {
    const { groups, rows, names } = library({ "A/Dragon/body": "1", "A/Dragon/parts/wing": "2", "A/Dragon/empty": "", "Old/Dragon/body": "1", "Old/Dragon/parts/wing": "2", "Old/Dragon/empty": "", "A/x": "x", "Old/y": "y" }, ["A/Dragon/new", "Old/Dragon/new"]);
    expect(names()).toEqual([["A/Dragon", "Old/Dragon"]]);
    expect(folderCopies(groups, rows)[0]).toMatchObject({ files: 3, sizeBytes: 20 });
  });

  it("tells folders apart by a name, one more file, other contents, or an extra empty folder", () => {
    expect(library({ "A/body": "1", "B/Body": "1" }).names()).toEqual([]);
    expect(library({ "A/body": "1", "B/body": "1", "B/more": "2" }).names()).toEqual([]);
    expect(library({ "A/body": "1", "A/wing": "2", "B/body": "1", "B/wing": "3" }).names()).toEqual([]);
    expect(library({ "A/body": "1", "B/body": "1" }, ["B/new"]).names()).toEqual([]);
    expect(library({ "A/a": "1", "A/b": "1" }).names()).toEqual([]);
  });

  it("still names an inner folder that is also somewhere else, or twice in one folder", () => {
    expect(library({ "A/in/f": "1", "B/in/f": "1", "C/in/f": "1", "C/x": "x" }).names()).toEqual([["A/in", "B/in", "C/in"], ["A", "B"]]);
    expect(library({ "A/one/f": "1", "A/two/f": "1" }).names()).toEqual([["A/one", "A/two"]]);
    expect(library({ "one/f": "1", "two/f": "1" }).names()).toEqual([["one", "two"]]);
  });

  it("keeps the files of one folder, and leaves copies elsewhere as they were chosen", () => {
    const { groups, rows } = library({ "A/f": "1", "B/f": "1", "C/f": "1", "other": "1", "A/g": "2", "B/g": "2", "C/g": "2" });
    const [same] = folderCopies(groups, rows);
    const copies = copiesOf(groups, rows);
    expect([...chooseOtherFolders(new Set(["path:B/f"]), copies, same!, same!.folders[1]!)].sort()).toEqual(["path:A/f", "path:A/g", "path:C/f", "path:C/g"]);
  });
});

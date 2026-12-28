import { describe, expect, it } from "vitest";
import { canMoveInto, commonFolder, folderBreadcrumbs, folderIndex, followMoves, holdsAnother, isInsideFolder, itemsBelow, notYetIn, parentFolder } from "./folderBrowse";
import { mockAssets } from "./data/mockAssets";
import type { Asset } from "./types";

describe("current folder browsing", () => {
  it("indexes only immediate children without flattening descendants", () => {
    const index = folderIndex(mockAssets);
    expect(index.get("")?.map((asset) => asset.name)).toEqual(["Figures", "Animals", "Reference", "Miniatures", "Packaging"]);
    expect(index.get("Figures")?.map((asset) => asset.name)).toEqual(["Flexi Dragon.3mf", "Robot.stl", "Display stand.3mf"]);
  });
  it("omits root self asset from catalog children", () => {
    const root = { ...mockAssets[0], relativePath: "." };
    expect(folderIndex([root]).size).toBe(0);
  });
  it("preserves exact Unicode, spaces and Unix backslash basenames", () => {
    expect(parentFolder("Models/猫 file.stl")).toBe("Models");
    expect(parentFolder("Models\\literal")).toBe("");
    expect(folderBreadcrumbs("模型/動物 Figures")).toEqual([{ name: "模型", path: "模型" }, { name: "動物 Figures", path: "模型/動物 Figures" }]);
  });
  it("root has no ancestor and nested up uses direct parent", () => {
    expect(parentFolder("")).toBe("");
    expect(parentFolder("Figures")).toBe("");
    expect(parentFolder("Figures/Animals")).toBe("Figures");
  });
});

describe("isInsideFolder", () => {
  it("treats every non-root path as inside the library root", () => {
    expect(isInsideFolder("Models", "")).toBe(true);
    expect(isInsideFolder("Models/Parts", "")).toBe(true);
    expect(isInsideFolder("", "")).toBe(false);
  });

  it("matches whole path segments only", () => {
    expect(isInsideFolder("Models/Parts", "Models")).toBe(true);
    expect(isInsideFolder("Models", "Models")).toBe(false);
    expect(isInsideFolder("Models-old/Parts", "Models")).toBe(false);
    expect(isInsideFolder("", "Models")).toBe(false);
  });
});

describe("rename and move: followMoves", () => {
  const moves = [{ from: "A/B", to: "C/B2" }, { from: "a.stl", to: "A/a.stl" }];
  it.each([
    ["A/B", "C/B2"], ["A/B/x/y.stl", "C/B2/x/y.stl"], ["a.stl", "A/a.stl"],
    ["A", "A"], ["A/Bee", "A/Bee"], ["", ""], ["A/a.stl", "A/a.stl"],
  ])("takes %j to %j", (path, expected) => expect(followMoves(path, moves)).toBe(expected));
});

describe("items found in several folders", () => {
  const row = (relativePath: string, kind: Asset["kind"] = "file", status: Asset["status"] = "ready"): Asset => ({ ...mockAssets[0], id: relativePath, name: relativePath, relativePath, kind, status });
  const paths = (rows: Asset[]) => rows.map((item) => item.relativePath);

  it("lists everything below a folder, at any depth and nothing with a similar name", () => {
    const rows = [row(".", "folder"), row("A", "folder"), row("A/x"), row("A/B/y"), row("AB/z"), row("A/lost", "folder", "missing")];
    expect(paths(itemsBelow(rows, "A"))).toEqual(["A/x", "A/B/y"]);
    expect(paths(itemsBelow(rows, ""))).toEqual(["A", "A/x", "A/B/y", "AB/z"]);
  });

  it("offers a folder that holds some of the items, but not one that holds all, is one, or is inside one", () => {
    const some = [row("A/x"), row("B/y")];
    expect([canMoveInto(some, "A"), canMoveInto(some, "."), canMoveInto([row("A/x")], "A"), canMoveInto([], "A")]).toEqual([true, true, false, false]);
    expect(paths(notYetIn(some, "A"))).toEqual(["B/y"]);
    expect([canMoveInto([row("A", "folder"), row("B/y")], "A"), canMoveInto([row("A", "folder"), row("B/y")], "A/C")]).toEqual([false, false]);
  });

  it.each([[["A/x", "A/y"], "A"], [["A/B/x", "A/C/y"], "A"], [["A/B/x", "A/y"], "A"], [["A/y", "A/B/x"], "A"], [["A/x", "AB/y"], ""], [["x", "A/y"], ""], [["A/B/C/x", "A/B/D/y", "A/B/z"], "A/B"]])("finds the folder around %s", (items, folder) => {
    expect(commonFolder(items.map((path) => row(path)))).toBe(folder);
  });

  it("knows a folder selected with something inside it", () => {
    expect(holdsAnother([row("A", "folder"), row("A/B/x")])).toBe(true);
    expect(holdsAnother([row("A", "folder"), row("AB/x"), row("y")])).toBe(false);
    expect(holdsAnother([row("A", "folder")])).toBe(false);
  });
});

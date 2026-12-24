import { describe, expect, it } from "vitest";
import { folderBreadcrumbs, folderIndex, followMoves, isInsideFolder, parentFolder } from "./folderBrowse";
import { mockAssets } from "./data/mockAssets";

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

import { describe, expect, it } from "vitest";
import { foldersIn, folderTreeRows, tabStop, treeKey, unfoldTo } from "./folderTreeRows";
import type { Asset } from "./types";

const folder = (relativePath: string) => ({ relativePath, name: relativePath.split("/").pop()!, kind: "folder" }) as Asset;
const inside = foldersIn(["Models/Part 10", "Prints", "Models", "models 2", ".", "Models/Part 9", "Models/Part 9/Old"].map(folder));
const paths = (open: string[]) => folderTreeRows(inside, new Set(open)).map((row) => `${row.level} ${row.path}`);

describe("folderTreeRows", () => {
  it("lists folders by name, and what is in the unfolded ones below them", () => {
    expect(paths([])).toEqual(["1 Models", "1 models 2", "1 Prints"]);
    expect(paths(["Models", "Prints"])).toEqual(["1 Models", "2 Models/Part 9", "2 Models/Part 10", "1 models 2", "1 Prints"]);
    // An unfolded folder in a folded one stays out of sight.
    expect(paths(["Models/Part 9"])).toEqual(["1 Models", "1 models 2", "1 Prints"]);
  });

  it("unfolds the way to a folder, but not the folder itself", () => {
    expect([...unfoldTo(new Set(["Prints"]), "Models/Part 9/Old")]).toEqual(["Prints", "Models/Part 9", "Models"]);
    const open = new Set(["Models"]);
    expect(unfoldTo(open, "Models/Part 9")).toBe(open);
    expect(unfoldTo(open, "")).toBe(open);
  });

  it("moves and folds with the arrow keys", () => {
    const rows = folderTreeRows(inside, new Set(["Models"]));
    expect(treeKey(rows, "Models", "ArrowDown")).toEqual({ focus: "Models/Part 9" });
    expect(treeKey(rows, "Models", "ArrowUp")).toEqual({});
    expect(treeKey(rows, "Models", "ArrowRight")).toEqual({ focus: "Models/Part 9" });
    expect(treeKey(rows, "Models", "ArrowLeft")).toEqual({ fold: "Models" });
    expect(treeKey(rows, "Models/Part 9", "ArrowRight")).toEqual({ fold: "Models/Part 9" });
    expect(treeKey(rows, "Models/Part 10", "ArrowRight")).toEqual({});
    expect(treeKey(rows, "Models/Part 10", "ArrowLeft")).toEqual({ focus: "Models" });
    expect(treeKey(rows, "Models", "End")).toEqual({ focus: "Prints" });
    expect(treeKey(rows, "Models", "x")).toBeNull();
    expect(treeKey(rows, "Gone", "ArrowDown")).toBeNull();
  });

  it("is entered at the open folder, or at the nearest one in sight", () => {
    const rows = folderTreeRows(inside, new Set(["Models"]));
    expect(tabStop(rows, null, "Models/Part 9/Old")).toBe("Models/Part 9");
    expect(tabStop(rows, "Prints", "Models")).toBe("Prints");
    expect(tabStop(rows, "Gone", "")).toBe("Models");
    expect(tabStop([], null, "")).toBeNull();
  });
});

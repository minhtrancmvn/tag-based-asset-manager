import { describe, expect, it } from "vitest";
import { addedNotice, planAddUndo, remainingAddUndo } from "./dropAdd";
import type { Asset } from "./types";

const row = (relativePath: string, over: Partial<Asset> = {}): Asset => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind: "file", extension: "stl", modifiedAt: "2026-12-30T00:00:00Z", sizeBytes: 5, tags: [], status: "untagged", ...over });
const rows = [row("F", { kind: "folder" }), row("F/a.stl"), row("F/Set", { kind: "folder" }), row("F/Set/x.stl"), row("F/Set 2.stl")];
const added = [{ id: "path:F/a.stl", name: "a.stl", source: null }, { id: "path:F/Set", name: "Set", source: null }];
const undo = () => addedNotice(added, rows, "F")!.undo!;

describe("the line after adding", () => {
  it("names one item and counts several", () => {
    expect(addedNotice(added.slice(0, 1), rows, "F")).toMatchObject({ text: "Added a.stl to F", undo: { doneText: "Moved a.stl to Trash / Recycle Bin" } });
    expect(addedNotice(added, rows, "F")).toMatchObject({ text: "Added 2 items to F", undo: { doneText: "Moved 2 items to Trash / Recycle Bin" } });
    expect(addedNotice([], rows, "F")).toBeNull();
  });

  it("offers no undo for items it can't see", () => {
    expect(addedNotice(added, null, "F")).toEqual({ text: "Added 2 items to F", undo: null });
    expect(addedNotice(added, rows.slice(0, 2), "F")!.undo).toBeNull();
  });
});

describe("undoing it", () => {
  it("deletes exactly the added items, also when they got tags or stand in another order", () => {
    const now = rows.map((asset) => ({ ...asset, tags: ["new"], modifiedAt: asset.kind === "folder" ? "later" : asset.modifiedAt })).reverse();
    expect(planAddUndo(undo(), now)).toEqual({ targets: [now[3], now[2]] });
  });

  it.each([
    ["is gone", rows.filter((asset) => asset.name !== "a.stl"), "“a.stl” is no longer where it was added."],
    ["is Missing", rows.map((asset) => asset.name === "a.stl" ? { ...asset, status: "missing" as const } : asset), "“a.stl” is no longer where it was added."],
    ["was edited", rows.map((asset) => asset.name === "a.stl" ? { ...asset, sizeBytes: 6 } : asset), "“a.stl” has changed since it was added."],
    ["got a file", [...rows, row("F/Set/mine.stl")], "“Set” has changed since it was added."],
    ["holds an edited file", rows.map((asset) => asset.name === "x.stl" ? { ...asset, modifiedAt: "later" } : asset), "“Set” has changed since it was added."],
    ["has a metadata problem", rows.map((asset) => asset.name === "Set" ? { ...asset, metadataState: "blocked" as const } : asset), "“Set” has a metadata problem. Fix it first."],
  ])("refuses when an item %s", (_, now, problem) => {
    expect(planAddUndo(undo(), now)).toEqual({ problem });
  });

  it("keeps what a Delete that stopped halfway left", () => {
    expect(remainingAddUndo(undo(), [rows[1]!])).toMatchObject({ items: [{ name: "Set" }], doneText: "Moved Set to Trash / Recycle Bin" });
    expect(remainingAddUndo(undo(), [rows[1]!, rows[2]!])).toBeNull();
  });
});

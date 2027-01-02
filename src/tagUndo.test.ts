import { describe, expect, it } from "vitest";
import { planTagUndo, remainingTagUndo, tagNotice } from "./tagUndo";
import type { Asset } from "./types";

const row = (name: string, tags: string[] = [], over: Partial<Asset> = {}): Asset => ({
  id: `path:${name}`, name, relativePath: name, kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1,
  tags, status: tags.length ? "ready" : "untagged", metadataId: `id-${name}`, metadataState: "valid", metadataRevision: "r", ...over,
});
const byId = (...rows: Asset[]) => new Map(rows.map((item) => [item.id, item]));
const problem = (undo: Parameters<typeof planTagUndo>[0], ...rows: Asset[]) => planTagUndo(undo, byId(...rows));

describe("tagNotice", () => {
  const text = (before: Asset[], after: Asset[]) => tagNotice(before, after)?.text;

  it("names one item or tag, and counts several", () => {
    expect(text([row("a.stl")], [row("a.stl", ["flexi"])])).toBe("Added flexi to a.stl");
    expect(text([row("a.stl", ["old"]), row("b.stl", ["old"])], [row("a.stl"), row("b.stl")])).toBe("Removed old from 2 items");
    expect(text([row("a.stl"), row("b.stl", ["y"])], [row("a.stl", ["x", "y"]), row("b.stl", ["x", "y"])])).toBe("Added 2 tags to 2 items");
    expect(text([row("a.stl", ["old"])], [row("a.stl", ["new"])])).toBe("Replaced old with new on a.stl");
    expect(text([row("a.stl", ["old"]), row("b.stl", ["old"])], [row("a.stl", ["new"]), row("b.stl", ["new"])])).toBe("Replaced old with new on 2 items");
    expect(text([row("a.stl", ["old"]), row("b.stl")], [row("a.stl", ["new"]), row("b.stl", ["new"])])).toBe("Changed the tags of 2 items");
    expect(text([row("a.stl", ["old"]), row("b.stl")], [row("a.stl"), row("b.stl", ["new"])])).toBe("Changed the tags of 2 items");
    expect(tagNotice([row("a.stl")], [row("a.stl", ["flexi"])])!.undo.doneText).toBe("Undone: added flexi to a.stl");
  });

  it("remembers only what really changed, item by item", () => {
    const before = [row("a.stl", ["old"]), row("b.stl", ["flexi", "old"]), row("c.stl", ["flexi"])];
    const after = [row("a.stl", ["flexi"]), row("b.stl", ["flexi"]), row("c.stl", ["flexi"])];
    expect(tagNotice(before, after)!.undo.items).toEqual([
      { id: "path:a.stl", name: "a.stl", kind: "file", metadataId: "id-a.stl", added: ["flexi"], removed: ["old"] },
      { id: "path:b.stl", name: "b.stl", kind: "file", metadataId: "id-b.stl", added: [], removed: ["old"] },
    ]);
  });

  it("covers the changed items of an edit that stopped halfway", () => {
    expect(text([row("a.stl"), row("b.stl")], [row("a.stl", ["x"])])).toBe("Added x to a.stl");
  });

  it("is null when nothing changed, also when only the spelling did", () => {
    expect(tagNotice([row("a.stl", ["x"])], [row("a.stl", ["x"])])).toBeNull();
    expect(tagNotice([row("a.stl", [" X "])], [row("a.stl", ["x"])])).toBeNull();
    expect(tagNotice([row("a.stl")], [])).toBeNull();
  });
});

describe("planTagUndo", () => {
  const { undo } = tagNotice([row("a.stl", ["old"]), row("b.stl", ["flexi", "old"])], [row("a.stl", ["flexi"]), row("b.stl", ["flexi"])])!;

  it("reverses each item's own change and leaves other tags alone", () => {
    const a = row("a.stl", ["flexi", "from-elsewhere"]);
    const b = row("b.stl", ["flexi"]);
    expect(planTagUndo(undo, byId(a, b))).toEqual({ changes: [
      { asset: a, addTags: ["old"], removeTags: ["flexi"] },
      { asset: b, addTags: ["old"], removeTags: [] },
    ] });
  });

  it("skips what is already back", () => {
    const a = row("a.stl", ["flexi", "old"]);
    expect(planTagUndo(undo, byId(a, row("b.stl", ["old"])))).toEqual({ changes: [{ asset: a, addTags: [], removeTags: ["flexi"] }] });
    expect(planTagUndo(undo, byId(row("a.stl", ["old"]), row("b.stl", ["old"])))).toEqual({ changes: [] });
  });

  it("changes nothing when one item isn't what it was", () => {
    const a = row("a.stl", ["flexi"]);
    expect(problem(undo, a)).toEqual({ problem: "“b.stl” is no longer where it was." });
    expect(problem(undo, a, row("b.stl", ["flexi"], { status: "missing" }))).toEqual({ problem: "“b.stl” is no longer where it was." });
    expect(problem(undo, a, row("b.stl", [], { metadataState: "blocked" }))).toEqual({ problem: "“b.stl” has a metadata problem. Fix it first." });
    expect(problem(undo, a, row("b.stl", ["flexi"], { metadataId: "other" }))).toEqual({ problem: "Another item is now in the place of “b.stl”." });
    expect(problem(undo, a, row("b.stl", ["flexi"], { kind: "folder" }))).toEqual({ problem: "Another item is now in the place of “b.stl”." });
  });
});

describe("remainingTagUndo", () => {
  it("keeps the items that weren't changed back", () => {
    const { undo } = tagNotice([row("a.stl"), row("b.stl"), row("c.stl")], [row("a.stl", ["x"]), row("b.stl", ["x"]), row("c.stl", ["x"])])!;
    // c.stl was already back, so it wasn't asked for.
    const changes = [row("a.stl", ["x"]), row("b.stl", ["x"])].map((asset) => ({ asset, addTags: [], removeTags: ["x"] }));
    expect(remainingTagUndo(undo, changes, { assets: [row("a.stl")], error: { message: "stopped", path: null, details: null } })!.items.map((item) => item.name)).toEqual(["b.stl"]);
    expect(remainingTagUndo(undo, changes, { assets: [row("a.stl"), row("b.stl")], error: null })).toBeNull();
  });
});

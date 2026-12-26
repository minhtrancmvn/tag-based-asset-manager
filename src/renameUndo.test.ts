import { describe, expect, it } from "vitest";
import { planRenameUndo, remainingRenameItems, renameTagNotice, withoutLeftOut } from "./renameUndo";
import type { RenameChange, RenamedSearch, RenameUndo } from "./renameUndo";
import type { Asset, SearchFilters } from "./types";

const row = (name: string, tags: string[] = [], over: Partial<Asset> = {}): Asset => ({
  id: `path:${name}`, name, relativePath: name, kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1,
  tags, status: tags.length ? "ready" : "untagged", metadataId: `id-${name}`, metadataState: "valid", metadataRevision: "r", ...over,
});
const byId = (...rows: Asset[]) => new Map(rows.map((item) => [item.id, item]));
const filters = (query: string): SearchFilters => ({ query, view: "all", matchMode: "all", kind: "all" });
const search = (id: string): RenamedSearch => ({ id, name: id, before: filters("todo"), after: filters("open") });
const exact = { mode: "exact" as const, source: "todo", destination: "open" };
const change = (over: Partial<RenameChange> = {}): RenameChange => ({
  mapping: exact, before: [row("a.stl", ["todo"]), row("b.stl", ["open", "todo"])], after: [row("a.stl", ["open"]), row("b.stl", ["open"])],
  searches: [], query: null, pin: null, ...over,
});
const undoOf = (over: Partial<RenameChange> = {}): RenameUndo => renameTagNotice(change(over), false, null)!.undo!;
function plan(undo: RenameUndo, ...rows: Asset[]) {
  const planned = planRenameUndo(undo, byId(...rows));
  if ("problem" in planned) throw new Error(planned.problem);
  return { changes: planned.changes.map(({ asset, addTags, removeTags }) => [asset.name, addTags, removeTags]), leftOut: planned.leftOut.map((item) => [item.relativePath, item.reason]), planned };
}

describe("renameTagNotice", () => {
  it("names the rename and what it changed", () => {
    expect(renameTagNotice(change(), false, null)!.text).toBe("Renamed todo to open on 2 items");
    expect(renameTagNotice(change({ after: [row("a.stl", ["open"])] }), false, null)!.text).toBe("Renamed todo to open on a.stl");
    const prefix = change({ mapping: { mode: "prefix", source: "status", destination: "state" }, before: [row("a.stl", ["status:x"]), row("b.stl", ["status:y"])], after: [row("a.stl", ["state:x"]), row("b.stl", ["state:y"])] });
    expect(renameTagNotice(prefix, false, null)!.text).toBe("Renamed status: to state: on 2 items");
    expect(renameTagNotice(change({ after: [], searches: [search("s1")] }), true, null)!.text).toBe("Renamed todo to open in 1 saved search");
  });

  it("is null when no item and no search changed", () => {
    expect(renameTagNotice(change({ after: [] }), false, null)).toBeNull();
  });

  it("remembers an item that had both names as one that only lost the old one", () => {
    expect(undoOf().items.map(({ name, added, removed }) => [name, added, removed])).toEqual([["a.stl", ["open"], ["todo"]], ["b.stl", [], ["todo"]]]);
  });

  it("reads tags as native does, which keeps an invisible mark that JavaScript's trim drops", () => {
    const [item] = undoOf({ before: [row("a.stl", [" Todo\u00a0", "\ufeffx"])], after: [row("a.stl", ["open", "\ufeffx"])] }).items;
    expect(item).toMatchObject({ added: ["open"], removed: ["todo"] });
  });

  it("adds the second part of an unfinished rename to the undo of the first", () => {
    const first = undoOf({ after: [row("a.stl", ["open"])] });
    const second = change({ before: [row("b.stl", ["todo"])], after: [row("b.stl", ["open"])], searches: [search("s1")], query: { before: "todo", after: "open" }, pin: "moved" });
    const both = renameTagNotice(second, true, first)!;
    expect(both.text).toBe("Renamed todo to open on 2 items");
    expect(both.undo).toMatchObject({ total: 2, items: [{ name: "a.stl" }, { name: "b.stl" }], searches: [{ id: "s1" }], query: { before: "todo" }, pin: "moved" });
  });

  it("offers no undo for a second part when the first part's undo is gone", () => {
    const other = undoOf({ mapping: { ...exact, source: "else" } });
    for (const current of [null, { kind: "tags" }, other]) expect(renameTagNotice(change(), true, current)).toMatchObject({ text: "Renamed todo to open on 2 items", undo: null });
  });
});

describe("planRenameUndo", () => {
  it("gives each item back what it had, keeps the new name where it was before, and skips what is back already", () => {
    expect(plan(undoOf(), row("a.stl", ["open", "synced"]), row("b.stl", ["open"])).changes).toEqual([["a.stl", ["todo"], ["open"]], ["b.stl", ["todo"], []]]);
    expect(plan(undoOf(), row("a.stl", ["todo"]), row("b.stl", ["open"])).changes).toEqual([["b.stl", ["todo"], []]]);
  });

  it.each<[string, Asset | null]>([
    ["No longer there", null],
    ["No longer there", row("a.stl", ["open"], { status: "missing" })],
    ["Has a metadata problem", row("a.stl", ["open"], { metadataState: "blocked" })],
    ["Has a metadata problem", row("a.stl", ["open"], { metadataRevision: undefined })],
    ["Another item is now in its place", row("a.stl", ["open"], { kind: "folder" })],
    ["Another item is now in its place", row("a.stl", ["open"], { metadataId: "other" })],
    ["Another item is now in its place", row("a.stl", [], { metadataId: null })],
  ])("leaves an item out: %s", (reason, now) => {
    const result = plan(undoOf(), ...(now ? [now] : []), row("b.stl", ["open"]));
    expect(result.changes).toEqual([["b.stl", ["todo"], []]]);
    expect(result.leftOut).toEqual([["a.stl", reason]]);
    expect(withoutLeftOut(undoOf(), result.planned.leftOut)).toMatchObject({ total: 1, what: "renamed todo to open on b.stl", items: [{ name: "b.stl" }] });
  });

  it("refuses when not one item can go back, but not when the others are back already", () => {
    const undo = undoOf();
    expect(planRenameUndo(undo, byId())).toHaveProperty("problem");
    expect(planRenameUndo({ ...undo, items: undo.items.slice(0, 1) }, byId())).toMatchObject({ changes: [], leftOut: [{ relativePath: "a.stl" }] });
  });
});

it("remainingRenameItems keeps the items that didn't go back, and all searches", () => {
  const undo = undoOf({ searches: [search("s1")] });
  const { planned } = plan(undo, row("a.stl", ["open"]), row("b.stl", ["open"]));
  expect(remainingRenameItems(undo, planned.changes, { assets: [row("a.stl", ["todo"])], error: null })).toMatchObject({ total: 2, items: [{ name: "b.stl" }], searches: [{ id: "s1" }] });
});

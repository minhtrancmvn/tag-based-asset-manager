import { describe, expect, it } from "vitest";
import type { Asset } from "./types";
import { isZip, planNewTags, planNotesCopy, unpackBlock } from "./unpackItems";

const row = (relativePath: string, over: Partial<Asset> = {}): Asset => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind: "file", extension: "zip", modifiedAt: null, sizeBytes: 5, tags: [], status: "untagged", metadataState: "none", metadataRevision: "r", ...over } as Asset);
const zip = row("F/a.zip", { tags: ["x", "y"], notes: "from a friend" });
const added = [{ id: "path:F/a", name: "a", source: zip.id }];

describe("unpacking ZIP files of the library", () => {
  it("knows a ZIP by its extension", () => {
    expect([row("a.ZIP"), row("zip"), row("a.3mf"), row("a.zip", { kind: "folder" })].map(isZip)).toEqual([true, false, false, false]);
  });

  it("says why some can't be unpacked", () => {
    expect(unpackBlock([zip, row("F/b.zip")])).toBeNull();
    expect(unpackBlock([zip, row("G/b.zip")])).toContain("one folder");
    expect(unpackBlock([row("b.zip", { status: "missing" })])).toContain("Missing");
    expect(unpackBlock([row("b.zip", { metadataState: "blocked" })])).toContain("metadata");
  });

  it("adds what the item doesn't have yet", () => {
    const item = row("F/a", { kind: "folder", tags: ["y"], notes: "own" });
    expect(planNewTags(added, [zip], [item], [])).toEqual({ changes: [{ asset: item, addTags: ["x"], removeTags: [] }], left: [] });
    expect(planNotesCopy(added, [zip], [item])).toEqual({ changes: [{ asset: item, notes: "own\nfrom a friend" }], left: [] });
    const same = { ...item, tags: ["x", "y"], notes: "from a friend" };
    expect(planNewTags(added, [zip], [same], []).changes).toEqual([]);
    expect(planNotesCopy(added, [zip], [same]).changes).toEqual([]);
  });

  it("names items that can't get them, and skips ZIP files without any", () => {
    expect(planNewTags(added, [zip], [], [])).toEqual({ changes: [], left: ["a"] });
    expect(planNewTags(added, [zip], [row("F/a", { metadataState: "blocked" })], []).left).toEqual(["a"]);
    expect(planNewTags(added, [row("F/a.zip")], [], [])).toEqual({ changes: [], left: [] });
    expect(planNewTags([{ ...added[0]!, source: null }], [zip], [], [])).toEqual({ changes: [], left: [] });
  });

  it("gives every new item the entered tags, once, beside those of its ZIP", () => {
    const item = row("F/a", { tags: ["y"] });
    const plain = row("F/b.stl", { tags: ["new"] });
    const both = [...added, { id: plain.id, name: "b.stl", source: null }];
    expect(planNewTags(both, [zip], [item, plain], ["new", "x"])).toEqual({ changes: [{ asset: item, addTags: ["x", "new"], removeTags: [] }, { asset: plain, addTags: ["x"], removeTags: [] }], left: [] });
    expect(planNewTags(both, [], [item], ["new"])).toEqual({ changes: [{ asset: item, addTags: ["new"], removeTags: [] }], left: ["b.stl"] });
    expect(planNewTags(both, [], [row("F/a", { metadataState: "blocked" }), plain], ["new"])).toEqual({ changes: [], left: ["a"] });
  });

  it("prefers an entered tag to one of the ZIP in a group that allows one tag per item", () => {
    const pack = row("F/a.zip", { tags: ["status:todo", "x"] });
    const item = row("F/a", { tags: ["status:failed"] });
    expect(planNewTags(added, [pack], [item], ["status:printed"], ["status:"]).changes).toEqual([{ asset: item, addTags: ["x", "status:printed"], removeTags: ["status:failed"] }]);
    expect(planNewTags(added, [pack], [item], ["new"], ["status:"]).changes).toEqual([{ asset: item, addTags: ["status:todo", "x", "new"], removeTags: [] }]);
  });
});

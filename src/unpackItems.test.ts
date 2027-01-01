import { describe, expect, it } from "vitest";
import type { Asset } from "./types";
import { isZip, planNotesCopy, planTagCopy, unpackBlock } from "./unpackItems";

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
    expect(planTagCopy(added, [zip], [item])).toEqual({ changes: [{ asset: item, addTags: ["x"], removeTags: [] }], left: [] });
    expect(planNotesCopy(added, [zip], [item])).toEqual({ changes: [{ asset: item, notes: "own\nfrom a friend" }], left: [] });
    const same = { ...item, tags: ["x", "y"], notes: "from a friend" };
    expect(planTagCopy(added, [zip], [same]).changes).toEqual([]);
    expect(planNotesCopy(added, [zip], [same]).changes).toEqual([]);
  });

  it("names items that can't get them, and skips ZIP files without any", () => {
    expect(planTagCopy(added, [zip], [])).toEqual({ changes: [], left: ["a"] });
    expect(planTagCopy(added, [zip], [row("F/a", { metadataState: "blocked" })]).left).toEqual(["a"]);
    expect(planTagCopy(added, [row("F/a.zip")], [])).toEqual({ changes: [], left: [] });
    expect(planTagCopy([{ ...added[0]!, source: null }], [zip], [])).toEqual({ changes: [], left: [] });
  });
});

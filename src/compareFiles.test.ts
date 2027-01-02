import { describe, expect, it } from "vitest";
import { ageAgainst, compareBlock, sizeAgainst, tagsOnlyOn } from "./compareFiles";
import type { Asset } from "./types";

const file = (name: string, more: Partial<Asset> = {}): Asset => ({ id: `path:${name}`, name, relativePath: name, kind: "file", extension: name.split(".").pop() ?? null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged", ...more });

describe("compareFiles", () => {
  it("takes two files that both have a preview", () => {
    expect(compareBlock([file("a.stl"), file("b.png")])).toBeNull();
    expect(compareBlock([file("a.stl")])).toContain("two files");
    expect(compareBlock([file("a.stl"), file("b.stl"), file("c.stl")])).toContain("two files");
    expect(compareBlock([file("a.stl"), file("b", { kind: "folder", extension: null })])).toContain("Only files");
    expect(compareBlock([file("a.stl"), file("b.stl", { status: "missing" })])).toContain("Only files");
    expect(compareBlock([file("a.stl"), file("b.qqq")])).toContain("no preview");
  });

  it("says what differs", () => {
    const a = file("a.stl", { tags: ["Status:Printed", "pla"], modifiedAt: "2027-01-02T10:00:00Z", sizeBytes: 10 });
    const b = file("b.stl", { tags: ["status:printed"], modifiedAt: "2027-01-02T09:00:00Z", sizeBytes: 10 });
    expect([...tagsOnlyOn(a, b)]).toEqual(["pla"]);
    expect([...tagsOnlyOn(b, a)]).toEqual([]);
    expect([ageAgainst(a, b), ageAgainst(b, a), ageAgainst(a, a), ageAgainst(a, file("c"))]).toEqual(["newer", "older", null, null]);
    expect([sizeAgainst(a, b), sizeAgainst(a, file("c")), sizeAgainst(a, file("c", { sizeBytes: 0 }))]).toEqual(["same size", null, "larger"]);
  });
});

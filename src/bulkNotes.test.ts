import { describe, expect, it } from "vitest";
import { additionSummary, planNotesAddition } from "./bulkNotes";
import type { Asset } from "./types";

const row = (name: string, notes?: string, over: Partial<Asset> = {}): Asset => ({
  id: `path:${name}`, name, relativePath: name, kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1,
  tags: [], status: "untagged", metadataId: null, metadataState: "none", metadataRevision: "r", ...(notes === undefined ? {} : { notes }), ...over,
});
const added = (typed: string, old?: string) => planNotesAddition(typed, [row("a.stl", old)]).changes[0]?.notes;

describe("planNotesAddition", () => {
  it("puts the text on a new line below the old notes and leaves those alone", () => {
    expect(added("new")).toBe("new");
    expect(added("new", "")).toBe("new");
    expect(added("new", "  old ")).toBe("  old \nnew");
    expect(added("new", "old\n")).toBe("old\nnew");
    expect(added("new", "old\r\ntwo\r\n")).toBe("old\r\ntwo\r\nnew");
  });

  it("drops spaces and empty lines around the text, but not inside", () => {
    expect(added("\n  Dòng một\n\nline two \n")).toBe("Dòng một\n\nline two");
    expect(planNotesAddition(" \n ", [row("a.stl")])).toMatchObject({ changes: [], skipped: 0 });
  });

  it("skips items that have the text as whole lines", () => {
    for (const old of ["Printed", "x\nPrinted\ny", "x\r\nPrinted\r\n"]) expect(planNotesAddition("Printed", [row("a.stl", old)])).toMatchObject({ changes: [], skipped: 1 });
    for (const old of ["Printed twice", "Not Printed", "printed"]) expect(added("Printed", old)).toBe(`${old}\nPrinted`);
    expect(planNotesAddition("one\ntwo", [row("a.stl", "one\none\r\ntwo")]).skipped).toBe(1);
    expect(added("one\ntwo", "one\nx\ntwo")).toBe("one\nx\ntwo\none\ntwo");
  });

  it("names items whose notes would pass 64 KiB, counted in bytes", () => {
    const full = "é".repeat(32 * 1024 - 1);
    expect(added("x", full)).toBe(`${full}\nx`);
    const plan = planNotesAddition("xy", [row("a.stl", full), row("b.stl")]);
    expect(plan.tooLong.map(({ name }) => name)).toEqual(["a.stl"]);
    expect(plan.changes).toHaveLength(1);
  });

  it("names items that can't be changed, also before anything is typed", () => {
    const targets = [row("a.stl", undefined, { status: "missing" }), row("b.stl", undefined, { metadataState: "blocked" }), row("c.stl")];
    for (const text of ["", "new"]) expect(planNotesAddition(text, targets).blocked).toHaveLength(2);
    expect(planNotesAddition("new", targets).changes.map(({ asset }) => asset.name)).toEqual(["c.stl"]);
  });
});

describe("additionSummary", () => {
  it("counts first notes, notes kept and items skipped", () => {
    const rows = (count: number, notes?: string) => Array.from({ length: count }, (_, index) => row(`${notes}${index}`, notes));
    expect(additionSummary(planNotesAddition("new", [...rows(9), ...rows(3, "old"), ...rows(2, "new")]))).toBe("9 items get their first notes. 3 items keep their notes and get this text below them. 2 items already have this text and stay as they are.");
    expect(additionSummary(planNotesAddition("new", [row("a"), row("b", "old"), row("c", "new")]))).toBe("1 item gets its first notes. 1 item keeps its notes and gets this text below them. 1 item already has this text and stays as it is.");
    expect(additionSummary(planNotesAddition("", rows(2)))).toBe("");
  });
});

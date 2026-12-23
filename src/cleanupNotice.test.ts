import { describe, expect, it } from "vitest";
import { cleanupFailures, cleanupSuccesses, composeCleanupNotice, tagsLeftText } from "./cleanupNotice";
import type { ReconcileResult, ReconcileTally } from "./types";

const none: ReconcileTally = { count: 0, first: null };
const run = (overrides: Partial<ReconcileResult> = {}): ReconcileResult => (
  { status: "done", moved: none, removed: none, restored: none, failedWrites: none, failedCopies: none, ...overrides }
);
const one = (path: string, to?: string): ReconcileTally => ({ count: 1, first: to === undefined ? { path } : { path, to } });
const texts = (lines: { text: string }[]) => lines.map((line) => line.text);
const at = new Date(2026, 11, 23, 14, 32).getTime();

describe("reconcile notice texts", () => {
  it("reconcile: names one moved, removed and restored item", () => {
    expect(texts(cleanupSuccesses(run({ moved: one("Figures/a.stl", "Figures/b.stl"), removed: one("Figures/c.stl"), restored: one("d.stl") }), "Library")))
      .toEqual(["Moved tags from a.stl to b.stl.", "Removed the entry for c.stl.", "Restored tags for d.stl."]);
  });

  it("reconcile: shows paths when a moved item changed folders", () => {
    expect(texts(cleanupSuccesses(run({ moved: one("a.stl", "Figures/a.stl") }), "Library"))).toEqual(["Moved tags from a.stl to Figures/a.stl."]);
    expect(texts(cleanupSuccesses(run({ moved: one("Old/a.stl", "New/b.stl") }), "Library"))).toEqual(["Moved tags from Old/a.stl to New/b.stl."]);
  });

  it("reconcile: counts several items and names the first", () => {
    const several = run({
      moved: { count: 5, first: { path: "a.stl", to: "b.stl" } },
      removed: { count: 3, first: { path: "Figures/c.stl" } },
      restored: { count: 2, first: { path: "d.stl" } },
    });
    expect(texts(cleanupSuccesses(several, "Library"))).toEqual([
      "Moved tags for 5 items, including a.stl to b.stl.",
      "Removed the entries for 3 items, including c.stl.",
      "Restored tags for 2 items, including d.stl.",
    ]);
  });

  it("reconcile: names the folder that can't be written, and the library for its root", () => {
    expect(texts(cleanupFailures(run({ failedWrites: one("Models/Figures") }), "My prints")))
      .toEqual(["Couldn't update tags in Figures. Check that the folder can be written to."]);
    expect(texts(cleanupFailures(run({ failedWrites: one(".") }), "My prints")))
      .toEqual(["Couldn't update tags in My prints. Check that the folder can be written to."]);
    expect(texts(cleanupFailures(run({ failedCopies: one(".") }), "My prints")))
      .toEqual(["Couldn't save a copy of the tags on this computer, so those tags were not changed."]);
  });

  it("reconcile: says nothing for a run that did nothing", () => {
    expect(cleanupSuccesses(run(), "Library")).toEqual([]);
    expect(cleanupFailures(run(), "Library")).toEqual([]);
    expect(composeCleanupNotice(null, null)).toBeNull();
  });

  it("reconcile: stamps the first success with its time", () => {
    const lines = cleanupSuccesses(run({ removed: one("c.stl"), restored: one("d.stl") }), "Library");
    expect(composeCleanupNotice({ at, lines }, null)).toEqual({
      at,
      outcomes: [{ failed: false, text: "At 14:32: Removed the entry for c.stl." }, { failed: false, text: "Restored tags for d.stl." }],
      moreText: null,
    });
  });

  it("reconcile: shows two outcomes, failures first, and counts the items of the rest", () => {
    const success = cleanupSuccesses(run({ moved: one("a.stl", "b.stl"), removed: { count: 3, first: { path: "c.stl" } }, restored: one("d.stl") }), "Library");
    expect(composeCleanupNotice({ at, lines: success }, null)?.moreText).toBe("1 more change.");
    const failure = cleanupFailures(run({ failedWrites: one("Figures"), failedCopies: one(".") }), "Library");
    const notice = composeCleanupNotice({ at, lines: success }, { at: at - 60_000, lines: failure });
    expect(notice?.outcomes).toEqual(failure.map((line) => ({ failed: true, text: line.text })));
    expect(notice?.moreText).toBe("5 more changes.");
    expect(notice?.at).toBe(at);
  });

  it("reconcile: says which tags entries a Delete left", () => {
    expect(tagsLeftText(["a.stl"])).toBe("The tags entry for a.stl couldn't be removed. If it still shows as Missing, use Remove missing entry.");
    expect(tagsLeftText(["a.stl", "b.stl", "c.stl"])).toBe("The tags entries for a.stl and 2 more couldn't be removed. If they still show as Missing, use Remove missing entry.");
  });
});

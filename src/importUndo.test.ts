import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { importLeftOut, importNotice, importUndoneText, remainingImportUndo } from "./importUndo";
import type { BackupImportItem, BackupImportResult, UndoImportResult } from "./types";

const golden = JSON.parse(readFileSync(resolve("fixtures/undo-import-result.json"), "utf8")) as UndoImportResult;
const file = (path: string): BackupImportItem => ({ path, kind: "file" });
const imported = (written: BackupImportItem[], undoId: string | null = "u1"): BackupImportResult => ({ libraryId: "l", written, failed: [], unattempted: [], failingSidecar: null, error: null, undoId, settings: { searches: 0, categories: 0, left: false }, libraryState: null });

const nothing: UndoImportResult = { libraryId: "l", undone: [], leftAlone: [], notUndone: [], error: null, settings: { searches: 0, categories: 0, left: false }, keptSearches: [], libraryState: null };

describe("importNotice", () => {
  it("names one item and counts several", () => {
    expect(importNotice(imported([file("F/a.stl")]))!.text).toBe("Imported a backup into a.stl");
    expect(importNotice(imported([file("."), file("b.stl")]))!.text).toBe("Imported a backup into 2 items");
    expect(importNotice(imported([{ path: ".", kind: "folder" }]))!.text).toBe("Imported a backup into the library folder");
    expect(importUndoneText({ ...nothing, undone: [file("F/a.stl")] })).toBe("Undone: imported a backup into a.stl");
  });

  it("is silent when nothing was written, and offers no undo without an ID", () => {
    expect(importNotice(imported([], null))).toBeNull();
    expect(importNotice(imported([file("a.stl")], null))).toEqual({ text: "Imported a backup into a.stl", undo: null });
  });

  it("counts saved searches and pinned categories, without those that are zero", () => {
    const notice = (written: BackupImportItem[], searches: number, categories: number) => importNotice({ ...imported(written), settings: { searches, categories, left: false } });
    expect(notice([file("a.stl")], 3, 1)!.text).toBe("Imported a backup: 1 item, 3 saved searches, 1 pinned category");
    expect(notice([], 1, 0)!.text).toBe("Imported a backup: 1 saved search");
    expect(notice([], 0, 2)!.undo).toEqual({ kind: "import", undoId: "u1", items: [], searches: 0, categories: 2, restored: false });
    expect(importUndoneText({ ...nothing, settings: { searches: 1, categories: 2, left: false } })).toBe("Undone: imported a backup: 1 saved search, 2 pinned categories");
    expect(importUndoneText(nothing)).toBeNull();
  });
});

it("keeps what a stopped undo did not reach", () => {
  const { undo } = importNotice(imported([file("a.stl"), file("b.stl")]))!;
  expect(remainingImportUndo(undo!, { ...golden, notUndone: [file("b.stl")] })).toEqual({ kind: "import", undoId: "u1", items: [file("b.stl")], searches: 0, categories: 0, restored: false });
  expect(remainingImportUndo(undo!, golden)).toBeNull();
  const both = { ...undo!, searches: 2, categories: 1 };
  const left = { searches: 0, categories: 0, left: true };
  expect(remainingImportUndo(both, { ...nothing, settings: left })).toEqual({ ...both, items: [] });
  expect(remainingImportUndo(both, { ...nothing, notUndone: [file("b.stl")], settings: left })).toEqual({ ...both, items: [file("b.stl")] });
});

it("says why an item was left alone", () => {
  expect(importLeftOut({ ...golden, leftAlone: [...golden.leftAlone, { path: ".", reason: "gone" }] }).map(({ relativePath, reason }) => [relativePath, reason])).toEqual([
    ["a.stl", "Changed since the import"], ["sub/deep", "Its metadata can't be read"], ["sub/deep/d.stl", "Its metadata can't be read"], ["Library folder", "Its metadata is no longer there"],
  ]);
});

it("speaks of a restore after a restore", () => {
  const notice = importNotice(imported([file("F/a.stl")]), true)!;
  expect(notice.text).toBe("Restored a.stl from a backup");
  expect(notice.undo!.restored).toBe(true);
  expect(importNotice(imported([file("a.stl"), file("b.stl")]), true)!.text).toBe("Restored 2 items from a backup");
  expect(importUndoneText({ ...nothing, undone: [file("a.stl"), file("b.stl")] }, true)).toBe("Undone: restored 2 items from a backup");
  expect(importLeftOut({ ...nothing, leftAlone: [{ path: "a.stl", reason: "changed" }] }, true)[0]!.reason).toBe("Changed since the restore");
});

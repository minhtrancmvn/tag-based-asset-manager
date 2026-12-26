import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { importLeftOut, importNotice, importUndoneText, remainingImportUndo } from "./importUndo";
import type { BackupImportItem, BackupImportResult, UndoImportResult } from "./types";

const golden = JSON.parse(readFileSync(resolve("fixtures/undo-import-result.json"), "utf8")) as UndoImportResult;
const file = (path: string): BackupImportItem => ({ path, kind: "file" });
const imported = (written: BackupImportItem[], undoId: string | null = "u1"): BackupImportResult => ({ libraryId: "l", written, failed: [], unattempted: [], failingSidecar: null, error: null, undoId });

describe("importNotice", () => {
  it("names one item and counts several", () => {
    expect(importNotice(imported([file("F/a.stl")]))!.text).toBe("Imported a backup into a.stl");
    expect(importNotice(imported([file("."), file("b.stl")]))!.text).toBe("Imported a backup into 2 items");
    expect(importNotice(imported([{ path: ".", kind: "folder" }]))!.text).toBe("Imported a backup into the library folder");
    expect(importUndoneText([file("F/a.stl")])).toBe("Undone: imported a backup into a.stl");
  });

  it("is silent when nothing was written, and offers no undo without an ID", () => {
    expect(importNotice(imported([], null))).toBeNull();
    expect(importNotice(imported([file("a.stl")], null))).toEqual({ text: "Imported a backup into a.stl", undo: null });
  });
});

it("keeps what a stopped undo did not reach", () => {
  const { undo } = importNotice(imported([file("a.stl"), file("b.stl")]))!;
  expect(remainingImportUndo(undo!, { ...golden, notUndone: [file("b.stl")] })).toEqual({ kind: "import", undoId: "u1", items: [file("b.stl")] });
  expect(remainingImportUndo(undo!, golden)).toBeNull();
});

it("says why an item was left alone", () => {
  expect(importLeftOut({ ...golden, leftAlone: [...golden.leftAlone, { path: ".", reason: "gone" }] }).map(({ relativePath, reason }) => [relativePath, reason])).toEqual([
    ["a.stl", "Changed since the import"], ["sub/deep", "Its metadata can't be read"], ["sub/deep/d.stl", "Its metadata can't be read"], ["Library folder", "Its metadata is no longer there"],
  ]);
});

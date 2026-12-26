import { describe, expect, it } from "vitest";
import { notesNotice, planNotesUndo, type NotesUndo } from "./notesUndo";
import type { Asset } from "./types";

const row = (notes?: string, over: Partial<Asset> = {}): Asset => ({
  id: "path:a.stl", name: "a.stl", relativePath: "a.stl", kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1,
  tags: [], status: "ready", metadataId: "id-a", metadataState: "valid", metadataRevision: "r", ...(notes === undefined ? {} : { notes }), ...over,
});
const byId = (...rows: Asset[]) => new Map(rows.map((item) => [item.id, item]));
const edit = (before?: string, after?: string): NotesUndo => notesNotice(row(before), row(after))!.undo!;

describe("notesNotice", () => {
  it("says whether notes were added, changed or removed", () => {
    expect(notesNotice(row(), row("new"))).toMatchObject({ text: "Added notes to a.stl", undo: { doneText: "Undone: added notes to a.stl" } });
    expect(notesNotice(row("old"), row("new"))).toMatchObject({ text: "Changed the notes of a.stl", undo: { doneText: "Undone: changed the notes of a.stl" } });
    expect(notesNotice(row("old"), row())).toMatchObject({ text: "Removed the notes of a.stl", undo: { doneText: "Undone: removed the notes of a.stl" } });
  });

  it("is silent when the text stayed the same", () => {
    expect(notesNotice(row("same"), row("same", { metadataRevision: "r2" }))).toBeNull();
    expect(notesNotice(row(""), row())).toBeNull();
  });

  it("remembers the exact old text", () => {
    const text = "  Dòng một\r\nline two\n\n";
    expect(edit(text, "new").item.before).toBe(text);
  });

  it("offers no undo for old notes that native would refuse", () => {
    expect(notesNotice(row("é".repeat(32 * 1024)), row("new"))!.undo).not.toBeNull();
    expect(notesNotice(row("é".repeat(32 * 1024) + "x"), row("new"))).toEqual({ text: "Changed the notes of a.stl", undo: null });
  });
});

describe("planNotesUndo", () => {
  it("takes the current row, also when only its tags changed since", () => {
    const now = row("new", { tags: ["synced"], metadataRevision: "r9" });
    expect(planNotesUndo(edit("old", "new"), byId(now))).toEqual({ asset: now });
    expect(planNotesUndo(edit("old"), byId(row("")))).toMatchObject({ asset: { id: "path:a.stl" } });
  });

  it("has nothing to write when the old text is already back", () => {
    expect(planNotesUndo(edit("old", "new"), byId(row("old")))).toEqual({ asset: null });
    expect(planNotesUndo(edit(undefined, "new"), byId(row()))).toEqual({ asset: null });
  });

  it("refuses when it isn't safe", () => {
    const undo = edit("old", "new");
    expect(planNotesUndo(undo, byId(row("elsewhere")))).toEqual({ problem: "The notes of “a.stl” have changed since." });
    expect(planNotesUndo(undo, byId(row()))).toEqual({ problem: "The notes of “a.stl” have changed since." });
    for (const gone of [byId(), byId(row("new", { status: "missing" }))]) expect(planNotesUndo(undo, gone)).toEqual({ problem: "“a.stl” is no longer where it was." });
    for (const over of [{ metadataState: "blocked" as const }, { metadataRevision: undefined }]) expect(planNotesUndo(undo, byId(row("new", over)))).toEqual({ problem: "“a.stl” has a metadata problem. Fix it first." });
    for (const over of [{ kind: "folder" as const }, { metadataId: "id-b" }]) expect(planNotesUndo(undo, byId(row("new", over)))).toEqual({ problem: "Another item is now in the place of “a.stl”." });
  });
});

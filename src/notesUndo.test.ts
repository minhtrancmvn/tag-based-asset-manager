import { describe, expect, it } from "vitest";
import { notesNotice, planNotesUndo, remainingNotesUndo, type NotesUndo } from "./notesUndo";
import type { Asset } from "./types";

const row = (notes?: string, over: Partial<Asset> = {}): Asset => ({
  id: "path:a.stl", name: "a.stl", relativePath: "a.stl", kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1,
  tags: [], status: "ready", metadataId: "id-a", metadataState: "valid", metadataRevision: "r", ...(notes === undefined ? {} : { notes }), ...over,
});
const byId = (...rows: Asset[]) => new Map(rows.map((item) => [item.id, item]));
const edit = (before?: string, after?: string): NotesUndo => notesNotice([row(before)], [row(after)])!.undo!;

describe("notesNotice", () => {
  it("says whether notes were added, changed or removed", () => {
    expect(notesNotice([row()], [row("new")])).toMatchObject({ text: "Added notes to a.stl", undo: { doneText: "Undone: added notes to a.stl" } });
    expect(notesNotice([row("old")], [row("new")])).toMatchObject({ text: "Changed the notes of a.stl", undo: { doneText: "Undone: changed the notes of a.stl" } });
    expect(notesNotice([row("old")], [row()])).toMatchObject({ text: "Removed the notes of a.stl", undo: { doneText: "Undone: removed the notes of a.stl" } });
  });

  it("is silent when the text stayed the same", () => {
    expect(notesNotice([row("same")], [row("same", { metadataRevision: "r2" })])).toBeNull();
    expect(notesNotice([row("")], [row()])).toBeNull();
  });

  it("remembers the exact old text", () => {
    const text = "  Dòng một\r\nline two\n\n";
    expect(edit(text, "new").items[0]!.before).toBe(text);
  });

  it("offers no undo for old notes that native would refuse", () => {
    expect(notesNotice([row("é".repeat(32 * 1024))], [row("new")])!.undo).not.toBeNull();
    expect(notesNotice([row("é".repeat(32 * 1024) + "x")], [row("new")])).toEqual({ text: "Changed the notes of a.stl", undo: null });
  });
});

describe("planNotesUndo", () => {
  it("takes the current row, also when only its tags changed since", () => {
    const now = row("new", { tags: ["synced"], metadataRevision: "r9" });
    expect(planNotesUndo(edit("old", "new"), byId(now))).toEqual({ changes: [{ asset: now, notes: "old" }] });
    expect(planNotesUndo(edit("old"), byId(row("")))).toMatchObject({ changes: [{ asset: { id: "path:a.stl" }, notes: "old" }] });
  });

  it("has nothing to write when the old text is already back", () => {
    expect(planNotesUndo(edit("old", "new"), byId(row("old")))).toEqual({ changes: [] });
    expect(planNotesUndo(edit(undefined, "new"), byId(row()))).toEqual({ changes: [] });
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

describe("notes of several items", () => {
  const b = (notes?: string, over: Partial<Asset> = {}) => row(notes, { id: "path:b.stl", name: "b.stl", relativePath: "b.stl", metadataId: "id-b", ...over });
  const c = (notes?: string) => row(notes, { id: "path:c.stl", name: "c.stl", relativePath: "c.stl", metadataId: "id-c" });

  it("is one offer that remembers each item's own text, without items that stayed the same", () => {
    const notice = notesNotice([row("old"), b(), c("same")], [row("old\nnew"), b("new"), c("same")])!;
    expect(notice).toMatchObject({ text: "Added notes to 2 items", undo: { doneText: "Undone: added notes to 2 items" } });
    const now = [row("old\nnew"), b("new", { tags: ["synced"] })] as const;
    expect(planNotesUndo(notice.undo!, byId(...now))).toEqual({ changes: [{ asset: now[0], notes: "old" }, { asset: now[1], notes: "" }] });
  });

  it("adds a second try to the first one", () => {
    const first = notesNotice([row("old"), b(), c()], [row("old\nnew")])!.undo;
    const second = notesNotice([b(), c()], [b("new"), c("new")], first)!;
    expect(second.text).toBe("Added notes to 3 items");
    expect(second.undo!.items.map((item) => item.before)).toEqual(["old", "", ""]);
    // Written twice by the same dialog: the oldest text comes back, unless someone else wrote in between.
    expect(notesNotice([row("old\nnew")], [row("old\nnew\nmore")], first)!.undo!.items[0]).toMatchObject({ before: "old", after: "old\nnew\nmore" });
    expect(notesNotice([row("synced")], [row("synced\nmore")], first)!.undo!.items[0]).toMatchObject({ before: "synced", after: "synced\nmore" });
  });

  it("refuses all of them when one changed since, and skips what is already back", () => {
    const { undo } = notesNotice([row("old"), b()], [row("new"), b("new")])!;
    expect(planNotesUndo(undo!, byId(row("new"), b("elsewhere")))).toEqual({ problem: "The notes of “b.stl” have changed since." });
    expect(planNotesUndo(undo!, byId(row("new"), b()))).toMatchObject({ changes: [{ notes: "old" }] });
  });

  it("keeps what an undo that stopped halfway left", () => {
    const { undo } = notesNotice([row("old"), b()], [row("new"), b("new")])!;
    const changes = [{ asset: row("new"), notes: "old" }, { asset: b("new"), notes: "" }];
    expect(remainingNotesUndo(undo!, changes, { assets: [row("old")], error: null })!.items.map((item) => item.name)).toEqual(["b.stl"]);
    expect(remainingNotesUndo(undo!, changes, { assets: [row("old"), b()], error: null })).toBeNull();
  });
});

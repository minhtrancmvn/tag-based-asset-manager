import { describe, expect, it } from "vitest";
import type { UndoNotice } from "./moveUndo";
import { afterTagRename, finishUndo, MAX_EARLIER, NO_HISTORY, noteChange, replaceNotice, type UndoHistory } from "./undoHistory";

const tags = (text: string): UndoNotice => ({ text, undo: { kind: "tags", items: [], doneText: `Undone: ${text}` } });
const other = (kind: "delete" | "tag-rename", text: string) => ({ text, undo: { kind } } as unknown as UndoNotice);
const after = (...notices: UndoNotice[]) => notices.reduce<UndoHistory>((history, notice) => noteChange(history, notice), NO_HISTORY);

describe("several steps of Undo", () => {
  it("offers the change before the one just taken back", () => {
    let history = after(tags("a"), tags("b"), tags("c"));
    history = finishUndo(history, "Undone: c");
    expect(history.now).toMatchObject({ text: "Undone: c", next: "b", undo: { doneText: "Undone: b" } });
    // A new change between two steps comes first, and the older one keeps its own words.
    history = finishUndo(noteChange(history, tags("d")), "Undone: d");
    expect(history.now).toMatchObject({ next: "b" });
    history = finishUndo(finishUndo(history, "Undone: b"), "Undone: a");
    expect(history).toEqual({ now: { text: "Undone: a", undo: null }, earlier: [] });
  });

  it("keeps the steps below a Delete, but not a Delete below another change", () => {
    expect(finishUndo(after(tags("a"), other("delete", "b")), "back").now).toMatchObject({ next: "a" });
    expect(after(tags("a"), other("delete", "b"), tags("c")).earlier).toEqual([]);
  });

  it("starts again after a change that stays, and when the line is closed", () => {
    expect(after(tags("a"), { text: "b", undo: null }).earlier).toEqual([]);
    expect(replaceNotice(after(tags("a"), tags("b")), null)).toEqual(NO_HISTORY);
  });

  it("counts two tries of one dialog as one step", () => {
    expect(noteChange(after(tags("a"), tags("b")), tags("b and c"), true)).toMatchObject({ now: { text: "b and c" }, earlier: [{ text: "a" }] });
  });

  it("takes tag edits back after a tag rename only once the rename is", () => {
    const renamed = after(tags("a"), other("tag-rename", "b"));
    expect(afterTagRename(renamed, false)).toBe(renamed);
    expect(afterTagRename(renamed, true)).toEqual(NO_HISTORY);
    expect(afterTagRename(after(tags("a")), false)).toEqual(NO_HISTORY);
    expect(afterTagRename(after(tags("a"), other("delete", "b")), true)).toMatchObject({ now: { text: "b" }, earlier: [] });
  });

  it("keeps a limited number", () => {
    expect(after(...Array.from({ length: 40 }, (_, index) => tags(String(index)))).earlier).toHaveLength(MAX_EARLIER);
  });
});

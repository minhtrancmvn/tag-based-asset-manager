import { describe, expect, it } from "vitest";
import { isLibraryMoveComplete, libraryMoveNotice, movePercent, remainingLibraryUndo } from "./libraryMove";
import type { Asset, LibraryMoveResult } from "./types";

const result = (over: Partial<LibraryMoveResult> = {}): LibraryMoveResult => ({ moved: [], notMoved: [], inBoth: [], tagsLeftThere: [], oldEntriesLeft: false, error: null, undoId: "u", ...over });
const went = (from: string, to: string) => ({ assetId: `path:${from}`, from, to });

describe("libraryMoveNotice", () => {
  it("names one item and counts its subtitles", () => {
    const notice = libraryMoveNotice([{ id: "path:film.srt" } as Asset], result({ moved: [went("film.mp4", "Films/film.mp4"), went("film.srt", "Films/film.srt")] }), "Archive");
    expect(notice?.text).toBe("Moved film.mp4 with 1 subtitle file to Archive / Films");
    expect(notice?.undo).toMatchObject({ undoId: "u", items: [{ id: "path:Films/film.mp4", relativePath: "film.mp4" }, { id: "path:Films/film.srt" }], doneText: "Moved film.mp4 with 1 subtitle file back from Archive" });
  });
  it("counts several, names only the library for its own folder, and offers no Undo without an ID", () => {
    expect(libraryMoveNotice([], result({ moved: [went("F/a", "a"), went("G/b", "b")], undoId: null }), "Archive")).toEqual({ text: "Moved 2 items to Archive", undo: null });
  });
  it("says nothing when nothing moved", () => {
    expect(libraryMoveNotice([], result({ notMoved: ["path:a"] }), "Archive")).toBeNull();
  });
});

it("keeps only the items that didn't go back", () => {
  const { undo } = libraryMoveNotice([], result({ moved: [went("a", "a"), went("b", "b")] }), "Archive")!;
  expect(remainingLibraryUndo(undo!, result({ notMoved: ["path:b"] }))?.items).toEqual([{ id: "path:b", relativePath: "b" }]);
  expect(remainingLibraryUndo(undo!, result({ notMoved: ["path:b"], undoId: null }))).toBeNull();
  expect(remainingLibraryUndo(undo!, result())).toBeNull();
});

it("is complete only when nothing is left to tell", () => {
  expect(isLibraryMoveComplete(result())).toBe(true);
  for (const over of [{ notMoved: ["x"] }, { inBoth: [went("a", "a")] }, { tagsLeftThere: ["a"] }, { oldEntriesLeft: true }]) expect(isLibraryMoveComplete(result(over))).toBe(false);
});

it("reaches 100 percent only while finishing", () => {
  expect(movePercent({ runId: "r", doneBytes: 0, totalBytes: 0, finishing: false })).toBe(0);
  expect(movePercent({ runId: "r", doneBytes: 20, totalBytes: 20, finishing: false })).toBe(99);
  expect(movePercent({ runId: "r", doneBytes: 20, totalBytes: 20, finishing: true })).toBe(100);
});

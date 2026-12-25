import { describe, expect, it } from "vitest";
import { moveNotice, planUndo, remainingUndo } from "./moveUndo";
import type { Asset, AssetMoveResult } from "./types";

const row = (relativePath: string, over: Partial<Asset> = {}): Asset => ({
  id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1,
  tags: [], status: "untagged", metadataState: "none", metadataRevision: "r", ...over,
});
const dir = (path: string, over: Partial<Asset> = {}) => row(path, { kind: "folder", extension: null, ...over });
const move = (from: string, to: string) => ({ assetId: `path:${from}`, from, to, newId: `path:${to}` });
const result = (moved: ReturnType<typeof move>[], over: Partial<AssetMoveResult> = {}): AssetMoveResult => ({ moved, notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null, ...over });
const byId = (...rows: Asset[]) => new Map(rows.map((item) => [item.id, item]));

describe("moveNotice", () => {
  it("names one item or the count, and the folder", () => {
    const one = moveNotice("move", [row("F/a.stl", { metadataId: "u1" })], [], result([move("F/a.stl", "Models/a.stl")]), "Workshop")!;
    expect(one.text).toBe("Moved a.stl to Models");
    expect(one.undo).toEqual({ kind: "move", items: [{ id: "path:Models/a.stl", name: "a.stl", kind: "file", metadataId: "u1" }], backTo: "F", doneText: "Moved a.stl back to F" });
    const two = moveNotice("move", [row("a.stl"), row("b.stl")], [], result([move("a.stl", "M/N/a.stl"), move("b.stl", "M/N/b.stl")]), "Workshop")!;
    expect(two.text).toBe("Moved 2 items to M/N");
    expect(two.undo).toMatchObject({ backTo: "." });
    expect(two.undo!.doneText).toBe("Moved 2 items back to Workshop");
    expect(moveNotice("move", [row("M/a.stl")], [], result([move("M/a.stl", "a.stl")]), "Workshop")!.text).toBe("Moved a.stl to Workshop");
  });

  it("remembers the old name without a file's extension, and a folder's whole name", () => {
    expect(moveNotice("rename", [row("F/a.stl")], [], result([move("F/a.stl", "F/b.stl")]), "W")).toMatchObject({ text: "Renamed a.stl to b.stl", undo: { items: [{ oldStem: "a" }], doneText: "Renamed b.stl back to a.stl" } });
    expect(moveNotice("rename", [dir("v1.2")], [], result([move("v1.2", "v2")]), "W")!.undo).toMatchObject({ items: [{ oldStem: "v1.2" }] });
  });

  it("covers only what moved when the move stopped halfway", () => {
    const notice = moveNotice("move", [row("a.stl"), row("b.stl")], [], result([move("a.stl", "M/a.stl")], { notMoved: ["path:b.stl"], error: { message: "stopped" } as never }), "W")!;
    expect(notice.text).toBe("Moved a.stl to M");
    expect(notice.undo!.items.map((item) => item.id)).toEqual(["path:M/a.stl"]);
  });

  it.each([
    ["nothing moved", result([])],
    ["tags stayed behind", result([move("a.stl", "M/a.stl")], { leftElsewhere: [move("b.stl", "M/b.stl")] })],
    ["the old folder kept entries", result([move("a.stl", "M/a.stl")], { oldEntriesLeft: true })],
    ["items came from several folders", result([move("a.stl", "M/a.stl"), move("X/c.stl", "M/c.stl")])],
  ])("offers nothing when %s", (_what, done) => {
    expect(moveNotice("move", [row("a.stl"), row("b.stl"), row("X/c.stl")], [], done, "W")).toBeNull();
  });

  it("offers nothing for an old name the app wouldn't accept", () => {
    expect(moveNotice("rename", [row("what?.stl")], [], result([move("what?.stl", "what.stl")]), "W")).toEqual({ text: "Renamed what?.stl to what.stl", undo: null });
  });
});

describe("planUndo", () => {
  const undo = moveNotice("move", [row("F/a.stl", { metadataId: "u1" })], [], result([move("F/a.stl", "M/a.stl")]), "W")!.undo!;
  const there = row("M/a.stl", { metadataId: "u1" });

  it("gives the current rows and the old folder", () => {
    const tagged = { ...there, tags: ["new"] };
    expect(planUndo(undo, byId(dir("F"), tagged))).toEqual({ kind: "move", targets: [tagged], folder: dir("F") });
    const rename = moveNotice("rename", [row("a.stl")], [], result([move("a.stl", "b.stl")]), "W")!.undo!;
    // It got its first tag since, and with it an ID.
    expect(planUndo(rename, byId(row("b.stl", { metadataId: "new" })))).toMatchObject({ kind: "rename", renames: [{ newName: "a", subtitles: [] }] });
  });

  it.each([
    ["gone", byId(dir("F")), "“a.stl” is no longer where it was put."],
    ["missing", byId(dir("F"), { ...there, status: "missing" }), "“a.stl” is no longer where it was put."],
    ["blocked", byId(dir("F"), { ...there, metadataState: "blocked" }), "“a.stl” has a metadata problem. Fix it first."],
    ["another item", byId(dir("F"), { ...there, metadataId: "u2" }), "Another item is now in the place of “a.stl”."],
    ["another kind", byId(dir("F"), { ...there, kind: "folder" }), "Another item is now in the place of “a.stl”."],
    ["without its folder", byId(there), "The folder “F” is no longer in the library."],
    ["with a missing folder", byId(dir("F", { status: "missing" }), there), "The folder “F” is no longer in the library."],
  ] as const)("refuses when the item or folder is %s", (_what, rows, problem) => {
    expect(planUndo(undo, rows)).toEqual({ problem });
  });
});

describe("subtitles that went along", () => {
  const film = row("F/film.mp4", { metadataId: "u1" });
  const subs = [row("F/film.srt"), row("F/film.en.srt")];

  it("are counted beside the one video, and undone with it", () => {
    const renamed = moveNotice("rename", [film], subs, result([move("F/film.mp4", "F/trip.mp4"), move("F/film.srt", "F/trip.srt"), move("F/film.en.srt", "F/trip.en.srt")]), "W")!;
    expect(renamed.text).toBe("Renamed film.mp4 to trip.mp4 with 2 subtitle files");
    expect(renamed.undo).toMatchObject({ doneText: "Renamed trip.mp4 back to film.mp4 with 2 subtitle files", items: [{ name: "trip.mp4", oldStem: "film" }, { name: "trip.srt", oldStem: "film" }, { name: "trip.en.srt", oldStem: "film.en" }] });
    const one = moveNotice("move", [film], subs.slice(1), result([move("F/film.mp4", "G/film.mp4"), move("F/film.en.srt", "G/film.en.srt")]), "W")!;
    expect([one.text, one.undo!.doneText]).toEqual(["Moved film.mp4 to G with 1 subtitle file", "Moved film.mp4 back to F with 1 subtitle file"]);
    expect(moveNotice("move", [film, row("F/a.stl")], subs.slice(1), result([move("F/film.mp4", "G/film.mp4"), move("F/a.stl", "G/a.stl"), move("F/film.en.srt", "G/film.en.srt")]), "W")!.text).toBe("Moved 3 items to G");
  });

  it("can go back after their video did", () => {
    const undo = moveNotice("rename", [film], subs, result([move("F/film.mp4", "F/trip.mp4"), move("F/film.srt", "F/trip.srt")]), "W")!.undo!;
    expect(remainingUndo(undo, result([move("F/trip.mp4", "F/film.mp4")], { notMoved: ["path:F/trip.srt"] }))!.items.map((item) => item.name)).toEqual(["trip.srt"]);
    expect(remainingUndo(undo, result([], { notMoved: ["path:F/trip.mp4", "path:F/trip.srt"] }))).toEqual(undo);
  });
});

it("gives each of several renamed items its own old name", () => {
  const done = result([move("F/a.stl", "F/m 1.stl"), move("F/v1.2", "F/m 2"), move("F/film.mp4", "F/m 3.mp4"), move("F/film.srt", "F/m 3.srt")]);
  const notice = moveNotice("rename", [row("F/a.stl"), dir("F/v1.2"), row("F/film.mp4")], [row("F/film.srt")], done, "W")!;
  expect([notice.text, notice.undo!.doneText]).toEqual(["Renamed 4 items", "Renamed 4 items back"]);
  const plan = planUndo(notice.undo!, byId(row("F/m 1.stl"), dir("F/m 2"), row("F/m 3.mp4"), row("F/m 3.srt")));
  expect("renames" in plan && plan.renames.map(({ asset, newName }) => [asset.name, newName])).toEqual([["m 1.stl", "a"], ["m 2", "v1.2"], ["m 3.mp4", "film"], ["m 3.srt", "film"]]);
});

it("keeps what didn't go back", () => {
  const undo = moveNotice("move", [row("a.stl"), row("b.stl")], [], result([move("a.stl", "M/a.stl"), move("b.stl", "M/b.stl")]), "W")!.undo!;
  const back = result([move("M/a.stl", "a.stl")], { notMoved: ["path:M/b.stl"] });
  expect(remainingUndo(undo, back)!.items.map((item) => item.id)).toEqual(["path:M/b.stl"]);
  expect(remainingUndo(undo, { ...back, notMoved: [] })).toBeNull();
  expect(remainingUndo(undo, { ...back, oldEntriesLeft: true })).toBeNull();
});

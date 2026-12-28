import { describe, expect, it } from "vitest";
import { addedLeftNotice, deleteNotice, joinAdded, planAddedUndo, remainingDeleteUndo } from "./deleteUndo";
import type { TagUndo } from "./tagUndo";
import type { Asset } from "./types";

const row = (name: string): Asset => ({ id: `path:${name}`, name, relativePath: name, kind: "file", extension: null, modifiedAt: null, sizeBytes: 1, tags: [], status: "untagged" });
const film = row("film.mp4");
const other = row("other.mp4");
const subtitles = [row("film.srt"), row("film.en.srt")];

describe("the line after a Delete", () => {
  it.each<[string, Asset[], Asset[], string]>([
    ["one item", [film], [], "film.mp4"],
    ["a video with one subtitle file", [film, subtitles[0]!], subtitles, "film.mp4| with 1 subtitle file"],
    ["a video with two", [film, ...subtitles], subtitles, "film.mp4| with 2 subtitle files"],
    ["several videos", [film, other, ...subtitles], subtitles, "4 items"],
    ["subtitles that were selected themselves", [film, ...subtitles], [], "3 items"],
    ["a video whose subtitles were not reached", [film], subtitles, "film.mp4"],
  ])("names %s", (_name, moved, along, expected) => {
    const [what, extra = ""] = expected.split("|");
    const notice = deleteNotice(moved, along, "undo-1")!;
    expect(notice.text).toBe(`Moved ${what} to Trash / Recycle Bin${extra}`);
    expect(notice.undo!.doneText).toBe(`Brought back ${what}${extra}`);
  });

  it("says nothing when nothing moved, and offers nothing without native's name for it", () => {
    expect(deleteNotice([], subtitles, null)).toBeNull();
    expect(deleteNotice([film, ...subtitles], subtitles, null)).toEqual({ text: "Moved film.mp4 to Trash / Recycle Bin with 2 subtitle files", undo: null });
  });

  it.each<[string[], string | null]>([
    [["path:film.srt", "path:film.en.srt"], "Brought back 2 items"],
    [["path:film.en.srt"], "Brought back film.en.srt"],
    [["path:film.mp4", "path:film.srt"], "Brought back film.mp4 with 1 subtitle file"],
    [[], null],
  ])("knows what is left after an undo that stopped: %s", (notRestored, expected) => {
    const undo = deleteNotice([film, ...subtitles], subtitles, "undo-1")!.undo!;
    expect(remainingDeleteUndo(undo, { restored: [], notRestored, withoutTags: [], error: null })?.doneText ?? null).toBe(expected);
  });
});

describe("tags added before a Delete", () => {
  const item = (name: string, ...added: string[]): TagUndo["items"][number] => ({ id: `path:${name}`, name, kind: "file", metadataId: `id-${name}`, added, removed: [] });
  const added = (...items: TagUndo["items"]): TagUndo => ({ kind: "tags", items, doneText: "" });

  it("are in the same line and the same undo", () => {
    const notice = deleteNotice([film, other], [], "undo-1", added(item("a.mp4", "x")))!;
    expect(notice.text).toBe("Moved 2 items to Trash / Recycle Bin and added x to a.mp4");
    expect(notice.undo!.doneText).toBe("Brought back 2 items and removed x from a.mp4");
    const rest = remainingDeleteUndo(notice.undo!, { restored: [film.id], notRestored: [other.id], withoutTags: [], error: null })!;
    expect(rest.doneText).toBe("Brought back other.mp4 and removed x from a.mp4");
    expect(rest.added).toBe(notice.undo!.added);
    expect(addedLeftNotice(notice.undo!, added(item("a.mp4", "x", "y")))).toMatchObject({ text: "Brought back 2 items. Still added: 2 tags to a.mp4", undo: { kind: "tags", doneText: "Removed 2 tags from a.mp4" } });
  });
  it("get no undo when the files get none", () => {
    expect(deleteNotice([film], [], null, added(item("a", "x"), item("b", "x")))).toEqual({ text: "Moved film.mp4 to Trash / Recycle Bin and added x to 2 copies", undo: null });
  });
  it("add up over several tries", () => {
    expect(joinAdded(null, added(item("a", "x")))!.items).toEqual([item("a", "x")]);
    expect(joinAdded(added(item("a", "x"), item("b", "x")), added(item("b", "y"), item("c", "z")))!.items).toEqual([item("a", "x"), item("b", "x", "y"), item("c", "z")]);
  });
  it("go from every copy that is still the same, and only where they still are", () => {
    const now = (name: string, over: Partial<Asset> = {}): Asset => ({ ...row(name), tags: ["x", "own"], metadataId: `id-${name}`, metadataState: "valid", metadataRevision: "rev", ...over });
    const rows = [now("a"), now("b", { tags: ["own"] }), now("c", { metadataId: "other" })];
    const plan = planAddedUndo(added(item("a", "x"), item("b", "x"), item("c", "x"), item("gone", "x")), new Map(rows.map((asset) => [asset.id, asset])));
    expect(plan.changes).toEqual([{ asset: rows[0], addTags: [], removeTags: ["x"] }]);
    expect(plan.leftOut.map(({ relativePath }) => relativePath)).toEqual(["c", "gone"]);
  });
});

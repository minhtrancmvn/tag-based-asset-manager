import { describe, expect, it } from "vitest";
import { deleteNotice, remainingDeleteUndo } from "./deleteUndo";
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

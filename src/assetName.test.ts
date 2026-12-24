import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { nameProblem, sameName, splitName, subtitlesLeftBehind } from "./assetName";
import type { Asset } from "./types";

const names = JSON.parse(readFileSync(resolve("fixtures/asset-names.json"), "utf8")) as { allowed: string[]; refused: Record<string, string[]>; maxBytes: number };
const file = (path: string, status: Asset["status"] = "ready"): Asset => ({
  id: `path:${path}`, name: path.split("/").pop()!, relativePath: path, kind: "file", extension: path.split(".").pop()!, modifiedAt: null, sizeBytes: 1, tags: [], status,
});

describe("nameProblem", () => {
  it.each(names.allowed)("allows %j", (name) => expect(nameProblem(name)).toBeNull());
  it.each(Object.entries(names.refused).flatMap(([problem, list]) => list.map((name) => [name, problem])))("refuses %j as %s", (name, problem) => {
    expect(nameProblem(name!)).toBe(problem);
  });
  it("counts bytes, not characters", () => {
    expect(nameProblem("a".repeat(names.maxBytes))).toBeNull();
    expect(nameProblem("a".repeat(names.maxBytes + 1))).toBe("tooLong");
    expect(nameProblem("ồ".normalize("NFC").repeat(86))).toBe("tooLong");
  });
});

describe("splitName", () => {
  it.each([
    ["Flexi Dragon v2.3mf", "file", "Flexi Dragon v2", ".3mf"],
    ["archive.tar.gz", "file", "archive.tar", ".gz"],
    ["no extension", "file", "no extension", ""],
    [".hidden", "file", ".hidden", ""],
    ["ends with dot.", "file", "ends with dot.", ""],
    ["Version 1.2", "folder", "Version 1.2", ""],
  ] as const)("splits %j", (name, kind, stem, extension) => expect(splitName({ name, kind })).toEqual({ stem, extension }));
});

it("compares names without case and Unicode form", () => {
  expect(sameName("Rồng.STL".normalize("NFD"), "rồng.stl".normalize("NFC"))).toBe(true);
  expect(sameName("a.stl", "b.stl")).toBe(false);
});

describe("subtitlesLeftBehind", () => {
  const video = file("F/film.mp4");
  const all = [video, file("F/film.srt"), file("F/Film.en.VTT"), file("F/film2.srt"), file("G/film.srt"), file("F/film.txt"), file("F/film.de.srt", "missing")];
  it("names only the subtitles with the video's name in its folder", () => expect(subtitlesLeftBehind([video], all)).toEqual(["film.srt", "Film.en.VTT"]));
  it("leaves out the ones that are moved too", () => expect(subtitlesLeftBehind([video, all[1]!], all)).toEqual(["Film.en.VTT"]));
  it("says nothing for other files", () => expect(subtitlesLeftBehind([all[5]!], all)).toEqual([]));
});

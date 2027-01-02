import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { commonName, nameProblem, sameName, splitName, renamedSubtitle, subtitleLabel, subtitlesOf } from "./assetName";
import type { Asset } from "./types";

describe("commonName", () => {
  const common = (...names: string[]) => commonName(names.map((name) => ({ name, kind: "file" as const })));
  it.each([
    [["wing_left.stl", "wing_lower.stl"], "wing"],
    [["Dragon Body.stl", "dragon body supported.3mf"], "Dragon Body"],
    [["part-01.stl", "part-02.stl"], "part"],
    [["part1.stl", "part2.stl"], null],
    [["Gear (small).stl", "Gear (large).stl"], "Gear"],
    [["Gear.stl"], "Gear"],
    [["Gear.stl", "Gear.3mf"], "Gear"],
    [["a_1.stl", "a_2.stl"], null],
    [["cube.stl", "sphere.stl"], null],
    [["R\u00e4der vorn.stl", "Ra\u0308der hinten.stl"], "R\u00e4der"],
  ])("%j gives %j", (names, expected) => { expect(common(...names as string[])).toBe(expected); });
  it("takes the whole name of a folder", () => { expect(commonName([{ name: "v1.2", kind: "folder" }])).toBe("v1.2"); });
});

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

it("subtitle names match the fixture, which native uses too", () => {
  const { video, newName, belongs, others } = JSON.parse(readFileSync(resolve("fixtures/subtitle-names.json"), "utf8")) as { video: string; newName: string; belongs: { file: string; label: string; renamed: string }[]; others: string[] };
  for (const { file: name, label, renamed } of belongs) expect([subtitleLabel(video, name), renamedSubtitle(video, name, newName)]).toEqual([label, renamed]);
  for (const name of others) expect([name, subtitleLabel(video, name), renamedSubtitle(video, name, newName)]).toEqual([name, null, null]);
});

describe("subtitlesOf", () => {
  const video = file("F/film.mp4");
  const all = [video, file("F/film.srt"), file("F/Film.en.VTT"), file("F/film2.srt"), file("G/film.srt"), file("F/film.txt"), file("F/film.de.srt", "missing")];
  const of = (targets: Asset[], assets = all, block: (asset: Asset) => string | null = () => null) => {
    const { several, along, stay } = subtitlesOf(targets, assets, block);
    return { several, along: along.map((asset) => asset.name), stay };
  };
  it("finds only the video's own subtitles in its folder", () => expect(of([video])).toEqual({ several: false, along: ["film.srt", "Film.en.VTT"], stay: [] }));
  it("knows .ass and .ssa files", () => expect(of([video], [...all, file("F/film.ass"), file("F/film.en.SSA"), file("F/film.sub")]).along).toEqual(["film.srt", "Film.en.VTT", "film.ass", "film.en.SSA"]));
  it("leaves out the ones that are chosen too", () => expect(of([video, all[1]!]).along).toEqual(["Film.en.VTT"]));
  it("finds nothing for other files", () => expect(of([all[5]!])).toEqual({ several: false, along: [], stay: [] }));
  it("leaves a file that another video uses, unless that one goes too", () => {
    const mkv = file("F/film.mkv");
    expect(of([video], [...all, mkv])).toEqual({ several: false, along: [], stay: [{ name: "film.srt", reason: "another video uses it" }, { name: "Film.en.VTT", reason: "another video uses it" }] });
    expect(of([video, mkv], [...all, mkv])).toEqual({ several: true, along: ["film.srt", "Film.en.VTT"], stay: [] });
  });
  it("gives a file to the video with the closest name, as the player does", () => {
    const closer = file("F/film.en.mp4");
    expect(of([video], [...all, closer])).toEqual({ several: false, along: ["film.srt"], stay: [] });
    expect(of([closer], [...all, closer]).along).toEqual(["Film.en.VTT"]);
  });
  it("names what can't go along", () => expect(of([video], all, (asset) => asset.name === "film.srt" ? "it is broken" : null)).toEqual({ several: false, along: ["Film.en.VTT"], stay: [{ name: "film.srt", reason: "it is broken" }] }));
});

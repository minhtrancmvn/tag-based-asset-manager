import { describe, expect, it } from "vitest";
import { batchSubtitles, planRename, type RenameRule } from "./batchRename";
import type { Asset } from "./types";

const row = (name: string, over: Partial<Asset> = {}): Asset => ({
  id: `path:F/${name}`, name, relativePath: `F/${name}`, kind: "file", extension: name.split(".").pop()!, modifiedAt: null, sizeBytes: 1,
  tags: [], status: "untagged", metadataState: "none", metadataRevision: "r", ...over,
});
const dir = (name: string) => row(name, { kind: "folder", extension: null });
const names = (rule: RenameRule, items: Asset[], subtitles: Asset[] = [], siblings = [...items, ...subtitles]) => planRename(rule, items, subtitles, siblings).rows.map(({ newName }) => newName);
const replace = (find: string, replacement: string): RenameRule => ({ kind: "replace", find, replacement });
const number = (text: string, start = 1): RenameRule => ({ kind: "number", text, name: "new", start });

describe("replace text", () => {
  it("replaces every place, ignores case and leaves the extension alone", () => {
    expect(names(replace("stl", "x"), [row("stl Stl.stl"), dir("a.stl")])).toEqual(["x x.stl", "a.x"]);
    expect(names(replace("_final", ""), [row("dragon_FINAL_final.stl"), row("cat.stl")])).toEqual(["dragon.stl", "cat.stl"]);
    expect(names(replace("dragon", "Dragon"), [row("dragon.stl")])).toEqual(["Dragon.stl"]);
  });

  it("takes special characters as they are", () => {
    expect(names(replace("(1) [a] $^+.-/", "$& $1"), [row("x(1) [a] $^+.-/.stl")])[0]).toBe("x$& $1.stl");
  });

  it("finds accents in both Unicode forms, and keeps the bytes of a name without a match", () => {
    const apart = "ro\u0302\u0300ng nho".normalize("NFD");
    expect(names(replace("rồng", "Cá"), [row(`${apart}.stl`)])).toEqual(["Cá nho.stl"]);
    const plan = planRename(replace("zzz", "x"), [row(`${apart}.stl`)], [], []);
    expect([plan.rows[0]!.newName, plan.changed]).toEqual([`${apart}.stl`, 0]);
  });

  it("changes nothing while there is no text to find", () => {
    expect(planRename(replace("", "x"), [row("a.stl")], [], [])).toMatchObject({ changed: 0, problems: 0, renames: [] });
  });
});

it("adds text before or after the name", () => {
  const items = [row("a.b.stl"), dir("v1.2"), row("README")];
  expect(names({ kind: "add", text: "x ", where: "before" }, items)).toEqual(["x a.b.stl", "x v1.2", "x README"]);
  expect(names({ kind: "add", text: " x", where: "after" }, items)).toEqual(["a.b x.stl", "v1.2 x", "README x"]);
});

describe("numbers", () => {
  it("follow the given order and share a length", () => {
    const items = Array.from({ length: 10 }, (_, index) => row(`${"zyxwvutsrq"[index]}.stl`));
    expect(names(number("Model"), items).filter((_, index) => index === 0 || index === 9)).toEqual(["Model 01.stl", "Model 10.stl"]);
    expect(names(number("Model", 0), items)[9]).toBe("Model 9.stl");
    expect(names(number("Model", 99), items.slice(0, 2))).toEqual(["Model 099.stl", "Model 100.stl"]);
  });

  it("are shared by files that differ only in their extension, but not by a folder", () => {
    expect(names(number("M"), [dir("dragon"), row("dragon.stl"), row("Dragon.3mf"), row("cat.stl")])).toEqual(["M 1", "M 2.stl", "M 2.3mf", "M 3.stl"]);
  });

  it("put a space only where the text has no separator, and can go before the current name", () => {
    expect(names(number("m_"), [row("a.stl")])).toEqual(["m_1.stl"]);
    expect(names(number(""), [row("a.stl")])).toEqual(["1.stl"]);
    expect(names({ kind: "number", text: "ignored", name: "current", start: 7 }, [row("a.stl")])).toEqual(["7 a.stl"]);
  });
});

describe("problems", () => {
  const problems = (rule: RenameRule, items: Asset[], siblings = items) => planRename(rule, items, [], siblings).rows.map(({ asset, problem }) => [asset.name, problem]);

  it("come first and name what is wrong", () => {
    expect(problems(replace("b", ""), [row("ab.stl"), row("b.stl")])).toEqual([["b.stl", "Type a name."], ["ab.stl", null]]);
    expect(problems(replace("a", "?"), [row("a.stl")])[0]![1]).toMatch(/can't contain/);
  });

  it("are found against the folder, a missing item and the other new names, without case", () => {
    expect(problems(replace("a", "B"), [row("a.stl")], [row("a.stl"), row("b.STL")])[0]![1]).toBe("Another item in this folder already has this name.");
    expect(problems(replace("a", "b"), [row("a.stl")], [row("a.stl"), row("b.stl", { status: "missing" })])[0]![1]).toMatch(/missing item/);
    expect(problems(replace("1", ""), [row("a1.stl"), row("A11.stl")]).map(([, problem]) => problem)).toEqual(["Several items would get this name.", "Several items would get this name."]);
  });

  it("include a name that another selected item has now, even if that one changes too", () => {
    const items = [row("p 1.stl"), row("p 2.stl")];
    expect(problems(number("p", 2), items)).toEqual([["p 1.stl", "This is still the name of another selected item. Use another text first."], ["p 2.stl", null]]);
  });

  it("don't include a change of case of the item's own name or an item that keeps its name", () => {
    expect(planRename(replace("A", "a"), [row("A.stl"), row("b.stl")], [], [row("A.stl"), row("b.stl")])).toMatchObject({ problems: 0, changed: 1 });
  });
});

describe("subtitles", () => {
  const film = row("film.mp4");
  const subs = [row("film.srt"), row("film.en.srt")];

  it("follow their video and are sent with it", () => {
    const plan = planRename(replace("film", "trip"), [row("a.stl"), film], subs, [row("a.stl"), film, ...subs]);
    expect(plan.rows.map(({ newName }) => newName)).toEqual(["a.stl", "trip.mp4", "trip.srt", "trip.en.srt"]);
    expect(plan.changed).toBe(3);
    expect(plan.renames).toEqual([{ asset: film, newName: "trip", subtitles: subs }]);
    expect(planRename(replace("zzz", ""), [film], subs, []).renames).toEqual([]);
  });

  it("stay when two videos share them and get different names, and follow when the names are the same", () => {
    const other = row("film.mov");
    expect(names(number("x"), [film, other], subs)).toEqual(["x 1.mp4", "x 1.srt", "x 1.en.srt", "x 1.mov"]);
    const plan = planRename({ kind: "add", text: "-b", where: "after" }, [film, row("FILM.mov")], subs, []);
    expect(plan.rows.map(({ newName }) => newName)).toEqual(["film-b.mp4", "FILM-b.mov", "film.srt", "film.en.srt"]);
    expect(plan.renames.every(({ subtitles }) => subtitles.length === 0)).toBe(true);
  });

  it("follow their video also when they are selected themselves", () => {
    const targets = [film, subs[1]!, row("loose.srt")];
    const found = batchSubtitles(targets, [film, ...subs, row("loose.srt")], () => null);
    expect(found.along).toEqual(subs);
    const ass = row("film.ass");
    expect(batchSubtitles([film, ass], [film, ass], () => null).along).toEqual([ass]);
    expect(batchSubtitles(targets, [film, row("film.mkv"), ...subs], () => null).stay.map(({ name }) => name)).toEqual(["film.srt"]);
  });

  it("have problems of their own", () => {
    const plan = planRename(replace("film", "trip"), [film], subs, [film, ...subs, row("trip.en.srt")]);
    expect(plan.rows[0]).toMatchObject({ newName: "trip.en.srt", problem: "Another item in this folder already has this name." });
  });
});

it("plans thousands of names quickly", () => {
  const items = Array.from({ length: 2000 }, (_, index) => row(`item ${index}.stl`));
  const start = performance.now();
  expect(planRename(number("m"), items, [], items).changed).toBe(2000);
  expect(performance.now() - start).toBeLessThan(1000);
});

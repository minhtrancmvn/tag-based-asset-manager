import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openedAtFirst, zipCovers, zipTree, type ZipContents, type ZipEntry, type ZipNode } from "./zipContents";

const file = (path: string, sizeBytes = 1): ZipEntry => ({ path, isFolder: false, sizeBytes });
const lines = (node: ZipNode): string[] => node.children!.flatMap((child) => [`${child.path} ${child.files} ${child.sizeBytes}`, ...(child.children ? lines(child) : [])]);

describe("zipTree", () => {
  it("reads native's answer, adds folders that only show in a path, and sums them up", () => {
    const { entries } = JSON.parse(readFileSync("fixtures/zip-contents.json", "utf8")) as ZipContents;
    const root = zipTree(entries);
    expect(lines(root)).toEqual(["Dragon 2 7", "Dragon/parts 1 2", "Dragon/parts/Flügel.3mf 1 2", "Dragon/Dragon v2.stl 1 5", "read me.txt 1 5"]);
    expect([root.files, root.sizeBytes]).toEqual([3, 12]);
  });

  it("sorts folders first and numbers by value, and keeps names such as .. as text", () => {
    expect(lines(zipTree([file("part 10.stl"), file("part 2.stl"), file("../x"), { path: "empty", isFolder: true, sizeBytes: 0 }])).map((line) => line.split(" ")[0] + line.split(" ")[1])).toEqual(["..1", "../x1", "empty0", "part2.stl", "part10.stl"]);
  });

  it("opens folders that are alone", () => {
    expect(openedAtFirst(zipTree([file("a/b/c.stl"), file("a/b/d.stl")]))).toEqual(["a", "a/b"]);
    expect(openedAtFirst(zipTree([file("a/c.stl"), file("b/c.stl")]))).toEqual([]);
    expect(openedAtFirst(zipTree([file("c.stl")]))).toEqual([]);
    expect(openedAtFirst(zipTree([]))).toEqual([]);
  });
});

describe("zipCovers", () => {
  it("prefers a cover, then other pictures, then models, each from the top folders down", () => {
    expect(zipCovers(["a/part.stl", "a/b/2.png", "a/10.jpg", "a/2.jpg", "icon.svg", "box.step", "read me.txt", "a/b/Cover.PNG", "preview/x.png"]))
      .toEqual(["a/b/Cover.PNG", "a/2.jpg", "a/10.jpg", "preview/x.png", "a/b/2.png", "icon.svg", "a/part.stl"]);
    expect(zipCovers(["a.txt", "b.step"])).toEqual([]);
  });
});

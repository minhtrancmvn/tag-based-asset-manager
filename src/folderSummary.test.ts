import { describe, expect, it } from "vitest";
import { filesInside, summarizeFolder } from "./folderSummary";
import type { Asset } from "./types";

const item = (relativePath: string, over: Partial<Asset> = {}): Asset => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind: "file", extension: relativePath.split(".").pop()!, tags: [], status: "tagged", metadataState: "valid", metadataRevision: "r", ...over }) as Asset;
const folder = (relativePath: string, over: Partial<Asset> = {}) => item(relativePath, { kind: "folder", extension: null, ...over });

const library = [
  folder("."), folder("A"), item("A/one.stl", { tags: ["Red", "red"] }), item("A/two.3mf", { tags: ["red", "status:printed"] }), item("A/photo.jpg"),
  folder("A/Sub", { tags: ["red"] }), item("A/Sub/three.stl"), item("A/Sub/gone.stl", { status: "missing", tags: ["blue"] }), item("A/Sub/broken.stl", { metadataState: "blocked", metadataRevision: undefined }),
  folder("AB"), item("AB/other.stl"),
];

describe("what a folder holds", () => {
  it("counts files, types, tags and what has no tag at any depth", () => {
    expect(summarizeFolder(library, "A")).toEqual({
      files: 5, folders: 1, untagged: 2,
      types: [{ type: "model", label: "3D models", count: 4 }, { type: "picture", label: "Pictures", count: 1 }],
      tags: [{ tag: "red", count: 3 }, { tag: "blue", count: 1 }, { tag: "status:printed", count: 1 }],
    });
    expect(summarizeFolder(library, "")).toMatchObject({ files: 6, folders: 3 });
  });

  it("finds the files to tag once each, without folders, missing and blocked ones", () => {
    const names = (folders: Asset[]) => filesInside(library, folders).map(({ name }) => name);
    expect(names([library[1]!, library[5]!])).toEqual(["one.stl", "two.3mf", "photo.jpg", "three.stl"]);
    expect(names([library[9]!])).toEqual(["other.stl"]);
  });
});

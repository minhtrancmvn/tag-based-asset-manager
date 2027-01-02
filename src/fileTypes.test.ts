import { describe, expect, it } from "vitest";
import kinds from "../fixtures/search-kinds.json";
import { fileType, FILE_TYPES, isKindFilter, KIND_FILTERS, kindOnly, matchesKind } from "./fileTypes";
import { PREVIEW_EXTENSIONS } from "./previewKinds";
import { deserializeFilters, serializeFilters } from "./savedSearches";
import type { Asset } from "./types";

const row = (name: string, kind: Asset["kind"] = "file") => ({ name, kind, extension: kind === "file" ? name.split(".").pop() : null }) as Asset;

describe("file types", () => {
  it("knows a file by its extension, whatever its case, and never a folder", () => {
    expect([row("a.STL"), row("b.gcode"), row("c.Blend"), row("d.zip"), row("e.txt"), row("f.xyz"), row("g.stl", "folder")].map(fileType)).toEqual(["model", "print", "model", "archive", "document", null, null]);
    expect(matchesKind(row("a.stl"), "model") && matchesKind(row("a.stl"), "file") && !matchesKind(row("a.stl"), "picture") && matchesKind(row("x", "folder"), "folder")).toBe(true);
  });

  it("lists each extension once and has every one that the preview reads, except settings and logs", () => {
    const all = Object.values(FILE_TYPES).flatMap(({ extensions }) => extensions);
    expect(new Set(all).size).toBe(all.length);
    expect(Object.values(PREVIEW_EXTENSIONS).flat().filter((extension) => !all.includes(extension))).toEqual(["cfg", "ini", "json", "log", "mtl", "toml", "xml", "yaml", "yml"]);
  });

  it("offers what native code can save", () => {
    expect(KIND_FILTERS.map(({ value }) => value)).toEqual(kinds);
    for (const kind of KIND_FILTERS) expect(deserializeFilters(serializeFilters({ query: "", view: "all", matchMode: "all", kind: kind.value })).kind).toBe(kind.value);
    expect(isKindFilter("music")).toBe(false);
    expect([kindOnly("folder"), kindOnly("model"), kindOnly("picture"), kindOnly("archive")]).toEqual(["folders only", "3D models only", "pictures only", "ZIP and other archives only"]);
  });
});

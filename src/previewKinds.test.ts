import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PREVIEW_EXTENSIONS, previewKind } from "./previewKinds";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/preview-kinds.json", import.meta.url), "utf8")) as Record<string, string[]>;

const file = (name: string, extension: string | null = name.split(".").pop() ?? null) =>
  ({ kind: "file" as const, status: "ready" as const, name, extension });

describe("preview kinds", () => {
  it("match the pinned native fixture exactly", () => {
    expect(Object.keys(PREVIEW_EXTENSIONS).sort()).toEqual(Object.keys(fixture).sort());
    for (const [kind, extensions] of Object.entries(PREVIEW_EXTENSIONS)) expect([...extensions].sort()).toEqual([...fixture[kind]].sort());
  });

  it("names the preview for each file by extension, ignoring case", () => {
    expect(previewKind(file("Dragon.3MF", "3MF"))).toBe("model");
    expect(previewKind(file("part.obj"))).toBe("model");
    expect(previewKind(file("photo.JPG", "JPG"))).toBe("image");
    expect(previewKind(file("notes.md"))).toBe("text");
    expect(previewKind(file("drawing.step"))).toBe("model");
    expect(previewKind(file("drawing.STP", "STP"))).toBe("model");
    expect(previewKind(file("drawing.iges"))).toBeNull();
    expect(previewKind(file("report.pdf"))).toBeNull();
    expect(previewKind(file("README", null))).toBeNull();
  });

  it("gives folders and missing files no preview", () => {
    expect(previewKind({ ...file("Models.stl"), kind: "folder" })).toBeNull();
    expect(previewKind({ ...file("gone.stl"), status: "missing" })).toBeNull();
  });
});

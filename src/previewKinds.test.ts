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
    for (const name of ["a.blend", "b.FCStd"]) expect(previewKind(file(name))).toBe("design");
    for (const name of ["a.gcode", "b.BGCODE", "c.g", "d.gco"]) expect(previewKind(file(name))).toBe("print");
    expect(previewKind(file("drawing.step"))).toBe("model");
    expect(previewKind(file("drawing.STP", "STP"))).toBe("model");
    expect(previewKind(file("drawing.iges"))).toBeNull();
    for (const name of ["a.mp4", "b.MOV", "c.webm", "d.m4v", "e.mkv", "f.avi", "g.wmv"]) expect(previewKind(file(name))).toBe("video");
    for (const name of ["a.svg", "b.BMP", "c.ico", "d.avif"]) expect(previewKind(file(name))).toBe("image");
    for (const name of ["a.xcf", "b.jxl", "c.mp3", "d.ogv", "e.psd"]) expect(previewKind(file(name))).toBeNull();
    expect(previewKind(file("report.PDF", "PDF"))).toBe("pdf");
    for (const name of ["a.docx", "b.XLSX", "c.pptx", "d.doc", "e.xls", "f.ppt"]) expect(previewKind(file(name))).toBe("document");
    for (const name of ["a.odt", "b.rtf", "c.docm", "d.xlsm", "e.pages", "f.key"]) expect(previewKind(file(name))).toBeNull();
    expect(previewKind(file("README", null))).toBeNull();
  });

  it("gives folders and missing files no preview", () => {
    expect(previewKind({ ...file("Models.stl"), kind: "folder" })).toBeNull();
    expect(previewKind({ ...file("gone.stl"), status: "missing" })).toBeNull();
  });
});

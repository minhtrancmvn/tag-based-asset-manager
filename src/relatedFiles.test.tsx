// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RelatedFilesList } from "./components/RelatedFilesList";
import { MAX_ELSEWHERE, relatedTo, relateFiles } from "./relatedFiles";
import type { Asset } from "./types";

afterEach(cleanup);
const file = (path: string, tags: string[] = [], over: Partial<Asset> = {}) => ({ id: path, relativePath: path, name: path.split("/").pop(), extension: path.split(".").pop(), kind: "file", status: "ready", metadataState: "valid", metadataRevision: "r", tags, ...over }) as Asset;
const related = (files: Asset[], path: string) => relatedTo(relateFiles(files), files.find(({ id }) => id === path)!).map(({ id }) => id);

describe("files that belong together", () => {
  const files = ["M/Dragon.stl", "M/dragon.3mf", "M/Dragon.txt", "M/Dragon_Head.stl", "P/Dragon_0.2mm_PLA_MK4.gcode", "P/dragon_head_plate_1.gcode.3mf", "M/dragon-2.png", "M/dragonfly.png", "M/Dragon_notes.txt", "gone/Dragon.obj"]
    .map((path) => file(path, [], path.startsWith("gone") ? { status: "missing" } : {}));

  it("are those with the same name, and print files and pictures named after the model", () => {
    expect(related(files, "M/Dragon.stl")).toEqual(["M/dragon-2.png", "M/dragon.3mf", "M/Dragon.txt", "P/Dragon_0.2mm_PLA_MK4.gcode"]);
    expect(related(files, "P/Dragon_0.2mm_PLA_MK4.gcode")).toEqual(["M/dragon-2.png", "M/dragon.3mf", "M/Dragon.stl", "M/Dragon.txt"]);
  });

  it("go to the longest model name that fits", () => {
    expect(related(files, "M/Dragon_Head.stl")).toEqual(["P/dragon_head_plate_1.gcode.3mf"]);
    expect(related(files, "M/dragonfly.png")).toEqual([]);
    expect(related(files, "M/Dragon_notes.txt")).toEqual([]);
  });

  it("leave other folders out when the name is everywhere", () => {
    const many = [file("A/base.stl"), file("A/base.3mf"), ...Array.from({ length: MAX_ELSEWHERE + 1 }, (_, index) => file(`F${index}/base.stl`))];
    expect(related(many, "A/base.stl")).toEqual(["A/base.3mf"]);
  });

  it("can be opened, and get the tags they lack", () => {
    const [onShow, onTag] = [vi.fn(), vi.fn()];
    const asset = file("M/a.stl", ["pla"]);
    const others = [file("M/a.3mf", ["PLA"]), file("P/a.gcode"), file("P/a.bgcode", [], { metadataState: "blocked" })];
    render(<RelatedFilesList asset={asset} related={others} disabled={false} tagging onShow={onShow} onTag={onTag} />);
    fireEvent.click(screen.getByRole("button", { name: /^a\.gcode/ }));
    expect(onShow).toHaveBeenCalledWith(others[1]);
    fireEvent.click(screen.getByRole("button", { name: "Add its tags to a.gcode" }));
    expect(onTag).toHaveBeenCalledWith([others[1]]);
  });
});

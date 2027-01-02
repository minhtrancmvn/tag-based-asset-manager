// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { creditNote, modelLines, plateLine, type ModelFacts } from "../modelFacts";
import type { Asset } from "../types";
import { PreviewBody } from "./AssetPreview";
import { ModelFactsView } from "./ModelFactsView";

const fixture = JSON.parse(readFileSync("fixtures/model-facts.json", "utf8")) as Record<"full" | "empty", ModelFacts>;
const asset = (name: string, notes: string | null = null) => ({ id: name, name, relativePath: name, kind: "file", extension: name.split(".").pop(), status: "ok", metadataState: "valid", tags: [], notes, sizeBytes: 5, modifiedAt: "2027-01-02T00:00:00Z" }) as unknown as Asset;

afterEach(cleanup);

describe("what a model file says about itself", () => {
  it("lists only what is known", () => {
    expect(modelLines(fixture.full).map(({ label, value }) => `${label}: ${value}`)).toEqual(["Title: Flexi Dragon", "Designer: Ann", "License: CC BY", "Print time: 1 h 30 min", "Filament: PLA", "Made with: BambuStudio 01.10.00.89"]);
    expect(modelLines(fixture.empty)).toEqual([]);
    expect(creditNote(fixture.full)).toBe("Flexi Dragon\nDesigner: Ann\nLicense: CC BY");
    expect(creditNote({ ...fixture.empty, title: "Only a title" })).toBeNull();
  });

  it("adds designer and license to the notes unless they are there", () => {
    const onKeep = vi.fn();
    const { rerender } = render(<ModelFactsView facts={fixture.full} asset={asset("a.3mf")} onKeep={onKeep} />);
    fireEvent.click(screen.getByRole("button", { name: "Add designer to notes" }));
    expect(onKeep).toHaveBeenCalledWith("Flexi Dragon\nDesigner: Ann\nLicense: CC BY");
    expect(screen.queryByAltText(/Picture stored/)).toBeNull();
    rerender(<ModelFactsView facts={fixture.full} asset={asset("a.3mf", "Old\n\nFlexi Dragon\nDesigner: Ann\nLicense: CC BY")} onKeep={onKeep} />);
    expect(screen.queryByRole("button", { name: "Add designer to notes" })).toBeNull();
  });

  it("shows the plates of a project", () => {
    render(<ModelFactsView facts={{ ...fixture.empty, plates: fixture.full.plates }} asset={asset("a.3mf")} />);
    expect(screen.getByRole("heading", { name: "2 plates" })).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1 · Body1 h · 12.5 g", "Plate 2"]);
    expect(plateLine({ ...fixture.full.plates[1], objects: 1 })).toBe("1 object");
  });

  it("opens a long description on request", () => {
    render(<ModelFactsView facts={{ ...fixture.empty, description: "word ".repeat(80) }} asset={asset("a.3mf")} />);
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });

  const body = (name: string, loadModel: () => Promise<never>, facts: ModelFacts) => render(<PreviewBody asset={asset(name)} libraryId="one" disabled={false} load={vi.fn()} loadModel={loadModel} loadModelFacts={async () => facts} />);

  it("shows the stored picture of a 3MF without shapes, with the reason", async () => {
    body("sliced.3mf", () => Promise.reject({ message: "This model has no shapes to show." }), fixture.full);
    expect((await screen.findByRole("alert")).textContent).toBe("This model has no shapes to show.");
    expect((await screen.findByAltText("Picture stored in sliced.3mf")).getAttribute("src")).toBe(fixture.full.picture);
  });

  it("shows a FreeCAD drawing by its picture, or says that there is none", async () => {
    const { unmount } = body("part.FCStd", vi.fn(), fixture.full);
    expect(await screen.findByAltText("Picture stored in part.FCStd")).toBeTruthy();
    unmount();
    body("part.FCStd", vi.fn(), fixture.empty);
    expect(await screen.findByText(/holds no picture/)).toBeTruthy();
  });
});

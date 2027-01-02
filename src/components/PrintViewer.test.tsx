// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Asset, PreviewResult } from "../types";
import type { PrintFacts } from "../printFacts";
import { AssetPreview } from "./AssetPreview";

afterEach(cleanup);

const facts: PrintFacts = { picture: "data:image/png;base64,iVBORw0KGgo=", seconds: 4200, grams: 9.5, metres: null, materials: ["PLA"], layerHeight: 0.2, layers: null, nozzle: null, printer: null, slicer: null };
const nothing: PrintFacts = { ...facts, picture: null, seconds: null, grams: null, materials: [], layerHeight: null };
const text: PreviewResult = { kind: "text", content: "G28", mimeType: "text/plain", truncated: false, message: null };

function show(name: string, answer: PrintFacts) {
  const asset: Asset = { id: name, name, relativePath: name, kind: "file", extension: name.split(".").pop()!, modifiedAt: "2026-10-01T10:00:00.000Z", sizeBytes: 9, tags: [], status: "untagged", metadataRevision: "r" };
  const load = vi.fn(async () => text);
  const onShown = vi.fn();
  render(<AssetPreview asset={asset} libraryId="lib" disabled={false} load={load} loadPrint={async () => answer} onShown={onShown} />);
  return { load, onShown };
}

describe("print file preview", () => {
  it("shows the picture and the facts, and reads the text only when asked", async () => {
    const { load, onShown } = show("part.gcode", facts);
    expect((await screen.findByAltText("Picture of the print in part.gcode")).getAttribute("src")).toBe(facts.picture);
    expect(screen.getByText("1 h 10 min")).toBeTruthy();
    expect(screen.getByText("PLA · 9.5 g")).toBeTruthy();
    await waitFor(() => expect(onShown).toHaveBeenCalledExactlyOnceWith("print"));
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show G-code" }));
    expect(await screen.findByText("G28")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide G-code" }));
    expect(screen.queryByText("G28")).toBeNull();
  });

  it("shows the text at once when the slicer noted nothing", async () => {
    show("part.gco", nothing);
    expect(await screen.findByText("G28")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show G-code" })).toBeNull();
  });

  it("has no text for binary files", async () => {
    show("a.bgcode", facts);
    expect(await screen.findByText("1 h 10 min")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show G-code" })).toBeNull();
    cleanup();
    show("b.bgcode", nothing);
    expect(await screen.findByText("This file says nothing about the print.")).toBeTruthy();
  });
});

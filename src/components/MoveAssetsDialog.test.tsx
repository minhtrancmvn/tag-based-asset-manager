// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MoveAssetsDialog } from "./MoveAssetsDialog";
import type { Asset, AssetMoveResult } from "../types";
import type { AssetMoveOutcome } from "../useLibrary";

afterEach(cleanup);
const golden = JSON.parse(readFileSync(resolve("fixtures/asset-move-result.json"), "utf8")) as AssetMoveResult;
const row = (relativePath: string, kind: Asset["kind"]): Asset => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind, extension: null, modifiedAt: null, sizeBytes: 1, tags: [], status: "ready" });
const folders = [".", "G", "F", "F/In", "F/In/Deep", "F10", "F2"].map((path) => row(path, "folder"));

function setup(assets: Asset[], over: Partial<Parameters<typeof MoveAssetsDialog>[0]> = {}) {
  const props = { assets, folders, libraryName: "Workshop", subtitles: { several: false, along: [], stay: [] }, busy: false, onClose: vi.fn(), onMove: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "done", result: { ...golden, notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null } })), ...over };
  render(<MoveAssetsDialog {...props} />);
  return props;
}
const offered = () => screen.queryAllByRole("radio").map((radio) => radio.getAttribute("aria-label"));
const drawn = () => screen.queryAllByRole("radio").map((radio) => { const label = radio.closest("label")!; return `${label.style.getPropertyValue("--depth")} ${label.textContent}`; });
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const press = (name: string) => act(async () => { fireEvent.click(button(name)); });

describe("MoveAssetsDialog", () => {
  it("offers every folder but the one the items are in, the library folder first", () => {
    setup([row("F/a.stl", "file"), row("F/b.stl", "file")]);
    expect(offered()).toEqual(["Workshop (library folder)", "F/In", "F/In/Deep", "F2", "F10", "G"]);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Find a folder" }));
    expect(button("Move 2 items").disabled).toBe(true);
  });
  it("draws the folders as a tree and names the folders the list leaves out", () => {
    setup([row("F/a.stl", "file")], { folders: [".", "F/In/Deep", "F (2)", "F", "F/In", "F (2)/x"].map((path) => row(path, "folder")) });
    expect(drawn()).toEqual(["0 WorkshopLibrary folder", "0 F/In", "1 Deep", "0 F (2)", "1 x"]);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "deep" } });
    expect(drawn()).toEqual(["0 F/In/Deep"]);
  });
  it("shows the chosen folder beside the buttons", () => {
    setup([row("a.stl", "file")]);
    expect(screen.getByText("Choose a folder")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "F/In" }));
    expect(document.querySelector(".move-target")!.textContent).toBe("To F/In");
  });
  it("leaves out a moved folder and what is inside it", () => {
    setup([row("F", "folder")]);
    expect(offered()).toEqual(["F2", "F10", "G"]);
  });
  it("searches the folders, and a folder the search hides is not chosen", () => {
    setup([row("a.stl", "file")]);
    fireEvent.click(screen.getByRole("radio", { name: "G" }));
    expect(button("Move 1 item").disabled).toBe(false);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "deep in" } });
    expect(offered()).toEqual(["F/In/Deep"]);
    expect(button("Move 1 item").disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "nowhere" } });
    expect(screen.getByRole("status").textContent).toBe("No folder matches.");
  });
  it("moves to the chosen folder and closes", async () => {
    const asset = row("a.stl", "file");
    const { onMove, onClose } = setup([asset]);
    fireEvent.click(screen.getByRole("radio", { name: "F/In" }));
    await press("Move 1 item");
    expect(onMove).toHaveBeenCalledWith([asset], folders[3], []);
    expect(onClose).toHaveBeenCalledOnce();
  });
  // WebKit doesn't submit from a radio button, and in the app a click on one focuses the list around it.
  it.each([["the folder", () => screen.getByRole("radio", { name: "G" })], ["the list", () => screen.getByRole("region", { name: "Folders" })]])("Enter on %s moves to the chosen folder", async (_where, target) => {
    const props = setup([row("F/a.stl", "file")]);
    const enter = () => act(async () => { fireEvent.keyDown(target(), { key: "Enter" }); });
    await enter();
    expect(props.onMove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "G" }));
    fireEvent.keyDown(button("Cancel"), { key: "Enter" });
    expect(props.onMove).not.toHaveBeenCalled();
    await enter();
    expect(props.onMove).toHaveBeenCalledExactlyOnceWith([row("F/a.stl", "file")], folders[1], []);
    expect(props.onClose).toHaveBeenCalled();
  });

  it("stays open and lists what was not moved, with the reason", async () => {
    const { onClose } = setup(["F/a.stl", "F/b.stl", "F/c.stl"].map((path) => row(path, "file")), { onMove: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "done", result: golden })) });
    fireEvent.click(screen.getByRole("radio", { name: "G" }));
    await press("Move 3 items");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("1 of 3 items moved with tags and notes.");
    expect(screen.getByRole("alert").textContent).toContain("could not be saved");
    expect(screen.getByRole("region", { name: "Items not moved" }).textContent).toBe("F/b.stl");
    expect(screen.getByRole("region", { name: "Items without their tags" }).textContent).toContain("G/c.stl");
    expect(screen.getByText(/still holds a copy of the tags/)).toBeTruthy();
    expect(document.activeElement).toBe(button("Close"));
  });
  it("keeps the choice and shows why native refused", async () => {
    setup([row("a.stl", "file")], { onMove: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "refused", error: { message: "An item with this name exists.", path: null, details: null } })) });
    fireEvent.click(screen.getByRole("radio", { name: "G" }));
    await press("Move 1 item");
    expect(screen.getByRole("alert").textContent).toBe("An item with this name exists.");
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "G" }).checked).toBe(true);
  });
  it("Escape and a click outside do nothing while the move runs", async () => {
    const { onClose } = setup([row("a.stl", "file")], { onMove: vi.fn(() => new Promise<AssetMoveOutcome>(() => {})) });
    fireEvent.click(screen.getByRole("radio", { name: "G" }));
    await press("Move 1 item");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    expect(onClose).not.toHaveBeenCalled();
    expect(button("Moving…").disabled).toBe(true);
  });
  it("says so when there is no other folder", () => {
    setup([row("a.stl", "file")], { folders: [folders[0]!] });
    expect(screen.getByText(/no other folder/)).toBeTruthy();
    expect(document.activeElement).toBe(button("Cancel"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  });
  it("takes the subtitles along unless they are turned off, and counts them", async () => {
    const films = [row("F/a.mp4", "file"), row("F/b.mp4", "file")];
    const along = ["a.srt", "a.en.srt", "b.srt", "b.en.srt"].map((name) => row(`F/${name}`, "file"));
    const { onMove } = setup(films, { folder: folders[1], subtitles: { several: true, along, stay: [] } });
    expect(screen.getByRole("heading").textContent).toBe("Move 2 items");
    expect(screen.getByText("a.srt, a.en.srt, b.srt and 1 more")).toBeTruthy();
    await press("Move 6 items");
    expect(onMove).toHaveBeenLastCalledWith(films, folders[1], along);
    fireEvent.click(screen.getByRole("checkbox", { name: /Also move their subtitles/ }));
    expect(screen.getByText("The videos will no longer find these files.")).toBeTruthy();
    await press("Move 2 items");
    expect(onMove).toHaveBeenLastCalledWith(films, folders[1], []);
  });
  it("only asks for the confirmation when the folder is already chosen", async () => {
    const asset = row("a.stl", "file");
    const { onMove, onClose } = setup([asset], { folder: folders[3] });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.querySelector(".move-target")!.textContent).toBe("To F/In");
    expect(document.activeElement).toBe(button("Move 1 item"));
    await press("Move 1 item");
    expect(onMove).toHaveBeenCalledWith([asset], folders[3], []);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

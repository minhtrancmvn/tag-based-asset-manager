// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RenameAssetDialog } from "./RenameAssetDialog";
import type { Asset, AssetMoveResult } from "../types";
import type { AssetMoveOutcome } from "../useLibrary";

afterEach(cleanup);
const file = (name: string, over: Partial<Asset> = {}): Asset => ({ id: `path:F/${name}`, name, relativePath: `F/${name}`, kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1, tags: [], status: "ready", ...over });
const complete: AssetMoveResult = { moved: [{ assetId: "path:F/a.stl", from: "F/a.stl", to: "F/b.stl", newId: "path:F/b.stl" }], notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null };

function setup(asset = file("a.stl"), over: Partial<Parameters<typeof RenameAssetDialog>[0]> = {}) {
  const props = { asset, siblings: [asset, file("Taken.stl")], subtitles: { several: false, along: [], stay: [] }, busy: false, onClose: vi.fn(), onRename: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "done", result: complete })), ...over };
  render(<RenameAssetDialog {...props} />);
  const input = screen.getByRole<HTMLInputElement>("textbox");
  return { ...props, input, type: (value: string) => fireEvent.change(input, { target: { value } }), enter: () => act(async () => { fireEvent.submit(input.form!); }) };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

describe("RenameAssetDialog", () => {
  it("selects the name and shows the extension beside it, not in the field", () => {
    const { input } = setup();
    expect(document.activeElement).toBe(input);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(["a", 0, 1]);
    expect(screen.getByText(".stl").tagName).toBe("SPAN");
    expect(button("Rename").disabled).toBe(true);
  });
  it("treats a dot in a folder's name as part of it", () => {
    const { input } = setup(file("Version 1.2", { kind: "folder", extension: null }));
    expect(input.value).toBe("Version 1.2");
  });
  it.each([
    ["", "Type a name."], ["a/b", "can't contain"], [".a", "start with a dot"], ["con", "Windows reserves"], ["a".repeat(260), "too long"], ["TAKEN", "already has this name"],
  ])("explains why %j can't be used and doesn't send it", async (value, text) => {
    const { type, enter, onRename, input } = setup();
    type(value);
    expect(screen.getByRole("status").textContent).toContain(text);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(button("Rename").disabled).toBe(true);
    await enter();
    expect(onRename).not.toHaveBeenCalled();
  });
  it("refuses a trailing dot only where it ends the name", () => {
    const { type } = setup();
    type("v1.");
    expect(screen.getByRole("status").textContent).toBe("");
    cleanup();
    setup(file("Folder", { kind: "folder", extension: null })).type("v1.");
    expect(screen.getByRole("status").textContent).toContain("end with a dot");
  });
  it("Enter sends the name without extension and closes", async () => {
    const { type, enter, onRename, onClose } = setup();
    type("b");
    await enter();
    expect(onRename).toHaveBeenCalledWith("b", []);
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("allows a change of case only", async () => {
    const { type, enter, onRename } = setup();
    type("A");
    await enter();
    expect(onRename).toHaveBeenCalledWith("A", []);
  });
  it("stays open with the reason when native refuses", async () => {
    const { type, enter, onClose, input } = setup(undefined, { onRename: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "refused", error: { message: "An item with this name exists.", path: null, details: "“b.stl”" } })) });
    type("b");
    await enter();
    expect(screen.getByRole("alert").textContent).toBe("An item with this name exists. “b.stl”");
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });
  it("says when the item is in its new place without tags", async () => {
    const result = { ...complete, moved: [], leftElsewhere: [{ from: "F/a.stl", to: "F/b.stl" }], error: { message: "The folder's tags could not be saved", path: null, details: null } };
    const { type, enter, onClose } = setup(undefined, { onRename: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "done", result })) });
    type("b");
    await enter();
    expect(screen.getByText("F/b.stl")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("could not be saved");
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button("Close"));
  });
  it("Escape closes, but not while the rename runs", async () => {
    let finish!: (outcome: AssetMoveOutcome) => void;
    const { type, enter, onClose, input } = setup(undefined, { onRename: vi.fn(() => new Promise<AssetMoveOutcome>((settle) => { finish = settle; })) });
    type("b");
    await enter();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { finish({ status: "refused", error: { message: "no", path: null, details: null } }); });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
  describe("subtitles", () => {
    const film = file("film.mp4", { extension: "mp4" });
    const subs = [file("film.srt"), file("film.en.srt")];
    const open = (over: Parameters<typeof setup>[1] = {}) => setup(film, { siblings: [film, ...subs, file("taken.en.srt")], subtitles: { several: false, along: subs, stay: [] }, ...over });
    const box = () => screen.getByRole<HTMLInputElement>("checkbox", { name: /Also rename its subtitles/ });

    it("go along unless they are turned off", async () => {
      const { type, enter, onRename } = open();
      expect(box().checked).toBe(true);
      expect(screen.getByText("film.srt, film.en.srt")).toBeTruthy();
      type("trip");
      await enter();
      expect(onRename).toHaveBeenLastCalledWith("trip", subs);
      fireEvent.click(box());
      expect(screen.getByText("The video will no longer find these files.")).toBeTruthy();
      await enter();
      expect(onRename).toHaveBeenLastCalledWith("trip", []);
    });
    it("stop a name that is taken for one of them", () => {
      const { type } = open();
      type("taken");
      expect(screen.getByRole("status").textContent).toBe("The subtitle name taken.en.srt is already used in this folder.");
      expect(button("Rename").disabled).toBe(true);
      fireEvent.click(box());
      expect(button("Rename").disabled).toBe(false);
      fireEvent.click(box());
      type("n".repeat(249));
      expect(screen.getByRole("status").textContent).toContain("can't be used. This name is too long.");
    });
    it("that stay are named with the reason, without a checkbox", () => {
      open({ subtitles: { several: false, along: [], stay: ["1", "2", "3", "4"].map((name) => ({ name: `${name}.srt`, reason: "another video uses it" })) } });
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(screen.getByText("3.srt stays, because another video uses it.")).toBeTruthy();
      expect(screen.getByText("1 more subtitle file stays.")).toBeTruthy();
    });
  });
});

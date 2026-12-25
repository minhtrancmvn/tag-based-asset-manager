// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MoveAssetsDialog } from "./MoveAssetsDialog";
import type { Asset, AssetMoveResult } from "../types";
import type { AssetMoveOutcome, NewFolderOutcome } from "../useLibrary";

afterEach(cleanup);
const golden = JSON.parse(readFileSync(resolve("fixtures/asset-move-result.json"), "utf8")) as AssetMoveResult;
const row = (relativePath: string, kind: Asset["kind"]): Asset => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind, extension: null, modifiedAt: null, sizeBytes: 1, tags: [], status: "ready" });
const folders = [".", "G", "F", "F/In", "F/In/Deep", "F10", "F2"].map((path) => row(path, "folder"));

function setup(assets: Asset[], over: Partial<Parameters<typeof MoveAssetsDialog>[0]> = {}) {
  const props = { assets, folders, libraryName: "Workshop", subtitles: { several: false, along: [], stay: [] }, busy: false, contentOf: () => [], onCreateFolder: vi.fn(), onClose: vi.fn(), onMove: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "done", result: { ...golden, notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null } })), ...over };
  const view = render(<MoveAssetsDialog {...props} />);
  return { ...props, again: (change: Partial<typeof props>) => view.rerender(<MoveAssetsDialog {...props} {...change} />) };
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
    expect(document.activeElement).toBe(button("New folder"));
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

  describe("new folder", () => {
    const asset = row("F/a.stl", "file");
    const nameField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "New folder name" });
    const find = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Find a folder" });
    const place = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "In" });
    const enter = (target: Element, more = {}) => act(async () => { fireEvent.keyDown(target, { key: "Enter", ...more }); });
    /** The rows are there when the call resolves, as `useLibrary` does it. */
    function setupMaking(over: Parameters<typeof setup>[1] = {}) {
      const before = over.folders ?? folders;
      const onCreateFolder = vi.fn(async (parent: Asset, name: string): Promise<NewFolderOutcome> => {
        const made = row(parent.relativePath === "." ? name : `${parent.relativePath}/${name}`, "folder");
        props.again({ folders: [...before, made], onCreateFolder });
        return { status: "done", folderId: made.id };
      });
      const props = setup([asset], { ...over, onCreateFolder });
      return { ...props, onCreateFolder };
    }

    it("makes one where the items are, chooses it, and Enter moves", async () => {
      const { onCreateFolder, onMove } = setupMaking({ contentOf: (folder) => folder.relativePath === "F" ? [row("F/New folder", "folder")] : [] });
      fireEvent.click(button("New folder"));
      expect(nameField().value).toBe("New folder 2");
      expect(document.activeElement).toBe(nameField());
      expect(document.querySelector(".new-folder-place")!.textContent).toBe("F");
      fireEvent.change(nameField(), { target: { value: "Dragons" } });
      await enter(nameField());
      expect(onCreateFolder).toHaveBeenCalledExactlyOnceWith(folders[2], "Dragons");
      expect(onMove).not.toHaveBeenCalled();
      const radio = screen.getByRole<HTMLInputElement>("radio", { name: "F/Dragons" });
      expect([radio.checked, document.activeElement === radio]).toEqual([true, true]);
      expect(screen.queryByRole("group", { name: "New folder" })).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      await enter(radio, { repeat: true });
      expect(onMove).not.toHaveBeenCalled();
      await enter(radio);
      expect(onMove).toHaveBeenCalledExactlyOnceWith([asset], row("F/Dragons", "folder"), []);
    });

    it("makes it in the chosen folder, which can change, or in the current one", async () => {
      const { onCreateFolder } = setupMaking();
      fireEvent.click(screen.getByRole("radio", { name: "G" }));
      fireEvent.click(button("New folder"));
      expect([...place().options].map((option) => option.text)).toEqual(["G", "F"]);
      expect(place().value).toBe("path:G");
      fireEvent.change(place(), { target: { value: "path:F" } });
      expect(place().value).toBe("path:F");
      fireEvent.click(screen.getByRole("radio", { name: "Workshop (library folder)" }));
      expect(place().selectedOptions[0]!.text).toBe("Workshop");
      await press("Make folder");
      expect(onCreateFolder).toHaveBeenCalledWith(folders[0], "New folder");
      expect(screen.getByRole<HTMLInputElement>("radio", { name: "New folder" }).checked).toBe(true);
    });

    it("offers the searched name when no folder has it, and clears the search afterwards", async () => {
      const { onCreateFolder } = setupMaking();
      fireEvent.change(find(), { target: { value: "a/b" } });
      expect(screen.queryByRole("button", { name: /^Make/ })).toBeNull();
      fireEvent.change(find(), { target: { value: " Dragons " } });
      fireEvent.click(button("Make “Dragons”…"));
      expect(nameField().value).toBe("Dragons");
      await press("Make folder");
      expect(onCreateFolder).toHaveBeenCalledWith(folders[2], "Dragons");
      expect(find().value).toBe("");
      expect(screen.getByRole<HTMLInputElement>("radio", { name: "F/Dragons" }).checked).toBe(true);
    });

    it("is off for a bad or taken name, and Move is off while the row is open", async () => {
      const { onCreateFolder, onMove } = setupMaking({ contentOf: () => [row("F/Taken", "folder")] });
      fireEvent.click(screen.getByRole("radio", { name: "G" }));
      fireEvent.click(button("New folder"));
      for (const [name, why] of [["taken", "An item in this folder already has this name."], ["", "Type a name."], ["x.", "A name can't end with a dot or a space."]] as const) {
        fireEvent.change(nameField(), { target: { value: name } });
        expect(screen.getByRole("status").textContent).toBe(why);
        expect(button("Make folder").disabled).toBe(true);
        await enter(nameField());
      }
      expect(button("Move 1 item").disabled).toBe(true);
      await enter(screen.getByRole("radio", { name: "G" }));
      expect(onCreateFolder).not.toHaveBeenCalled();
      expect(onMove).not.toHaveBeenCalled();
      fireEvent.click(button("Cancel new folder"));
      expect(button("Move 1 item").disabled).toBe(false);
      expect(document.activeElement).toBe(button("New folder"));
    });

    it("leaves Enter to an input method", async () => {
      const { onCreateFolder } = setupMaking();
      fireEvent.click(button("New folder"));
      await enter(nameField(), { isComposing: true });
      expect(onCreateFolder).not.toHaveBeenCalled();
    });

    it("closes with Escape before the dialog does", () => {
      const { onClose } = setupMaking();
      fireEvent.click(button("New folder"));
      fireEvent.keyDown(nameField(), { key: "Escape" });
      expect(screen.queryByRole("group", { name: "New folder" })).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(button("New folder"), { key: "Escape" });
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("draws the new folder also far down a long list", async () => {
      setupMaking({ folders: [...folders, ...Array.from({ length: 80 }, (_, index) => row(`A${index}`, "folder"))] });
      fireEvent.click(button("New folder"));
      await press("Make folder");
      expect(document.activeElement).toBe(screen.getByRole("radio", { name: "F/New folder" }));
      const drawnBefore = offered().length;
      expect(drawnBefore).toBeGreaterThan(80);
    });

    it("works when the library has no other folder", async () => {
      setupMaking({ assets: [row("a.stl", "file")], folders: [folders[0]!] });
      fireEvent.click(button("New folder"));
      await press("Make folder");
      expect(offered()).toEqual(["New folder"]);
      expect(document.activeElement).toBe(screen.getByRole("radio", { name: "New folder" }));
    });

    it.each<[NewFolderOutcome, string]>([
      [{ status: "refused", error: { message: "The folder could not be made", path: null, details: "Permission denied" } }, "The folder could not be made Permission denied"],
      [{ status: "stale-refreshed" }, "This folder changed outside the app. The list is updated; try again."],
      [{ status: "unavailable" }, "The folder can't be made right now. Try again."],
    ])("keeps the row and the name after %o", async (outcome, text) => {
      setup([asset], { onCreateFolder: vi.fn(async () => outcome) });
      fireEvent.click(button("New folder"));
      fireEvent.change(nameField(), { target: { value: "Dragons" } });
      await press("Make folder");
      expect(screen.getByRole("alert").textContent).toBe(text);
      expect(nameField().value).toBe("Dragons");
      expect(document.activeElement).toBe(nameField());
    });

    it("says so when the folder was made but the list could not be read", async () => {
      setup([asset], { onCreateFolder: vi.fn(async (): Promise<NewFolderOutcome> => ({ status: "done", folderId: "path:F/New folder" })) });
      fireEvent.click(button("New folder"));
      await press("Make folder");
      expect(screen.getByRole("alert").textContent).toContain("choose Rescan");
      expect(button("Move 1 item").disabled).toBe(true);
    });

    it("is not offered after a drop, and is off while the folder is made", async () => {
      setup([asset], { folder: folders[1] });
      expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
      cleanup();
      setup([asset], { onCreateFolder: vi.fn(() => new Promise<NewFolderOutcome>(() => {})) });
      fireEvent.click(button("New folder"));
      await press("Make folder");
      expect(button("Making…").disabled).toBe(true);
      expect(nameField().disabled).toBe(true);
    });
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MoveAssetsDialog } from "./MoveAssetsDialog";
import type { Asset, AssetMoveResult, LibraryFoldersOutcome, LibraryMoveOutcome, LibraryMoveProgress } from "../types";
import type { AssetMoveOutcome, LibraryMoveRun, MoveFoldersResult, NewFolderOutcome, NewMoveFolderOutcome } from "../useLibrary";

afterEach(cleanup);
const golden = JSON.parse(readFileSync(resolve("fixtures/asset-move-result.json"), "utf8")) as AssetMoveResult;
const row = (relativePath: string, kind: Asset["kind"]): Asset => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind, extension: null, modifiedAt: null, sizeBytes: 1, tags: [], status: "ready" });
const folders = [".", "G", "F", "F/In", "F/In/Deep", "F10", "F2"].map((path) => row(path, "folder"));

function setup(assets: Asset[], over: Partial<Parameters<typeof MoveAssetsDialog>[0]> = {}) {
  const props = { assets, folders, library: { id: "one", name: "Workshop" }, libraries: [{ id: "one", name: "Workshop" }], subtitles: { several: false, along: [], stay: [] }, busy: false, contentOf: () => [], onCreateFolder: vi.fn(), onListFolders: vi.fn(), onCreateFolderThere: vi.fn(), onMoveToLibrary: vi.fn(), onStop: vi.fn(), onClose: vi.fn(), onMove: vi.fn(async (): Promise<AssetMoveOutcome> => ({ status: "done", result: { ...golden, notMoved: [], leftElsewhere: [], oldEntriesLeft: false, error: null } })), ...over };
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

    it("starts with the row open and a name taken from the items", async () => {
      const wings = [row("F/wing_left.stl", "file"), row("F/wing_right.stl", "file")];
      const { onCreateFolder, onMove } = setupMaking({ assets: wings, together: true, contentOf: (folder) => folder.relativePath === "F" ? [row("F/Wing", "folder"), ...wings] : [] });
      expect([nameField().value, document.activeElement === nameField()]).toEqual(["wing 2", true]);
      await enter(nameField());
      expect(onCreateFolder).toHaveBeenCalledExactlyOnceWith(folders[2], "wing 2");
      await enter(screen.getByRole("radio", { name: "F/wing 2" }));
      expect(onMove).toHaveBeenCalledExactlyOnceWith(wings, row("F/wing 2", "folder"), []);
    });
    it("starts with the usual name when the items share none", () => {
      setupMaking({ assets: [row("F/cube.stl", "file"), row("F/ball.stl", "file")], together: true });
      expect(nameField().value).toBe("New folder");
    });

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

describe("MoveAssetsDialog with another library", () => {
  const pinned = JSON.parse(readFileSync(resolve("fixtures/library-move.json"), "utf8")) as { listed: Extract<LibraryFoldersOutcome, { status: "listed" }>; progress: LibraryMoveProgress; done: Extract<LibraryMoveOutcome, { status: "done" }> };
  const clean = { ...pinned.done.result, notMoved: [], inBoth: [], tagsLeftThere: [], oldEntriesLeft: false, error: null, undoId: "u" };
  const two = [{ id: "one", name: "Workshop" }, { id: "two", name: "Prints" }];
  const listed: MoveFoldersResult = { ...pinned.listed, otherDrive: false, folders: [{ id: "path:.", name: "prints", relativePath: "." }, { id: "path:Dragons", name: "Dragons", relativePath: "Dragons" }] };
  const field = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Library" });
  const choose = (id: string) => act(async () => { fireEvent.change(field(), { target: { value: id } }); });

  it("asks for the library only if there is another one and nothing was dropped on a folder", () => {
    setup([row("a.stl", "file")]);
    expect(screen.queryByRole("combobox")).toBeNull();
    cleanup();
    setup([row("a.stl", "file")], { libraries: two, folder: row("G", "folder") });
    expect(screen.queryByRole("combobox")).toBeNull();
    cleanup();
    setup([row("a.stl", "file")], { libraries: two });
    expect(field().value).toBe("one");
  });

  it("shows the reading, then every folder of the other library, and moves there", async () => {
    let settle!: (value: MoveFoldersResult) => void;
    let report!: (visited: number) => void;
    const onListFolders = vi.fn((_: string, seen: (visited: number) => void) => { report = seen; return new Promise<MoveFoldersResult>((done) => { settle = done; }); });
    const onMoveToLibrary = vi.fn(async (): Promise<LibraryMoveRun> => ({ status: "done", result: clean }));
    const assets = [row("Dragons/a.stl", "file"), row("F/b.stl", "file")];
    const { onMove, onClose, onStop } = setup(assets, { libraries: two, onListFolders, onMoveToLibrary });
    await choose("two");
    act(() => report(256));
    expect(screen.getByRole("status").textContent).toBe("Reading the folders of Prints… 256 items so far.");
    expect(button("Move 2 items").disabled).toBe(true);
    await act(async () => settle(listed));
    expect(offered()).toEqual(["Prints (library folder)", "Dragons"]);
    fireEvent.click(screen.getByRole("radio", { name: "Dragons" }));
    // Same path as in the open library, but another folder: nothing stays, and Undo works from several folders.
    expect(screen.queryByText(/stays there|Undo won't/)).toBeNull();
    await press("Move 2 items");
    expect(onMoveToLibrary).toHaveBeenCalledWith(assets, "Prints", "9a3c", expect.objectContaining({ id: "path:Dragons" }), [], expect.any(Function));
    expect(onMove).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();
  });

  describe("new folder", () => {
    const asset = row("F/a.stl", "file");
    const nameField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "New folder name" });
    const place = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "In" });
    const made = (relativePath: string) => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath });
    const setupMaking = async (over: Partial<Parameters<typeof MoveAssetsDialog>[0]> = {}) => {
      const onCreateFolderThere = vi.fn(async (_: string, parentId: string, name: string): Promise<NewMoveFolderOutcome> => ({ status: "done", folder: made(parentId === "path:." ? name : `${parentId.slice(5)}/${name}`) }));
      const props = setup([asset], { libraries: two, onListFolders: vi.fn(async () => listed), onCreateFolderThere, onMoveToLibrary: vi.fn(async (): Promise<LibraryMoveRun> => ({ status: "done", result: clean })), ...over });
      await choose("two");
      return { ...props, onCreateFolderThere };
    };

    it("is offered once the folders are there, and makes one in the library folder that Enter moves to", async () => {
      let settle!: (value: MoveFoldersResult) => void;
      const props = await setupMaking({ onListFolders: vi.fn(() => new Promise<MoveFoldersResult>((done) => { settle = done; })) });
      expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
      await act(async () => settle(listed));
      fireEvent.click(button("New folder"));
      expect(document.querySelector(".new-folder-place")!.textContent).toBe("Prints");
      expect(document.activeElement).toBe(nameField());
      fireEvent.change(nameField(), { target: { value: "dragons" } });
      expect(screen.getByText("An item in this folder already has this name.")).toBeTruthy();
      expect(button("Make folder").disabled).toBe(true);
      fireEvent.change(nameField(), { target: { value: "Cats" } });
      await act(async () => { fireEvent.keyDown(nameField(), { key: "Enter" }); });
      expect(props.onCreateFolderThere).toHaveBeenCalledExactlyOnceWith("9a3c", "path:.", "Cats");
      expect(props.onCreateFolder).not.toHaveBeenCalled();
      expect(offered()).toEqual(["Prints (library folder)", "Cats", "Dragons"]);
      expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Cats" }));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(props.onMoveToLibrary).not.toHaveBeenCalled();
      await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Enter" }); });
      expect(props.onMoveToLibrary).toHaveBeenCalledWith([asset], "Prints", "9a3c", made("Cats"), [], expect.any(Function));
      expect(props.onListFolders).toHaveBeenCalledOnce();
    });

    it("makes it in the chosen folder or in the library folder, with the names each of them has", async () => {
      const { onCreateFolderThere } = await setupMaking({ onListFolders: vi.fn(async () => ({ ...listed, folders: [...("folders" in listed ? listed.folders : []), made("Dragons/New folder"), made("Dragons/New folder/New folder 2")] }) as MoveFoldersResult) });
      fireEvent.click(screen.getByRole("radio", { name: "Dragons" }));
      fireEvent.click(button("New folder"));
      expect([...place().options].map((option) => option.textContent)).toEqual(["Dragons", "Prints"]);
      expect(nameField().value).toBe("New folder 2");
      fireEvent.change(place(), { target: { value: "path:." } });
      expect(nameField().value).toBe("New folder");
      fireEvent.change(place(), { target: { value: "path:Dragons" } });
      await press("Make folder");
      expect(onCreateFolderThere).toHaveBeenCalledWith("9a3c", "path:Dragons", "New folder 2");
      // A second one, inside the first.
      fireEvent.click(button("New folder"));
      await press("Make folder");
      expect(onCreateFolderThere).toHaveBeenLastCalledWith("9a3c", "path:Dragons/New folder 2", "New folder");
      expect(screen.getByRole<HTMLInputElement>("radio", { name: "Dragons/New folder 2/New folder" }).checked).toBe(true);
    });

    it("has no choice of place when the library folder is the chosen one", async () => {
      await setupMaking();
      fireEvent.click(screen.getByRole("radio", { name: "Prints (library folder)" }));
      fireEvent.click(button("New folder"));
      expect(screen.queryByRole("combobox", { name: "In" })).toBeNull();
    });

    it("offers the searched name, and draws the new folder far down a long list", async () => {
      const many = Array.from({ length: 60 }, (_, index) => made(`Box ${index + 1}`));
      await setupMaking({ onListFolders: vi.fn(async () => ({ ...listed, folders: [made("."), ...many] }) as MoveFoldersResult) });
      fireEvent.change(screen.getByRole("textbox", { name: "Find a folder" }), { target: { value: "Zebra" } });
      await press("Make “Zebra”…");
      await press("Make folder");
      expect(screen.getByRole<HTMLInputElement>("radio", { name: "Zebra" }).checked).toBe(true);
    });

    it.each<[NewMoveFolderOutcome, string]>([
      [{ status: "gone" }, "This folder is no longer in Prints."],
      [{ status: "refused", error: { message: "The name is already used.", path: null, details: "a file" } }, "The name is already used. a file"],
    ])("keeps the name after a refusal and can read the folders again", async (outcome, text) => {
      const { onListFolders, onClose } = await setupMaking({ onCreateFolderThere: vi.fn(async () => outcome) });
      fireEvent.click(button("New folder"));
      fireEvent.change(nameField(), { target: { value: "Cats" } });
      await press("Make folder");
      expect(screen.getByRole("alert").querySelector("span")!.textContent).toBe(text);
      expect(nameField().value).toBe("Cats");
      await press("Read again");
      expect(onListFolders).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("textbox", { name: "New folder name" })).toBeNull();
      expect(offered()).toEqual(["Prints (library folder)", "Dragons"]);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("closes the row when another library is chosen, and the dialog when the page shows another one", async () => {
      const { onClose } = await setupMaking({ onCreateFolderThere: vi.fn(async (): Promise<NewMoveFolderOutcome> => ({ status: "stale" })) });
      fireEvent.click(button("New folder"));
      await choose("one");
      expect(screen.queryByRole("textbox", { name: "New folder name" })).toBeNull();
      await choose("two");
      fireEvent.click(button("New folder"));
      await press("Make folder");
      expect(onClose).toHaveBeenCalledOnce();
    });
  });

  it("stops the reading for another choice and starts the next only after it ended", async () => {
    const settle: ((value: MoveFoldersResult) => void)[] = [];
    const onListFolders = vi.fn(() => new Promise<MoveFoldersResult>((done) => { settle.push(done); }));
    const { onStop } = setup([row("a.stl", "file")], { libraries: [...two, { id: "three", name: "Archive" }], onListFolders });
    await choose("two");
    await choose("three");
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onListFolders).toHaveBeenCalledTimes(1);
    await act(async () => settle[0]!({ status: "cancelled" }));
    expect(onListFolders).toHaveBeenLastCalledWith("three", expect.any(Function));
    await choose("one");
    expect(onStop).toHaveBeenCalledTimes(2);
    await act(async () => settle[1]!({ status: "cancelled" }));
    expect(offered()).toEqual(["F", "F/In", "F/In/Deep", "F2", "F10", "G"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stops the reading when it is closed", async () => {
    const { onStop } = setup([row("a.stl", "file")], { libraries: two, onListFolders: vi.fn(() => new Promise<MoveFoldersResult>(() => {})) });
    await choose("two");
    cleanup();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("says when the library can't be used, and tries again", async () => {
    const onListFolders = vi.fn(async (): Promise<MoveFoldersResult> => listed).mockResolvedValueOnce({ status: "failed", error: { message: "Library folder is unavailable", path: null, details: "No such file" } });
    setup([row("a.stl", "file")], { libraries: two, onListFolders });
    await choose("two");
    expect(screen.getByRole("alert").textContent).toContain("Prints can't be used now. Library folder is unavailable: No such file.");
    expect(button("Move 1 item").disabled).toBe(true);
    await press("Try again");
    expect(offered()).toHaveLength(2);
  });

  it("says beforehand that items are copied to another drive, shows how far it is, and can stop", async () => {
    let settle!: (value: LibraryMoveRun) => void;
    let report!: (progress: LibraryMoveProgress) => void;
    const onMoveToLibrary = vi.fn((...args: unknown[]) => { report = args[5] as typeof report; return new Promise<LibraryMoveRun>((done) => { settle = done; }); });
    const { onStop, onClose, again } = setup([row("a.stl", "file")], { libraries: two, onListFolders: vi.fn(async () => pinned.listed), onMoveToLibrary });
    await choose("two");
    expect(screen.getByText(/is on another drive\. The items are copied and checked there/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Prints (library folder)" }));
    await press("Move 1 item");
    again({ libraries: two, busy: true, onStop, onClose, onMoveToLibrary });
    act(() => report({ runId: "r", doneBytes: 2048, totalBytes: 4096, finishing: false }));
    expect(screen.getByRole<HTMLProgressElement>("progressbar", { name: "Move progress" }).value).toBe(2048);
    expect(screen.getByText("1.0 KB of 2.0 KB")).toBeTruthy();
    expect(document.activeElement).toBe(button("Stop"));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await press("Stop");
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe("Stopping…");
    act(() => report({ runId: "r", doneBytes: 4096, totalBytes: 4096, finishing: true }));
    expect(screen.getByRole("status").textContent).toBe("Finishing…");
    await act(async () => settle({ status: "cancelled" }));
    again({ libraries: two, busy: false, onStop, onClose, onMoveToLibrary });
    expect(screen.getByRole("alert").textContent).toBe("Stopped. Nothing was moved.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lists what a move that didn't finish did", async () => {
    const names = ["a", "b", "c"].map((name) => row(`F/${name}.stl`, "file"));
    const { onClose } = setup(names, { libraries: two, onListFolders: vi.fn(async () => listed), onMoveToLibrary: vi.fn(async () => pinned.done) });
    await choose("two");
    fireEvent.click(screen.getByRole("radio", { name: "Dragons" }));
    await press("Move 3 items");
    expect(screen.getByRole("status").textContent).toBe("1 of 3 items moved with tags and notes.");
    expect(screen.getByRole("region", { name: "Items not moved" }).textContent).toBe("F/b.stl");
    expect(screen.getByRole("region", { name: "Items in both libraries" }).textContent).toBe("F/c.stl");
    expect(screen.getByRole("region", { name: "Tags without their item" }).textContent).toBe("G/b.stl");
    expect(screen.getByRole("alert").textContent).toContain("disk full");
    expect(onClose).not.toHaveBeenCalled();
    await press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a refusal and stays open", async () => {
    setup([row("a.stl", "file")], { libraries: two, onListFolders: vi.fn(async () => listed), onMoveToLibrary: vi.fn(async (): Promise<LibraryMoveRun> => ({ status: "refused", error: { message: "The name is taken", path: "Dragons/a.stl", details: null } })) });
    await choose("two");
    fireEvent.click(screen.getByRole("radio", { name: "Dragons" }));
    await press("Move 1 item");
    expect(screen.getByRole("alert").textContent).toBe("The name is taken: Dragons/a.stl");
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { DuplicatesDialog } from "./DuplicatesDialog";
import type { ThumbnailApi } from "../thumbnailApi";
import { thumbnailKind } from "../thumbnails";
import type { Asset, DuplicateProgress, Duplicates } from "../types";
import type { FindDuplicatesResult } from "../useLibrary";

afterEach(cleanup);

const copy = (relativePath: string, over: Partial<Asset> = {}): Asset => ({
  id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind: "file", extension: "stl",
  modifiedAt: "2026-05-01T00:00:00Z", sizeBytes: 1024, tags: [], status: "untagged", metadataRevision: "rev", ...over,
});
const rows = [copy("Old/dragon.stl", { tags: ["status:printed"] }), copy("New/wyrm.stl", { tags: ["theme:dragon"], modifiedAt: "2026-06-01T00:00:00Z" }), copy("gear.stl"), copy("Box/gear.stl")];
const [dragon, wyrm, gear, boxGear] = rows as [Asset, Asset, Asset, Asset];
const nothing: Duplicates = { groups: [], groupsLeftOut: 0, onlineOnly: 0, changed: 0, unreadable: 0 };
const found: Duplicates = { ...nothing, groups: [{ sizeBytes: 1024, assetIds: [dragon.id, wyrm.id] }, { sizeBytes: 1024, assetIds: [gear.id, boxGear.id] }] };

/** Pictures that are ready, by row ID; `asked` holds what is wanted now. */
function pictures(ready: Record<string, string> = {}) {
  const asked: string[] = [];
  const idle = { status: "idle" } as const;
  const states = new Map(Object.entries(ready).map(([id, url]) => [id, { status: "ready", url } as const]));
  const api: ThumbnailApi = {
    keyFor: (asset) => (thumbnailKind(asset) ? asset.id : null), get: (key) => states.get(key) ?? idle, subscribe: () => () => {}, live: () => true as const, useView: async () => null,
    request: vi.fn((asset: Asset) => { asked.push(asset.id); return () => { asked.splice(asked.indexOf(asset.id), 1); }; }),
  };
  return { api, asked };
}

type Props = ComponentProps<typeof DuplicatesDialog>;
function open(over: Partial<Props> = {}) {
  const props: Props = {
    assetsById: new Map(rows.map((asset) => [asset.id, asset])), folder: null, onNetwork: false, covered: false, thumbnails: pictures().api,
    onSearch: vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "found", result: found }), onStop: vi.fn(), onShow: vi.fn(), onDelete: vi.fn(), onClose: vi.fn(), ...over,
  };
  return { props, ...render(<DuplicatesDialog {...props} />) };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const press = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const box = (asset: Asset) => screen.getByRole<HTMLInputElement>("checkbox", { name: `Delete ${asset.relativePath}` });
const checked = () => rows.filter((asset) => box(asset).checked);

describe("DuplicatesDialog", () => {
  it("searches the whole library unless the open folder is chosen", async () => {
    const folder = copy("Old", { kind: "folder" });
    const { props } = open({ folder, onSearch: vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "cancelled" }) });
    await press("Start");
    fireEvent.click(screen.getByRole("radio", { name: "This folder and below: Old" }));
    await press("Start");
    expect(vi.mocked(props.onSearch).mock.calls.map(([id]) => id)).toEqual(["path:.", "path:Old"]);
  });

  it("offers no folder in the library folder, and warns on a network drive only", () => {
    open();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.queryByRole("note")).toBeNull();
    cleanup();
    open({ onNetwork: true });
    expect(screen.getByRole("note").textContent).toContain("network or cloud drive");
  });

  it("names folders that are copies as a whole, and chooses the files of all but one", async () => {
    const files = ["A/Dragon/body.stl", "A/Dragon/wing.stl", "B/Dragon/body.stl", "B/Dragon/wing.stl"].map((path) => copy(path));
    const all = [copy("A", { kind: "folder" }), copy("B", { kind: "folder" }), copy("A/Dragon", { kind: "folder" }), copy("B/Dragon", { kind: "folder" }), copy("B/other.stl", { sizeBytes: 3 }), ...files];
    const result = { ...nothing, groups: [{ sizeBytes: 1024, assetIds: [files[0]!.id, files[2]!.id] }, { sizeBytes: 1024, assetIds: [files[1]!.id, files[3]!.id] }] };
    const { props } = open({ assetsById: new Map(all.map((asset) => [asset.id, asset])), onSearch: vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "found", result }) });
    await press("Start");
    expect(screen.getByRole("region", { name: "Folders with the same contents" }).textContent).toContain("2 folders with the same 2 files, 2.0 KB each");
    await press("Keep only the files in A/Dragon");
    await press("Keep only the files in B/Dragon");
    expect(files.filter((file) => box(file).checked)).toEqual([files[0], files[1]]);
    await press("Show A/Dragon in its folder");
    expect(props.onShow).toHaveBeenCalledWith(all[2]);
  });

  it("chooses nothing ahead and says what could be freed", async () => {
    open();
    await press("Start");
    expect(checked()).toEqual([]);
    expect(button("Delete…").disabled).toBe(true);
    expect(screen.getByText(/could be freed/).textContent).toBe("2 groups, 4 files. Up to 2.0 KB could be freed once the Trash / Recycle Bin is emptied.");
  });

  it("chooses all but one, in one group or in all, and clears the choice", async () => {
    const { props } = open();
    await press("Start");
    fireEvent.click(screen.getAllByRole("button", { name: "Choose all but one" })[0]!);
    expect(checked()).toEqual([wyrm]);
    const keepTags = screen.getByRole<HTMLInputElement>("checkbox", { name: "Add to Old/dragon.stl: theme:dragon" });
    expect(keepTags.checked).toBe(true);
    expect(screen.queryByText(/^Tags only on/)).toBeNull();
    fireEvent.click(keepTags);
    expect(screen.getByText("Tags only on copies you delete: theme:dragon.")).toBeTruthy();
    fireEvent.click(keepTags);
    await press("Choose all but one in every group");
    expect(checked()).toEqual([wyrm, boxGear]);
    await press("Delete 2 items (2.0 KB)…");
    expect(props.onDelete).toHaveBeenCalledExactlyOnceWith([wyrm, boxGear], [dragon.id, gear.id], [{ to: dragon, tags: ["theme:dragon"] }]);
    await press("Clear choice");
    expect(checked()).toEqual([]);
  });

  it("follows the choice with the tags, and leaves them out for a group where they are off", async () => {
    const { props } = open();
    await press("Start");
    fireEvent.click(box(dragon));
    fireEvent.click(screen.getByRole("checkbox", { name: "Add to New/wyrm.stl: status:printed" }));
    await press(/^Delete 1 item/);
    expect(props.onDelete).toHaveBeenLastCalledWith([dragon], [wyrm.id], []);
    fireEvent.click(box(dragon));
    expect(screen.queryByRole("checkbox", { name: /^Add to/ })).toBeNull();
  });

  it("never lets the last copy of a group be chosen", async () => {
    open();
    await press("Start");
    fireEvent.click(box(gear));
    expect(box(boxGear).disabled).toBe(true);
    expect(box(boxGear).closest("label")!.title).toBe("One copy always stays");
    expect(box(dragon).disabled).toBe(false);
    fireEvent.click(box(gear));
    expect(box(boxGear).disabled).toBe(false);
  });

  it("shows progress, stops once and shows no result afterwards", async () => {
    let report!: (progress: DuplicateProgress) => void;
    let settle!: (result: FindDuplicatesResult) => void;
    const { props } = open({ onSearch: vi.fn((_folder, onProgress) => { report = onProgress; return new Promise<FindDuplicatesResult>((done) => { settle = done; }); }) });
    await press("Start");
    act(() => report({ searchId: "s", stage: "contents", doneBytes: 1024, totalBytes: 2048 }));
    expect(screen.getByRole("status").textContent).toBe("Comparing files that begin the same");
    expect(screen.getByRole<HTMLProgressElement>("progressbar").value).toBe(1024);
    expect(screen.getByText("1.0 KB of 2.0 KB")).toBeTruthy();
    await press("Stop");
    expect(button("Stop").disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Stopping…");
    expect(props.onStop).toHaveBeenCalledOnce();
    await act(async () => settle({ status: "cancelled" }));
    expect(screen.getByRole("alert").textContent).toContain("Search stopped");
    expect(button("Start")).toBeTruthy();
  });

  it("stops the search when it is closed with Escape", async () => {
    const { props } = open({ onSearch: vi.fn(() => new Promise<FindDuplicatesResult>(() => {})) });
    await press("Start");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(props.onStop).toHaveBeenCalledOnce();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("shows a failure and can try again", async () => {
    const onSearch = vi.fn<Props["onSearch"]>()
      .mockResolvedValueOnce({ status: "failed", error: { message: "This folder is not in the library anymore", path: null, details: null } })
      .mockResolvedValueOnce({ status: "found", result: { ...nothing, onlineOnly: 3 } });
    open({ onSearch });
    await press("Start");
    expect(screen.getByRole("alert").textContent).toBe("This folder is not in the library anymore");
    await press("Start");
    expect(screen.getByText("No duplicates found.")).toBeTruthy();
    expect(screen.getByText(/^3 files only in the cloud were not compared/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });

  it("shows a copy in its folder", async () => {
    const { props } = open();
    await press("Start");
    await press("Show Box/gear.stl in its folder");
    expect(props.onShow).toHaveBeenCalledExactlyOnceWith(boxGear);
  });
});

describe("pictures", () => {
  const shown = () => [...document.querySelectorAll<HTMLElement>(".duplicate-picture")];

  it("asks for one per group once the result is there, whatever is chosen, and lets go when it closes", async () => {
    const { api, asked } = pictures({ [dragon.id]: "data:image/png;base64,AA" });
    const { unmount } = open({ thumbnails: api });
    expect(api.request).not.toHaveBeenCalled();
    await press("Start");
    expect(asked).toEqual([dragon.id, gear.id]);
    expect(shown().map((picture) => picture.querySelector("img")?.getAttribute("src") ?? null)).toEqual(["data:image/png;base64,AA", null]);
    expect(shown()[1]!.querySelector(".icon-model")).not.toBeNull();
    fireEvent.click(box(dragon));
    await press("Choose all but one in every group");
    expect(api.request).toHaveBeenCalledTimes(2);
    unmount();
    expect(asked).toEqual([]);
  });

  it("takes the first copy that can have one, and shows the icon when none can", async () => {
    const mixed = [copy("a.bin", { extension: "bin" }), copy("a.stl"), copy("one.rar", { extension: "rar" }), copy("two.rar", { extension: "rar" })];
    const { api, asked } = pictures();
    open({
      thumbnails: api, assetsById: new Map(mixed.map((asset) => [asset.id, asset])),
      onSearch: vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "found", result: { ...nothing, groups: [0, 2].map((at) => ({ sizeBytes: 1024, assetIds: [mixed[at]!.id, mixed[at + 1]!.id] })) } }),
    });
    await press("Start");
    expect(asked).toEqual(["path:a.stl"]);
    expect(shown()[1]!.querySelector(".icon-archive")).not.toBeNull();
  });

  it("asks only for the groups on the page", async () => {
    const many = Array.from({ length: 60 }, (_, index) => copy(`many/${index}.stl`));
    const { api, asked } = pictures();
    open({
      thumbnails: api, assetsById: new Map(many.map((asset) => [asset.id, asset])),
      onSearch: vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "found", result: { ...nothing, groups: Array.from({ length: 30 }, (_, index) => ({ sizeBytes: 1024, assetIds: [many[2 * index]!.id, many[2 * index + 1]!.id] })) } }),
    });
    await press("Start");
    expect(asked).toHaveLength(25);
    await press("Show 5 more groups");
    expect(asked).toHaveLength(30);
  });

  it("shows one for the copies of one file, and none without copies", async () => {
    const { api, asked } = pictures();
    const search = vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "found", result: { ...nothing, groups: [{ sizeBytes: 1024, assetIds: [wyrm.id, dragon.id, gear.id] }] } });
    await act(async () => { open({ thumbnails: api, chosenFile: wyrm, onSearch: search }); });
    expect(asked).toEqual([wyrm.id]);
    expect(shown()).toHaveLength(1);
    cleanup();
    await act(async () => { open({ thumbnails: api, chosenFile: wyrm, onSearch: vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "found", result: nothing }) }); });
    expect(shown()).toHaveLength(0);
  });
});

describe("copies of one file", () => {
  const answer = (result: Partial<Duplicates>) => vi.fn<Props["onSearch"]>().mockResolvedValue({ status: "found", result: { ...nothing, ...result } });
  const group = { sizeBytes: 1024, assetIds: [wyrm.id, dragon.id, gear.id] };
  const openFor = async (over: Partial<Props> = {}) => { let view!: ReturnType<typeof open>; await act(async () => { view = open({ chosenFile: wyrm, onSearch: answer({ groups: [group] }), ...over }); }); return view; };

  it("starts at once in the whole library and shows the chosen file first", async () => {
    const { props } = await openFor();
    expect(screen.getByRole("dialog", { name: "Copies of wyrm.stl" })).toBeTruthy();
    expect(props.onSearch).toHaveBeenCalledExactlyOnceWith("path:.", expect.any(Function), wyrm.id);
    expect(screen.getAllByRole("checkbox").map((item) => item.getAttribute("aria-label"))).toEqual(["Delete New/wyrm.stl", "Delete Old/dragon.stl", "Delete gear.stl"]);
    expect(screen.getAllByRole<HTMLInputElement>("checkbox").some((item) => item.checked)).toBe(false);
    expect(screen.getAllByText(/^Chosen file · /)).toHaveLength(1);
    expect(box(wyrm).closest("label")!.textContent).toContain("Chosen file · New");
    expect(screen.getByText(/could be freed/).textContent).toBe("2 copies found. Up to 2.0 KB could be freed once the Trash / Recycle Bin is emptied.");
  });

  it("chooses all others, keeps the chosen file and gives it their tags", async () => {
    const { props } = await openFor();
    fireEvent.click(box(wyrm));
    await press("Choose all others");
    expect([wyrm, dragon, gear].map((asset) => box(asset).checked)).toEqual([false, true, true]);
    expect(box(wyrm).disabled).toBe(true);
    await press(/^Delete 2 items/);
    expect(props.onDelete).toHaveBeenCalledExactlyOnceWith([dragon, gear], [wyrm.id], [{ to: wyrm, tags: ["status:printed"] }]);
  });

  it("lets another copy stay instead", async () => {
    const { props } = await openFor();
    fireEvent.click(box(wyrm));
    await press(/^Delete 1 item/);
    expect(vi.mocked(props.onDelete).mock.calls[0]!.slice(0, 2)).toEqual([[wyrm], [dragon.id]]);
  });

  it("asks first on a network drive", async () => {
    const { props } = await openFor({ onNetwork: true });
    expect(props.onSearch).not.toHaveBeenCalled();
    expect(screen.getByRole("note").textContent).toContain("network or cloud drive");
    expect(screen.queryByRole("radio")).toBeNull();
    await press("Start");
    expect(props.onSearch).toHaveBeenCalledExactlyOnceWith("path:.", expect.any(Function), wyrm.id);
  });

  it.each<[string, Partial<Duplicates>, string]>([
    ["none", {}, "No copies of wyrm.stl in this library."],
    ["others not compared", { unreadable: 1 }, "No copies of wyrm.stl found among the files that could be compared."],
    ["only in the cloud", { chosenLeftOut: "onlineOnly", changed: 1 }, "wyrm.stl is only in the cloud and was not compared, because reading it would download it."],
    ["changed", { chosenLeftOut: "changed" }, "wyrm.stl changed since the last scan and was not compared. Close this, rescan the library, and try again."],
    ["unreadable", { chosenLeftOut: "unreadable" }, "wyrm.stl could not be read, so it was not compared."],
  ])("says why there is nothing to show: %s", async (_name, result, text) => {
    await openFor({ onSearch: answer(result) });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText(/changed since the last scan and was not compared\.$/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });

  it("can search again after Stop, and stops when it is closed", async () => {
    let settle!: (result: FindDuplicatesResult) => void;
    const { props } = await openFor({ onSearch: vi.fn(() => new Promise<FindDuplicatesResult>((done) => { settle = done; })) });
    await press("Stop");
    await act(async () => settle({ status: "cancelled" }));
    expect(screen.getByRole("alert").textContent).toContain("Search stopped");
    await press("Start");
    expect(props.onSearch).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(props.onStop).toHaveBeenCalledTimes(2);
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("shows many copies in pages", async () => {
    const many = Array.from({ length: 60 }, (_, index) => copy(`many/${index}.stl`));
    await openFor({ chosenFile: many[0]!, assetsById: new Map(many.map((asset) => [asset.id, asset])), onSearch: answer({ groups: [{ sizeBytes: 1024, assetIds: many.map((asset) => asset.id) }] }) });
    expect(screen.getAllByRole("checkbox")).toHaveLength(25);
    await press("Choose all others");
    expect(button(/^Delete 59 items/)).toBeTruthy();
    await press("Show 25 more copies");
    expect(screen.getAllByRole("checkbox")).toHaveLength(50);
  });
});

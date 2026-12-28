// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { DuplicatesDialog } from "./DuplicatesDialog";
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

type Props = ComponentProps<typeof DuplicatesDialog>;
function open(over: Partial<Props> = {}) {
  const props: Props = {
    assetsById: new Map(rows.map((asset) => [asset.id, asset])), folder: null, onNetwork: false, covered: false,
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

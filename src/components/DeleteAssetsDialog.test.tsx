// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeleteAssetsDialog } from "./DeleteAssetsDialog";
import type { Asset } from "../types";

afterEach(cleanup);

const file: Asset = { id: "path:a.stl", name: "a.stl", relativePath: "a.stl", kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 5, tags: ["favorite"], status: "ready", metadataRevision: "rev1" };
const folder: Asset = { id: "path:Folder", name: "Folder", relativePath: "Folder", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged", metadataRevision: "rev2" };

describe("DeleteAssetsDialog", () => {
  it("requires an explicit review step before deleting once", async () => {
    const onConfirm = vi.fn().mockResolvedValue(true);
    render(<DeleteAssetsDialog assets={[file]} busy={false} onCancel={vi.fn()} onConfirm={onConfirm} />);
    expect(screen.getByText("a.stl")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review delete" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText(/moves the listed items to Trash/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
    expect(onConfirm).toHaveBeenCalledWith([file]);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("cancel performs no deletion", () => {
    const onConfirm = vi.fn();
    render(<DeleteAssetsDialog assets={[file, folder]} busy={false} onCancel={vi.fn()} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("lists every target and reports failure without claiming success", async () => {
    const onConfirm = vi.fn().mockResolvedValue(false);
    render(<DeleteAssetsDialog assets={[file, folder]} busy={false} onCancel={vi.fn()} onConfirm={onConfirm} />);
    expect(screen.getByText("Folder")).toBeTruthy();
    expect(screen.getByText(/1 folder/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 items" }));
    expect(await screen.findByText(/Some items may already be in Trash/)).toBeTruthy();
  });

  it("says so when nothing moved", async () => {
    render(<DeleteAssetsDialog assets={[file]} busy={false} onCancel={vi.fn()} onConfirm={vi.fn().mockResolvedValue("nothing-moved")} />);
    fireEvent.click(screen.getByRole("button", { name: "Review delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
    expect(await screen.findByText(/^Nothing was moved to Trash/)).toBeTruthy();
    expect(screen.queryByText(/may already be in Trash/)).toBeNull();
  });

  it("Escape cancels while idle", () => {
    const onCancel = vi.fn();
    render(<DeleteAssetsDialog assets={[file]} busy={false} onCancel={onCancel} onConfirm={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe("reconcile: Delete dialog texts", () => {
  const restored = "Tags and notes of the selected items are removed from this library. If you put an item back in the same place within 30 days, the app on this computer restores them. Removing this library from the app ends that.";
  const contents = "Folders include all their contents and sidecars. Tags inside a folder go with it and come back with it.";
  const untagged: Asset = { ...file, id: "path:b.stl", name: "b.stl", relativePath: "b.stl", tags: [], notes: "  \n ", status: "untagged" };

  /** The whole text after the review step. */
  function reviewed(assets: Asset[]): string {
    render(<DeleteAssetsDialog assets={assets} busy={false} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Review delete" }));
    return screen.getByRole("dialog").textContent ?? "";
  }
  const times = (text: string, part: string) => text.split(part).length - 1;

  it.each<[string, Asset[], number, number]>([
    ["a tagged file", [file], 1, 0],
    ["a file with notes only", [{ ...untagged, notes: "Keep supports." }], 1, 0],
    ["an untagged file with blank notes", [untagged], 0, 0],
    ["a folder without its own tags", [folder], 0, 1],
    ["a tagged folder", [{ ...folder, tags: ["favorite"] }], 1, 1],
    ["a mixed selection", [file, untagged, folder], 1, 1],
  ])("reconcile: for %s", (_name, assets, tags, folders) => {
    const text = reviewed(assets);
    expect(times(text, "Items move to Trash / Recycle Bin.")).toBe(1);
    expect(times(text, restored)).toBe(tags);
    expect(times(text, contents)).toBe(folders);
    expect(times(text, "Folders include")).toBe(folders);
    expect(text).not.toContain("Nothing is permanently deleted");
    expect(text).not.toContain("Metadata in remaining folders");
  });
});

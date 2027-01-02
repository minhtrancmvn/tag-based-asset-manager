// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BulkTagDialog } from "./BulkTagDialog";
import type { Asset } from "../types";

afterEach(cleanup);

const targets: Asset[] = [
  { id: "file-1", name: "Gear.stl", relativePath: "Models/Gear.stl", kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 10, tags: ["Category:Gear"], status: "ready", metadataRevision: "rev-1" },
  { id: "folder-1", name: "Models", relativePath: "Models", kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "untagged", metadataRevision: "rev-2" },
];

describe("BulkTagDialog", () => {
  it("cancel performs no writes", () => {
    const confirm = vi.fn(async () => true);
    const cancel = vi.fn();
    render(<BulkTagDialog assets={targets} availableTags={[]} busy={false} onCancel={cancel} onConfirm={confirm} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Add tags" }), { target: { value: "style:flexi" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("typing and Enter only compose tags; explicit confirmation writes normalized tags once", async () => {
    const confirm = vi.fn(async () => true);
    render(<BulkTagDialog assets={targets} availableTags={[]} busy={false} onCancel={vi.fn()} onConfirm={confirm} />);
    expect(screen.getByText("2 selected assets")).toBeTruthy();
    const addInput = screen.getByRole("combobox", { name: "Add tags" });
    fireEvent.change(addInput, { target: { value: " Style:Flexi " } });
    fireEvent.keyDown(addInput, { key: "Enter" });
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(addInput, { target: { value: "category:Gear" } });
    fireEvent.keyDown(addInput, { key: "Enter" });
    fireEvent.change(screen.getByRole("combobox", { name: "Remove tags" }), { target: { value: "STATUS:Printed" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Remove tags" }), { key: "Enter" });
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect(confirm).toHaveBeenCalledWith(["style:flexi", "category:gear"], ["status:printed"]);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("traps focus and Escape cancels without native writes", () => {
    const confirm = vi.fn(async () => true);
    const cancel = vi.fn();
    render(<BulkTagDialog assets={targets} availableTags={[]} busy={false} onCancel={cancel} onConfirm={confirm} />);
    const dialog = screen.getByRole("dialog");
    const controls = dialog.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)");
    controls[controls.length - 1]?.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(controls[0]);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("keeps targets and reports failure without claiming complete success", async () => {
    const confirm = vi.fn(async () => false);
    render(<BulkTagDialog assets={targets} availableTags={[]} busy={false} onCancel={vi.fn()} onConfirm={confirm} />);
    const addInput = screen.getByRole("combobox", { name: "Add tags" });
    fireEvent.change(addInput, { target: { value: "style:flexi" } });
    fireEvent.keyDown(addInput, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Bulk edit did not complete");
    expect(screen.getByText("2 selected assets")).toBeTruthy();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("blocks changes when any selected target cannot be safely written", () => {
    render(<BulkTagDialog assets={[targets[0], { ...targets[1], metadataState: "blocked" }]} availableTags={[]} busy={false} onCancel={vi.fn()} onConfirm={vi.fn(async () => true)} />);
    expect(screen.getByRole("alert").textContent).toContain("Cannot bulk edit all selected rows");
    expect((screen.getByRole("button", { name: "Confirm changes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts in the box to add tags, and has none to remove them when no item has any", () => {
    render(<BulkTagDialog assets={targets.map((asset) => ({ ...asset, tags: [] }))} availableTags={[]} busy={false} onCancel={vi.fn()} onConfirm={vi.fn(async () => true)} />);
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Add tags" }));
    expect(screen.queryByRole("combobox", { name: "Remove tags" })).toBeNull();
  });

  it("lists the tags the items have, to remove one or give it to all", () => {
    const confirm = vi.fn(async () => true);
    const assets = [{ ...targets[0]!, tags: ["Category:Gear", "printed"] }, { ...targets[1]!, tags: ["printed"] }];
    render(<BulkTagDialog assets={assets} availableTags={["other"]} busy={false} onCancel={vi.fn()} onConfirm={confirm} />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["printedon allRemove", "category:gearon 1 of 2Add to allRemove"]);
    expect(screen.queryByRole("button", { name: "Add printed to all" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove printed" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove category:gear" }));
    // Adding takes it out of the other list, so the two never contradict each other.
    fireEvent.click(screen.getByRole("button", { name: "Add category:gear to all" }));
    expect(screen.getByRole("button", { name: "Remove category:gear" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect(confirm).toHaveBeenCalledWith(["category:gear"], ["printed"]);
  });

  it("counts text that was typed but not entered, and suggests only tags the items have for removing", () => {
    const confirm = vi.fn(async () => true);
    render(<BulkTagDialog assets={targets} availableTags={["category:other"]} busy={false} onCancel={vi.fn()} onConfirm={confirm} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Remove tags" }), { target: { value: "cat" } });
    expect(screen.getAllByRole("option").map((option) => option.getAttribute("aria-label"))).toEqual(["category:gear"]);
    fireEvent.click(screen.getByRole("option"));
    const box = screen.getByRole<HTMLInputElement>("combobox", { name: "Add tags" });
    fireEvent.change(box, { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: /^wrong/ }));
    expect(box.value).toBe("");
    fireEvent.change(box, { target: { value: " New " } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm changes" }));
    expect(confirm).toHaveBeenCalledWith(["new"], ["category:gear"]);
  });
});

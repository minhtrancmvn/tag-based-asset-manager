// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddDroppedDialog } from "./AddDroppedDialog";
import type { DropOutcome, DropPreview, LibraryMoveProgress } from "../types";
import type { AddDroppedOutcome, PreviewDropOutcome } from "../useLibrary";

afterEach(cleanup);
const golden = JSON.parse(readFileSync(resolve("fixtures/drop.json"), "utf8")) as { ready: Extract<DropPreview, { status: "ready" }>; done: Extract<DropOutcome, { status: "done" }>; cancelled: { status: "cancelled" } };
const all: AddDroppedOutcome = { status: "done", assets: null, result: { added: golden.done.result.added, notAdded: [] } };

async function open(preview: PreviewDropOutcome | Promise<PreviewDropOutcome> = golden.ready, add: AddDroppedOutcome | Promise<AddDroppedOutcome> = all) {
  const props = { folderName: "F", onPreview: vi.fn(async () => preview), onAdd: vi.fn((_: (progress: LibraryMoveProgress) => void) => Promise.resolve(add)), onStop: vi.fn(), onClose: vi.fn() };
  await act(async () => { render(<StrictMode><AddDroppedDialog {...props} /></StrictMode>); });
  return props;
}
const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const escape = () => act(async () => { fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); });
const later = <T,>() => { let settle!: (value: T) => void; return { promise: new Promise<T>((done) => { settle = done; }), settle: (value: T) => act(async () => settle(value)) }; };

describe("adding dropped files", () => {
  it("shows the items, new names and what can't be added, and copies only after a confirmation", async () => {
    const { onPreview, onAdd, onClose } = await open();
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("region", { name: "Items to add" }).textContent).toBe("dragon.stl The name is taken, so it is added as dragon 2.stl · 20 BSet Folder, 3 files, 60 B");
    expect(screen.getByRole("region", { name: "Items that can't be added" }).textContent).toBe("link.stl It is a link or not a regular file");
    expect(onAdd).not.toHaveBeenCalled();
    // One Enter is enough.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add 2 items" }));
    await click("Add 2 items");
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("only closes when nothing can be added", async () => {
    await open({ status: "ready", items: golden.ready.items.slice(2) });
    expect(screen.queryByRole("button", { name: /^Add / })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });

  it("cancels while it still looks, also when the stop comes too late", async () => {
    const answer = later<PreviewDropOutcome>();
    const { onStop, onClose } = await open(answer.promise);
    await escape();
    await escape();
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await answer.settle(golden.ready);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Add 2 items" })).toBeNull();
  });

  it("shows the progress, and stops until the copies get their names", async () => {
    const answer = later<AddDroppedOutcome>();
    const { onAdd, onStop, onClose } = await open(golden.ready, answer.promise);
    await click("Add 2 items");
    const report = (over: Partial<LibraryMoveProgress>) => act(() => onAdd.mock.calls[0]![0]({ runId: "r", doneBytes: 40, totalBytes: 160, finishing: false, ...over }));
    report({});
    expect(screen.getByRole<HTMLProgressElement>("progressbar", { name: "Copy progress" }).value).toBe(40);
    expect(screen.getByRole("dialog").textContent).toContain("20 B of 80 B");
    report({ finishing: true });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Stop" }).disabled).toBe(true);
    await escape();
    expect(onStop).not.toHaveBeenCalled();
    report({});
    await click("Stop");
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe("Stopping…");
    expect(onClose).not.toHaveBeenCalled();
    await answer.settle(golden.cancelled);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lists what was not added", async () => {
    const { onClose } = await open(golden.ready, { ...golden.done, assets: null });
    await click("Add 2 items");
    expect(screen.getByRole("status").textContent).toBe("1 of 2 items added.");
    expect(screen.getByRole("region", { name: "Items not added" }).textContent).toBe("link.stl It is a link or not a regular file");
    expect(onClose).not.toHaveBeenCalled();
    await click("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("can be tried again after a refusal", async () => {
    const { onAdd, onClose } = await open(golden.ready, { status: "refused", error: { message: "There is not enough free space for these items", path: null, details: null } });
    await click("Add 2 items");
    expect(screen.getByRole("alert").textContent).toBe("There is not enough free space for these items. Nothing was added.");
    expect(onClose).not.toHaveBeenCalled();
    await click("Add 2 items");
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it("says why the items can't be looked at", async () => {
    await open({ status: "failed", error: { message: "The folder's metadata can't be read", path: null, details: "Disk broke" } });
    expect(screen.getByRole("alert").textContent).toBe("The folder's metadata can't be read: Disk broke");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });
});

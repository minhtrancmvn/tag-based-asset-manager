// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddDroppedDialog } from "./AddDroppedDialog";
import type { SuggestedTag } from "../suggestedTags";
import type { DropOutcome, DropPreview, LibraryMoveProgress } from "../types";
import type { AddDroppedOutcome, PreviewDropOutcome } from "../useLibrary";

afterEach(cleanup);
const golden = JSON.parse(readFileSync(resolve("fixtures/drop.json"), "utf8")) as { ready: Extract<DropPreview, { status: "ready" }>; zips: Extract<DropPreview, { status: "ready" }>; done: Extract<DropOutcome, { status: "done" }>; cancelled: { status: "cancelled" } };
const all: AddDroppedOutcome = { status: "done", assets: null, result: { added: golden.done.result.added, notAdded: [] } };

async function open(preview: PreviewDropOutcome | Promise<PreviewDropOutcome> = golden.ready, add: AddDroppedOutcome | Promise<AddDroppedOutcome> = all, unpacking?: { copies: boolean; part?: boolean }, suggest?: (name: string | null, tags: readonly string[]) => SuggestedTag[]) {
  const props = { folderName: "F", unpacking, suggest, availableTags: ["dragon", "style:flexi"], onPreview: vi.fn(async () => preview), onAdd: vi.fn((_unpack: boolean, _: (progress: LibraryMoveProgress) => void, _copy: boolean, _tags: string[]) => Promise.resolve(add)), onStop: vi.fn(), onClose: vi.fn() };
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

  it("offers tags that fit, given the single name and the tags so far", async () => {
    const suggest = vi.fn((_name: string | null, tags: readonly string[]) => tags.length === 0 ? [{ tag: "style:flexi", why: "on 2 of 2 other files here" }] : []);
    const { onAdd } = await open(golden.ready, all, undefined, suggest);
    expect(suggest).toHaveBeenLastCalledWith(null, []);
    await click("Add style:flexi, on 2 of 2 other files here");
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
    expect(screen.queryByRole("group", { name: "Suggested tags" })).toBeNull();
    await click("Add 2 items");
    expect(onAdd).toHaveBeenCalledWith(true, expect.any(Function), true, ["style:flexi"], false);
  });

  it("unpacks ZIP files unless that is turned off", async () => {
    const { onPreview, onAdd } = await open(golden.zips);
    const list = () => screen.getByRole("region", { name: "Items to add" }).textContent;
    const choice = screen.getByRole<HTMLInputElement>("checkbox", { name: "Unpack ZIP files" });
    expect(choice.checked).toBe(true);
    expect(list()).toBe("Dragon From Dragon.zip · The name is taken, so it is added as Dragon 2 · Folder, 12 files, 240 Blocked.zip Added as a ZIP file, because it is protected with a password · 20 B");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add 2 items" }));
    fireEvent.click(choice);
    expect(list()).toBe("Dragon.zip 20 Blocked.zip 20 B");
    expect(onPreview).toHaveBeenCalledTimes(1);
    await click("Add 2 items");
    expect(onAdd).toHaveBeenCalledWith(false, expect.any(Function), true, [], false);
  });

  it("names the one item taken out of a ZIP, and never offers the Trash for that ZIP", async () => {
    const { onAdd } = await open({ status: "ready", items: [golden.zips.unpacked![0]!], unpacked: null }, all, { copies: false, part: true });
    expect(screen.getByRole("dialog", { name: "Unpack one item" })).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("The ZIP file stays where it is.")).toBeTruthy();
    await click("Unpack Dragon");
    expect(onAdd).toHaveBeenCalledWith(true, expect.any(Function), true, [], false);
  });

  it("keeps the choice after a refusal", async () => {
    const { onAdd } = await open(golden.zips, { status: "refused", error: { message: "“Dragon.zip” could not be unpacked, because it is damaged. Turn off Unpack ZIP files to add it as it is", path: null, details: null } });
    await click("Add 2 items");
    expect(onAdd).toHaveBeenLastCalledWith(true, expect.any(Function), true, [], false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Unpack ZIP files" }));
    await click("Add 2 items");
    expect(onAdd).toHaveBeenLastCalledWith(false, expect.any(Function), true, [], false);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Unpack ZIP files" }).checked).toBe(false);
  });

  it("offers no choice when there is nothing to unpack, but says why", async () => {
    await open({ status: "ready", items: golden.zips.items.slice(1), unpacked: golden.zips.unpacked!.slice(1) });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("region", { name: "Items to add" }).textContent).toContain("because it is protected with a password");
    cleanup();
    await open();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("can still add a ZIP file whose tags are already used", async () => {
    const used = { ...golden.zips.unpacked![0]!, name: "Dragon.zip", newName: null, problem: "Tags in it already belong to something in this library" };
    await open({ status: "ready", items: golden.zips.items.slice(0, 1), unpacked: [used] });
    expect(screen.queryByRole("button", { name: /^Add / })).toBeNull();
    expect(screen.getByRole("region", { name: "Items that can't be added" }).textContent).toContain("already belong");
    fireEvent.click(screen.getByRole("checkbox", { name: "Unpack ZIP files" }));
    await click("Add 1 item");
  });

  it("only closes when nothing can be added", async () => {
    await open({ status: "ready", items: golden.ready.items.slice(2), unpacked: null });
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
    const report = (over: Partial<LibraryMoveProgress>) => act(() => onAdd.mock.calls[0]![1]({ runId: "r", doneBytes: 40, totalBytes: 160, finishing: false, ...over }));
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

  describe("tags for the new items", () => {
    const box = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Tags for the new items" });
    const type = (value: string) => fireEvent.change(box(), { target: { value } });
    const chosen = () => [...screen.queryByRole("group", { name: "Tags to add" })?.querySelectorAll("button") ?? []].map((button) => button.firstChild!.textContent);

    it("collects them, suggests known ones and hands them on, with text that was not confirmed", async () => {
      const { onAdd } = await open();
      type(" Gift ");
      fireEvent.keyDown(box(), { key: "Enter" });
      type("gift");
      fireEvent.keyDown(box(), { key: "Enter" });
      type("flex");
      fireEvent.click(screen.getByRole("option", { name: "style:flexi" }));
      expect(chosen()).toEqual(["gift", "style:flexi"]);
      expect(onAdd).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "gift Remove" }));
      expect(chosen()).toEqual(["style:flexi"]);
      expect(document.activeElement).toBe(box());
      type("Desk Clamp");
      await click("Add 2 items");
      expect(onAdd).toHaveBeenCalledWith(true, expect.any(Function), true, ["style:flexi", "desk clamp"], false);
    });

    it("keeps them after a refusal", async () => {
      const { onAdd } = await open(golden.ready, { status: "refused", error: { message: "Full", path: null, details: null } });
      type("gift");
      await click("Add 2 items");
      expect(chosen()).toEqual(["gift"]);
      expect(box().value).toBe("");
      await click("Add 2 items");
      expect(onAdd).toHaveBeenLastCalledWith(true, expect.any(Function), true, ["gift"], false);
    });

    it("says when they could not be saved", async () => {
      const { onClose } = await open(golden.ready, { ...all, notSaved: "The tags could not be saved: Disk full" } as AddDroppedOutcome);
      await click("Add 2 items");
      expect(screen.getByRole("alert").textContent).toContain("Disk full");
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("asks for none when nothing can be added", async () => {
      await open({ status: "ready", items: golden.ready.items.slice(2), unpacked: null });
      expect(screen.queryByRole("combobox")).toBeNull();
    });
  });

  describe("for ZIP files of the library", () => {
    const items = [golden.zips.unpacked![0]!, { ...golden.zips.items[1]!, problem: "It is protected with a password" }];
    const ready: PreviewDropOutcome = { status: "ready", items, unpacked: null };

    it("says what is unpacked, and that the ZIP files stay", async () => {
      const { onAdd } = await open(ready, all, { copies: true });
      expect(screen.getByRole("dialog", { name: "Unpack ZIP files" }).textContent).toContain("In F");
      expect(screen.getByRole("region", { name: "Items to unpack" }).textContent).toContain("From Dragon.zip");
      expect(screen.getByRole("region", { name: "Items that can't be unpacked" }).textContent).toContain("password");
      expect(screen.getByText("The ZIP file stays where it is.")).toBeTruthy();
      expect(screen.getAllByRole("checkbox")).toHaveLength(2);
      fireEvent.click(screen.getByRole("checkbox", { name: "Copy tags and notes from the ZIP file" }));
      await click("Unpack 1 ZIP file");
      expect(onAdd).toHaveBeenCalledWith(true, expect.any(Function), false, [], false);
    });

    it("offers no copy without tags or notes", async () => {
      const { onAdd } = await open(ready, all, { copies: false });
      expect(screen.queryByRole("checkbox", { name: /Copy tags/ })).toBeNull();
      fireEvent.click(screen.getByRole("checkbox", { name: "Move the ZIP file to Trash / Recycle Bin afterwards" }));
      expect(screen.getByText("Undo brings the ZIP files back.")).toBeTruthy();
      await click("Unpack 1 ZIP file");
      expect(onAdd).toHaveBeenCalledWith(true, expect.any(Function), true, [], true);
    });

    it("stays open when the tags could not be saved", async () => {
      const { onClose } = await open(ready, { ...all, notSaved: "The tags and notes could not be saved: Disk full" } as AddDroppedOutcome, { copies: true });
      await click("Unpack 1 ZIP file");
      expect(screen.getByRole("status").textContent).toBe("1 of 1 item unpacked.");
      expect(screen.getByRole("alert").textContent).toContain("Disk full");
      expect(screen.queryByText("Not unpacked")).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});

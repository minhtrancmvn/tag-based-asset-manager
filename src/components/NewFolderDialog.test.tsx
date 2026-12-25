// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewFolderDialog } from "./NewFolderDialog";
import type { Asset } from "../types";
import type { NewFolderOutcome } from "../useLibrary";

afterEach(cleanup);
const item = (name: string, over: Partial<Asset> = {}): Asset => ({ id: `path:${name}`, name, relativePath: name, kind: "folder", extension: null, modifiedAt: null, sizeBytes: null, tags: [], status: "ready", ...over });

function setup(over: Partial<Parameters<typeof NewFolderDialog>[0]> = {}) {
  const props = { parentName: "Models", siblings: [] as Asset[], busy: false, onClose: vi.fn(), onCreate: vi.fn(async (): Promise<NewFolderOutcome> => ({ status: "done", folderId: "path:x" })), ...over };
  render(<NewFolderDialog {...props} />);
  return props;
}
const input = () => screen.getByRole<HTMLInputElement>("textbox");
const make = () => screen.getByRole<HTMLButtonElement>("button", { name: "Make folder" });
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const submit = () => act(async () => { fireEvent.submit(input().form!); });

describe("NewFolderDialog", () => {
  it("starts with a free name, selected, and makes the folder", async () => {
    const { onCreate, onClose } = setup({ siblings: [item("new FOLDER"), item("New folder 2", { status: "missing" })] });
    expect(input().value).toBe("New folder 3");
    expect(document.activeElement).toBe(input());
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 12]);
    await submit();
    expect(onCreate).toHaveBeenCalledWith("New folder 3");
    expect(onClose).toHaveBeenCalledOnce();
  });
  it.each([
    ["", "Type a name."],
    ["a/b", "A name can't contain / \\ : * ? \" < > |"],
    ["TAKEN", "An item in this folder already has this name."],
    ["gone", "The tags of a missing item with this name are still here. Reconnect or remove that entry first."],
  ])("refuses the name %j", async (name, why) => {
    const { onCreate } = setup({ siblings: [item("Taken"), item("Gone", { status: "missing" })] });
    type(name);
    expect(screen.getByRole("status").textContent).toBe(why);
    expect(make().disabled).toBe(true);
    await submit();
    expect(onCreate).not.toHaveBeenCalled();
  });
  it("stays open with the reason when native refuses", async () => {
    const { onClose } = setup({ onCreate: vi.fn(async (): Promise<NewFolderOutcome> => ({ status: "refused", error: { message: "The folder could not be made", path: null, details: "Permission denied" } })) });
    await submit();
    expect(screen.getByRole("alert").textContent).toBe("The folder could not be made Permission denied");
    expect(document.activeElement).toBe(input());
    expect(onClose).not.toHaveBeenCalled();
  });
  it("closes when the list was read again instead, and with Escape", async () => {
    const { onClose } = setup({ onCreate: vi.fn(async (): Promise<NewFolderOutcome> => ({ status: "stale-refreshed" })) });
    await submit();
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

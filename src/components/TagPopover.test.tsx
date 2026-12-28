// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { TagPopover } from "./TagPopover";
import type { Asset } from "../types";

afterEach(cleanup);

const asset: Asset = { id: "path:a.stl", name: "a.stl", relativePath: "Models/a.stl", kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1, tags: ["kept"], status: "ready" };

function open(overrides: Partial<ComponentProps<typeof TagPopover>> = {}) {
  const props: ComponentProps<typeof TagPopover> = {
    asset, place: { left: 10, top: 20, bottom: 40 }, availableTags: ["kept", "theme:dragon"], disabled: false, saving: false,
    onAdd: vi.fn(async () => true), onRemove: vi.fn(async () => true), onClose: vi.fn(), ...overrides,
  };
  const view = render(<TagPopover {...props} />);
  return { props, again: (extra: Partial<typeof props>) => view.rerender(<TagPopover {...props} {...extra} />) };
}
const field = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const done = async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Done" })); }); };
const beside = () => fireEvent.mouseDown(document.querySelector(".tag-popover-backdrop")!);

describe("TagPopover", () => {
  it("starts in the field, adds with Enter and stays open for the next tag", async () => {
    const { props } = open();
    expect(document.activeElement).toBe(field());
    type("Theme:Dragon");
    await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
    expect(props.onAdd).toHaveBeenCalledWith("theme:dragon");
    expect(field().value).toBe("");
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("gives the focus back to the field after a save", () => {
    const { again } = open();
    again({ saving: true });
    field().blur();
    again({ saving: false });
    expect(document.activeElement).toBe(field());
  });

  it("removes a tag, and says so when that fails", async () => {
    const { props } = open({ onRemove: vi.fn(async () => false) });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove tag kept" })); });
    expect(props.onRemove).toHaveBeenCalledWith("kept");
    expect(screen.getByRole("alert").textContent).toContain("not changed");
  });

  it("Done adds a typed tag first, and stays open with the text when it can't be saved", async () => {
    const onAdd = vi.fn(async () => false);
    const { props } = open({ onAdd });
    type(" New ");
    await done();
    expect(onAdd).toHaveBeenCalledWith("new");
    expect(props.onClose).not.toHaveBeenCalled();
    expect(field().value).toBe(" New ");
    onAdd.mockResolvedValue(true);
    await done();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("Done writes nothing for an empty field or a tag the item has", async () => {
    const { props } = open();
    await done();
    type("KEPT");
    await done();
    expect(props.onAdd).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it("closes with a click beside it, but not while a tag is typed or saved", () => {
    const { props, again } = open();
    type("half");
    beside();
    type("");
    again({ saving: true });
    beside();
    expect(props.onClose).not.toHaveBeenCalled();
    again({ saving: false });
    beside();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape from the field and from a tag's button, after the list of matches", () => {
    const { props } = open();
    type("dra");
    expect(screen.getByRole("option", { name: "theme:dragon" })).toBeTruthy();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("button", { name: "Remove tag kept" }), { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it("opens above its place when there is no room below, and stays inside the window", () => {
    const size = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 320, height: 150 } as DOMRect);
    open({ place: { left: window.innerWidth - 20, top: window.innerHeight - 60, bottom: window.innerHeight - 40 } });
    const box = screen.getByRole("dialog", { name: "Tags of a.stl" });
    size.mockRestore();
    expect(box.style.left).toBe(`${window.innerWidth - 328}px`);
    expect(box.style.top).toBe(`${window.innerHeight - 60 - 4 - 150}px`);
  });
});

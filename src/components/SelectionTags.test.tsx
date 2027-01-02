// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "../types";
import { SelectionTags } from "./SelectionTags";

afterEach(cleanup);
const item = (name: string, tags: string[], over: Partial<Asset> = {}) => ({ id: name, name, relativePath: name, kind: "file", tags, status: "ready", metadataState: "valid", metadataRevision: "r", ...over }) as Asset;
const a = item("a", ["pla", "Status:Done"]);
const b = item("b", ["pla"]);
const gone = item("gone", ["pla"], { status: "missing" });

function setup(selected: Asset[], value = "") {
  const calls = { onAdd: vi.fn(), onRemove: vi.fn(), onValueChange: vi.fn(), onEscape: vi.fn() };
  render(<SelectionTags selected={selected} size="2 MB" availableTags={[]} disabled={false} value={value} {...calls} />);
  return calls;
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

describe("the tags of a selection", () => {
  it("adds a tag to those without it and takes it off those with it", () => {
    const { onAdd, onRemove } = setup([a, b]);
    expect([...document.querySelectorAll(".selection-tag")].map((chip) => chip.textContent)).toEqual(["pla", "status:done1"]);
    expect(screen.queryByRole("button", { name: "Add pla to all" })).toBeNull();
    fireEvent.click(button("Add status:done to all"));
    expect(onAdd).toHaveBeenCalledWith([b], "status:done");
    fireEvent.click(button("Remove status:done from all"));
    expect(onRemove).toHaveBeenCalledWith([a], "status:done");
    fireEvent.click(button("Remove pla from all"));
    expect(onRemove).toHaveBeenLastCalledWith([a, b], "pla");
  });

  it("adds a typed tag and leaves out what can't be changed", () => {
    const { onAdd, onValueChange } = setup([a, b, gone], " Flexi ");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(onAdd).toHaveBeenCalledWith([a, b], "flexi");
    expect(onValueChange).toHaveBeenLastCalledWith("");
    expect(screen.getByText(/^1 item is left out/)).toBeTruthy();
  });

  it("writes nothing when all of them have the typed tag", () => {
    const { onAdd } = setup([a, b], "PLA");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("shows the first of many tags until asked for all", () => {
    setup([item("x", Array.from({ length: 20 }, (_, index) => `t${index}`)), b]);
    expect(document.querySelectorAll(".selection-tag")).toHaveLength(15);
    fireEvent.click(button("Show 6 more"));
    expect(document.querySelectorAll(".selection-tag")).toHaveLength(21);
  });

  it("drops typed text when the selection ends", () => {
    const { onValueChange } = setup([a, b], "half");
    cleanup();
    expect(onValueChange).toHaveBeenCalledWith("");
  });
});

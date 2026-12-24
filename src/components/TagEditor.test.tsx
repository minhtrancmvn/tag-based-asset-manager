// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { TagEditor as ControlledTagEditor } from "./TagEditor";

/** App owns the draft; this keeps it in local state the way App's per-asset drafts do. */
function TagEditor(props: Omit<ComponentProps<typeof ControlledTagEditor>, "value" | "onValueChange">) {
  const [value, setValue] = useState("");
  return <ControlledTagEditor {...props} value={value} onValueChange={setValue} />;
}

afterEach(cleanup);

function editor(onAdd: (tag: string) => Promise<boolean>, onRemove: (tag: string) => Promise<boolean> = vi.fn(async () => true)) {
  return render(<TagEditor tags={["category:animal"]} availableTags={["category:animal", "style:flexi", "theme:fantasy"]} onAdd={onAdd} onRemove={onRemove} />);
}

describe("TagEditor", () => {
  it("normalizes input and adds on Enter", async () => {
    const onAdd = vi.fn(async (_tag: string) => true);
    editor(onAdd);
    const input = screen.getByRole("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: "  STYLE:Flexi  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledWith("style:flexi");
    await vi.waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
  });

  it("adds typed value on Enter even when matching suggestions exist", async () => {
    const onAdd = vi.fn(async () => true);
    editor(onAdd);
    const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: "style:flex" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledWith("style:flex");
    expect(onAdd).not.toHaveBeenCalledWith("style:flexi");
  });

  const options = () => screen.queryAllByRole("option").map((option) => option.textContent);

  it("lists the matching tags while typing, with the matching part marked", () => {
    editor(vi.fn(async () => true));
    const input = screen.getByRole("combobox", { name: "Add tag" });
    expect(options()).toEqual([]);
    fireEvent.change(input, { target: { value: "FLE" } });
    expect(options()).toEqual(["style:flexi"]);
    expect(document.querySelector("mark")!.textContent).toBe("fle");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    fireEvent.change(input, { target: { value: "animal" } });
    expect(options()).toEqual([]);
  });

  it("adds a suggestion by click, without the row seeing the click", () => {
    const onAdd = vi.fn(async (_tag: string) => true);
    const onRow = vi.fn();
    render(<div onClick={onRow}><TagEditor tags={[]} availableTags={["style:flexi", "theme:fantasy"]} onAdd={onAdd} onRemove={vi.fn(async () => true)} /></div>);
    fireEvent.change(screen.getByRole("combobox", { name: "Add tag" }), { target: { value: "f" } });
    fireEvent.click(screen.getByRole("option", { name: "theme:fantasy" }));
    expect(onAdd).toHaveBeenCalledWith("theme:fantasy");
    expect(options()).toEqual([]);
    expect(onRow).not.toHaveBeenCalled();
  });

  it("adds the suggestion chosen with the arrow keys, and goes back to the typed text past the end", () => {
    const onAdd = vi.fn(async (_tag: string) => false);
    render(<TagEditor tags={[]} availableTags={["style:flexi", "theme:fantasy"]} onAdd={onAdd} onRemove={vi.fn(async () => true)} />);
    const input = screen.getByRole("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: "f" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { selected: true }).id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.queryByRole("option", { selected: true })).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledWith("theme:fantasy");
  });

  it("leaves Enter to the input method while it composes a word", () => {
    const onAdd = vi.fn(async (_tag: string) => true);
    editor(onAdd);
    const input = screen.getByRole("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: "mèo" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("cancels with Escape: the list first, then the typed text, back to the row", () => {
    render(<div data-asset-id="a" tabIndex={0}><TagEditor tags={[]} availableTags={["style:flexi"]} onAdd={vi.fn(async () => true)} onRemove={vi.fn(async () => true)} /></div>);
    const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
    input.focus();
    fireEvent.change(input, { target: { value: "fle" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(options()).toEqual([]);
    expect(input.value).toBe("fle");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(document.querySelector("[data-asset-id]"));
  });

  it("filters by clicking tag label without removing it", () => {
    const onFilter = vi.fn();
    render(<TagEditor tags={["category:animal"]} availableTags={[]} onFilter={onFilter} onAdd={vi.fn(async () => true)} onRemove={vi.fn(async () => true)} />);
    fireEvent.click(screen.getByRole("button", { name: "category:animal" }));
    expect(onFilter).toHaveBeenCalledWith("category:animal");
  });

  it("removes tag via chip remove control", () => {
    const onRemove = vi.fn(async () => true);
    render(<TagEditor tags={["category:animal"]} availableTags={[]} onAdd={vi.fn(async () => true)} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove tag category:animal" }));
    expect(onRemove).toHaveBeenCalledWith("category:animal");
  });

  it("keeps input text when add fails and clears only on success", async () => {
    const onAdd = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    editor(onAdd);
    const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: " new-tag " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await vi.waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(input.value).toBe(" new-tag ");
    fireEvent.keyDown(input, { key: "Enter" });
    await vi.waitFor(() => expect(input.value).toBe(""));
  });

  it("ignores repeated Enter while an add is pending", async () => {
    let resolveAdd: ((success: boolean) => void) | undefined;
    const onAdd = vi.fn(() => new Promise<boolean>((resolve) => { resolveAdd = resolve; }));
    editor(onAdd);
    const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: "theme:fantasy" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onAdd).toHaveBeenCalledTimes(1);
    resolveAdd?.(true);
    await vi.waitFor(() => expect(input.value).toBe(""));
  });

  it("does not clear input optimistically before edit promise resolves", async () => {
    let resolveAdd: ((success: boolean) => void) | undefined;
    const onAdd = vi.fn(() => new Promise<boolean>((resolve) => { resolveAdd = resolve; }));
    editor(onAdd);
    const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Add tag" });
    fireEvent.change(input, { target: { value: "theme:fantasy" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("theme:fantasy");
    resolveAdd?.(true);
    await vi.waitFor(() => expect(input.value).toBe(""));
  });

  it("prevents add and remove while disabled or busy", () => {
    const onAdd = vi.fn(async () => true);
    const onRemove = vi.fn(async () => true);
    render(<TagEditor tags={["category:animal"]} availableTags={[]} disabled busy onAdd={onAdd} onRemove={onRemove} />);
    expect((screen.getByRole("combobox", { name: "Add tag" }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Remove tag category:animal" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove tag category:animal" }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });
});

describe("TagEditor draft ownership", () => {
  it("shows the value it is given and reports typing, so a remount keeps the draft", () => {
    const onValueChange = vi.fn();
    const first = render(<ControlledTagEditor tags={[]} availableTags={[]} onAdd={vi.fn(async () => true)} onRemove={vi.fn(async () => true)} value="half typed" onValueChange={onValueChange} />);
    const input = screen.getByRole("combobox", { name: "Add tag" }) as HTMLInputElement;
    expect(input.value).toBe("half typed");
    fireEvent.change(input, { target: { value: "half typed more" } });
    expect(onValueChange).toHaveBeenCalledWith("half typed more");
    first.unmount();
    render(<ControlledTagEditor tags={[]} availableTags={[]} onAdd={vi.fn(async () => true)} onRemove={vi.fn(async () => true)} value="half typed" onValueChange={onValueChange} />);
    expect((screen.getByRole("combobox", { name: "Add tag" }) as HTMLInputElement).value).toBe("half typed");
  });
});

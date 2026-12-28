// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_OPEN_WITH, OpenWithMenu, type OpenWithMenuProps } from "./OpenWithMenu";
import type { Asset } from "../types";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const file = (index: number): Asset => ({ id: `path:${index}.stl`, name: `${index}.stl`, relativePath: `${index}.stl`, kind: "file", extension: "stl", modifiedAt: null, sizeBytes: 1, tags: [], status: "ready", metadataId: null, metadataState: "none", metadataRevision: "r" }) as Asset;
const show = (props: Partial<OpenWithMenuProps> = {}) => render(<div className="asset-context-menu"><OpenWithMenu assets={[file(1)]} disabled={false} onList={async () => []} onOpen={vi.fn()} onChoose={vi.fn()} {...props} /></div>);
const entry = () => screen.getByRole("menuitem", { name: /with$/ }) as HTMLButtonElement;

describe("OpenWithMenu", () => {
  it("is off for more files than the native part takes", () => {
    const files = Array.from({ length: MAX_OPEN_WITH + 1 }, (_, index) => file(index));
    show({ assets: files });
    expect(entry().disabled).toBe(true);
    expect(entry().title).toBe("Open at most 50 files at once");
    cleanup();
    show({ assets: files.slice(1) });
    expect(entry().disabled).toBe(false);
  });

  it("says why the programs could not be listed and still lets one choose", async () => {
    const onChoose = vi.fn();
    show({ onList: async () => ({ message: "Asset is unavailable", path: "1.stl", details: "gone" }), onChoose });
    fireEvent.click(entry());
    expect(screen.getByText("Looking for programs…")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toBe("Asset is unavailable (gone)");
    fireEvent.click(screen.getByRole("menuitem", { name: "Choose another program…" }));
    expect(onChoose).toHaveBeenCalledOnce();
  });

  it("unfolds after the pointer rested on it, without taking the focus", async () => {
    vi.useFakeTimers();
    const onList = vi.fn(async () => [{ id: "p", name: "Slicer", isDefault: false }]);
    show({ onList });
    entry().focus();
    fireEvent.pointerEnter(entry(), { pointerType: "mouse" });
    fireEvent.pointerLeave(entry());
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(onList).not.toHaveBeenCalled();
    fireEvent.pointerEnter(entry(), { pointerType: "mouse" });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.getByRole("menuitem", { name: "Slicer" })).toBeTruthy();
    expect(document.activeElement).toBe(entry());
    fireEvent.click(entry());
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Slicer" }));
    expect(onList).toHaveBeenCalledOnce();
  });

  it("unfolds to the other side near the window's edge", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const list = this.classList.contains("open-with-list");
      const [left, top, width, height] = list ? [0, 0, 240, 300] : [window.innerWidth - 250, window.innerHeight - 60, 240, 30];
      return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) };
    });
    show();
    fireEvent.click(entry());
    const list = screen.getByRole("menu", { name: "Programs" });
    expect(list.style.left).toBe(`${window.innerWidth - 250 - 242}px`);
    expect(list.style.top).toBe(`${window.innerHeight - 308}px`);
  });
});

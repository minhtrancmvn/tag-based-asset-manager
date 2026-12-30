// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DropFromOutside } from "./DropFromOutside";
import type { Asset, DropSignal } from "../types";

const row = (relativePath: string, kind: Asset["kind"]): Asset => ({ id: `path:${relativePath}`, name: relativePath.split("/").pop()!, relativePath, kind, extension: null, modifiedAt: null, sizeBytes: 1, tags: [], status: "ready" });
const assets = [row(".", "folder"), row("F", "folder"), row("a.stl", "file")];
const byId = new Map(assets.map((asset) => [asset.id, asset]));
let under: Element | null = null;
let at: number[] = [];
let list: HTMLDivElement;

beforeEach(() => {
  document.elementFromPoint = (x, y) => { at = [x, y]; return under; };
  list = document.createElement("div");
  list.innerHTML = "<p id='empty'></p><div data-asset-id='path:F'></div><div data-asset-id='path:a.stl'></div>";
  list.getBoundingClientRect = () => ({ left: 0, right: 500, top: 100, bottom: 500 }) as DOMRect;
  document.body.append(list);
});
afterEach(() => { cleanup(); list.remove(); under = null; Reflect.deleteProperty(document, "elementFromPoint"); });

function setup(over: { blocked?: string } = {}) {
  let send!: (signal: DropSignal) => void;
  const props = { scrollRef: { current: list }, blocked: null as string | null, assetsById: byId, openFolder: assets[0], libraryName: "Workshop", listen: (on: typeof send) => { send = on; }, onDrop: vi.fn(), onRefused: vi.fn(), ...over };
  render(<DropFromOutside {...props} />);
  const signal = (phase: "over" | "dropped", target: Element | null, extra = {}) => act(() => { under = target; send({ phase, x: 50, y: 300, viewHeight: window.innerHeight, count: 1, ...(phase === "dropped" ? { dropId: "d1" } : {}), ...extra } as DropSignal); });
  return { ...props, signal, left: () => act(() => send({ phase: "left" })) };
}
const label = () => document.querySelector("[data-testid='outside-drop']")?.textContent ?? null;
const item = (id: string) => list.querySelector(`[data-asset-id='path:${id}']`)!;

describe("files dragged from another program", () => {
  it("names the folder under the pointer, and the open one elsewhere in the list", () => {
    const { signal, left } = setup();
    signal("over", item("F"));
    expect(label()).toBe("1 itemAdd to F");
    expect(item("F").hasAttribute("data-drop-over")).toBe(true);
    for (const target of [item("a.stl"), list.querySelector("#empty")]) {
      signal("over", target, { count: 3 });
      expect(label()).toBe("3 itemsAdd to Workshop");
      expect(list.querySelector("[data-drop-over]")).toBeNull();
    }
    signal("over", document.body);
    expect(label()).toBe("1 itemDrop on a folder");
    left();
    expect(label()).toBeNull();
  });

  it("counts from below a title bar that covers the page", () => {
    setup().signal("over", item("F"), { viewHeight: window.innerHeight + 33 });
    expect(at).toEqual([50, 267]);
  });

  it("hands a drop on once, and lets go of one that goes nowhere", () => {
    const { signal, onDrop, onRefused } = setup();
    signal("over", item("F"));
    signal("dropped", item("F"));
    expect(onDrop.mock.calls).toEqual([["d1", assets[1]]]);
    expect(label()).toBeNull();
    expect(list.querySelector("[data-drop-over]")).toBeNull();
    expect(onRefused).not.toHaveBeenCalled();
    signal("dropped", document.body, { dropId: "d2" });
    expect(onRefused.mock.calls).toEqual([["d2"]]);
    expect(onDrop).toHaveBeenCalledTimes(1);
  });

  it("says why nothing can be added right now", () => {
    const { signal, onDrop, onRefused } = setup({ blocked: "Close the open window first" });
    signal("over", item("F"), { y: 110 });
    expect(label()).toBe("1 itemClose the open window first");
    expect(item("F").hasAttribute("data-drop-over")).toBe(false);
    expect(list.scrollTop).toBe(0);
    signal("dropped", item("F"));
    expect(onRefused).toHaveBeenCalledWith("d1");
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("scrolls the list near its edges only", () => {
    const { signal } = setup();
    signal("over", item("F"), { y: 490 });
    signal("over", item("F"), { y: 490 });
    expect(list.scrollTop).toBe(28);
    signal("over", item("F"));
    expect(list.scrollTop).toBe(28);
    signal("over", item("F"), { y: 110 });
    expect(list.scrollTop).toBe(14);
  });
});

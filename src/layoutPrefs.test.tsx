// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { LAYOUT_SAVE_DELAY_MS, useRememberedLayout, type LayoutPrefs } from "./layoutPrefs";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn() }));

// The same object the native tests read, so neither side can change its shape alone.
const saved: LayoutPrefs = JSON.parse(readFileSync("fixtures/layout-prefs.json", "utf8"));
const defaults: LayoutPrefs = { ...saved, layout: "list", sidebarOpen: true, sortDirection: "asc" };

let finishLoad: (value: LayoutPrefs | null) => void;
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "save_layout").map(([, args]) => (args as { layout: LayoutPrefs }).layout);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation((command) => command === "load_layout" ? new Promise((resolve) => { finishLoad = resolve as typeof finishLoad; }) : Promise.resolve(undefined));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

function start() {
  const apply = vi.fn();
  const hook = renderHook(({ current }) => useRememberedLayout(current, apply), { initialProps: { current: defaults } });
  return { apply, change: (current: LayoutPrefs) => hook.rerender({ current }), unmount: hook.unmount };
}
const load = (value: LayoutPrefs | null) => act(async () => { finishLoad(value); });
const wait = () => act(async () => { vi.advanceTimersByTime(LAYOUT_SAVE_DELAY_MS); });

describe("useRememberedLayout", () => {
  it("restores the saved arrangement without writing it back", async () => {
    const { apply, change } = start();
    await load(saved);
    expect(apply).toHaveBeenCalledExactlyOnceWith(saved);
    change({ ...saved });
    await wait();
    expect(saves()).toEqual([]);
  });

  it("saves the last of several quick changes once", async () => {
    const { change } = start();
    await load(null);
    for (const name of [310, 320, 330]) change({ ...defaults, columnWidths: { ...defaults.columnWidths, name } });
    expect(saves()).toEqual([]);
    await wait();
    expect(saves().map((layout) => layout.columnWidths.name)).toEqual([330]);
  });

  it("keeps and saves a change made before the saved arrangement arrived", async () => {
    const { apply, change } = start();
    change({ ...defaults, inspectorOpen: false });
    await wait();
    expect(saves()).toEqual([]);
    await load(saved);
    expect(apply).not.toHaveBeenCalled();
    await wait();
    expect(saves()).toEqual([{ ...defaults, inspectorOpen: false }]);
  });

  it("still saves changes when loading failed", async () => {
    vi.mocked(invoke).mockImplementation((command) => command === "load_layout" ? Promise.reject(new Error("no file")) : Promise.resolve(undefined));
    const { apply, change } = start();
    await act(async () => {});
    change(saved);
    await wait();
    expect(apply).not.toHaveBeenCalled();
    expect(saves()).toEqual([saved]);
  });

  it("does nothing in the browser", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    const { change } = start();
    change(saved);
    await wait();
    expect(invoke).not.toHaveBeenCalled();
  });
});

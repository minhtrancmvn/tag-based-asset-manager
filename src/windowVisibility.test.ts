// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { watchWindowVisibility } from "./windowVisibility";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

type Handler = () => void;

/** A stand-in for the native window: `isMinimized` answers from `minimized`, and the handlers are the window's events. */
function fakeWindow() {
  const handlers = { resized: [] as Handler[], focus: [] as Handler[] };
  const unlisten = vi.fn();
  const win = {
    minimized: false,
    isMinimized: vi.fn(async () => win.minimized),
    onResized: vi.fn(async (handler: Handler) => { handlers.resized.push(handler); return unlisten; }),
    onFocusChanged: vi.fn(async (handler: Handler) => { handlers.focus.push(handler); return unlisten; }),
  };
  return { win, handlers, unlisten };
}

let pageState: DocumentVisibilityState = "visible";
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

beforeEach(() => {
  vi.clearAllMocks();
  pageState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => pageState);
});
afterEach(() => { vi.restoreAllMocks(); });

function setPage(state: DocumentVisibilityState) {
  pageState = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("watchWindowVisibility in a browser build", () => {
  beforeEach(() => { vi.mocked(isTauri).mockReturnValue(false); });

  it("reports the page visibility at once and on every change, without the native window", () => {
    const onChange = vi.fn();
    const stop = watchWindowVisibility(onChange);
    expect(onChange).toHaveBeenLastCalledWith(true);
    setPage("hidden");
    expect(onChange).toHaveBeenLastCalledWith(false);
    setPage("visible");
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(getCurrentWindow).not.toHaveBeenCalled();
    stop();
    setPage("hidden");
    expect(onChange).toHaveBeenLastCalledWith(true);
  });
});

describe("watchWindowVisibility in a desktop build", () => {
  beforeEach(() => { vi.mocked(isTauri).mockReturnValue(true); });

  it("reports hidden when the native window is minimized while the page still says visible", async () => {
    // WebView2 on Windows keeps visibilityState "visible" for a minimized window (T18, REFRESH-10).
    const { win, handlers } = fakeWindow();
    vi.mocked(getCurrentWindow).mockReturnValue(win as never);
    const onChange = vi.fn();
    watchWindowVisibility(onChange);
    await flush();
    expect(onChange).toHaveBeenLastCalledWith(true);
    win.minimized = true;
    handlers.resized.forEach((handler) => handler());
    await flush();
    expect(document.visibilityState).toBe("visible");
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("reports visible again when the window is restored", async () => {
    const { win, handlers } = fakeWindow();
    win.minimized = true;
    vi.mocked(getCurrentWindow).mockReturnValue(win as never);
    const onChange = vi.fn();
    watchWindowVisibility(onChange);
    await flush();
    expect(onChange).toHaveBeenLastCalledWith(false);
    win.minimized = false;
    handlers.focus.forEach((handler) => handler());
    await flush();
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it("stays hidden while the page is hidden, whatever the window reports", async () => {
    const { win, handlers } = fakeWindow();
    vi.mocked(getCurrentWindow).mockReturnValue(win as never);
    const onChange = vi.fn();
    watchWindowVisibility(onChange);
    await flush();
    setPage("hidden");
    await flush();
    expect(onChange).toHaveBeenLastCalledWith(false);
    handlers.resized.forEach((handler) => handler());
    await flush();
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("calls back only when the combined value changes", async () => {
    const { win, handlers } = fakeWindow();
    vi.mocked(getCurrentWindow).mockReturnValue(win as never);
    const onChange = vi.fn();
    watchWindowVisibility(onChange);
    await flush();
    for (let i = 0; i < 3; i += 1) handlers.resized.forEach((handler) => handler());
    await flush();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("ignores an older minimized answer that arrives after a newer one", async () => {
    const { win, handlers } = fakeWindow();
    const answers: Array<(value: boolean) => void> = [];
    win.isMinimized.mockImplementation(() => new Promise<boolean>((resolve) => { answers.push(resolve); }));
    vi.mocked(getCurrentWindow).mockReturnValue(win as never);
    const onChange = vi.fn();
    watchWindowVisibility(onChange);
    await flush();
    answers[0](false);
    await flush();
    handlers.resized.forEach((handler) => handler()); // asks again: minimizing
    handlers.resized.forEach((handler) => handler()); // asks again: restored
    await flush();
    answers[2](false);
    await flush();
    answers[1](true); // the older answer arrives last
    await flush();
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it("keeps the last value when the window can't be asked", async () => {
    const { win, handlers } = fakeWindow();
    vi.mocked(getCurrentWindow).mockReturnValue(win as never);
    const onChange = vi.fn();
    watchWindowVisibility(onChange);
    await flush();
    win.isMinimized.mockRejectedValue(new Error("window gone"));
    handlers.resized.forEach((handler) => handler());
    await flush();
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("stops listening when stopped, including listeners that resolve afterwards", async () => {
    const { win, handlers, unlisten } = fakeWindow();
    let resolveResized!: (fn: () => void) => void;
    win.onResized.mockImplementation((handler: Handler) => { handlers.resized.push(handler); return new Promise<typeof unlisten>((resolve) => { resolveResized = resolve as (fn: () => void) => void; }); });
    vi.mocked(getCurrentWindow).mockReturnValue(win as never);
    const onChange = vi.fn();
    const stop = watchWindowVisibility(onChange);
    await flush();
    stop();
    await flush();
    expect(unlisten).toHaveBeenCalledTimes(1); // the focus listener, already resolved
    const lateUnlisten = vi.fn();
    resolveResized(lateUnlisten);
    await flush();
    expect(lateUnlisten).toHaveBeenCalledTimes(1);
    win.minimized = true;
    handlers.resized.forEach((handler) => handler());
    setPage("hidden");
    await flush();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Calls `onChange` with whether the window is showing, at once and whenever that changes. Returns a stop function.
 *
 * The page's `visibilityState` alone isn't enough: WebView2 on Windows keeps it "visible" while the window is
 * minimized (T18, REFRESH-10), so the watch stayed armed and Windows refused to rename the library's parent folders.
 * Desktop builds therefore also ask the native window whether it is minimized, on every resize and focus change.
 * Both checks use permissions that `core:default` already grants (`allow-is-minimized`, `allow-listen`).
 */
export function watchWindowVisibility(onChange: (visible: boolean) => void): () => void {
  let pageVisible = document.visibilityState !== "hidden";
  let minimized = false;
  let reported: boolean | null = null;
  let stopped = false;
  const report = () => {
    const visible = pageVisible && !minimized;
    if (stopped || visible === reported) return;
    reported = visible;
    onChange(visible);
  };

  let askMinimized = () => {};
  const unlisteners: Array<() => void> = [];
  if (isTauri()) {
    const nativeWindow = getCurrentWindow();
    let asked = 0;
    askMinimized = () => {
      const ask = ++asked;
      nativeWindow.isMinimized().then((value) => {
        // A slower, older answer must not overwrite a newer one.
        if (stopped || ask !== asked) return;
        minimized = value;
        report();
      }, () => { /* the window can't be asked: keep the last value */ });
    };
    const keep = (listening: Promise<() => void>) => {
      listening.then((unlisten) => { if (stopped) unlisten(); else unlisteners.push(unlisten); }, () => {});
    };
    keep(nativeWindow.onResized(() => askMinimized()));
    keep(nativeWindow.onFocusChanged(() => askMinimized()));
  }

  const onVisibility = () => {
    pageVisible = document.visibilityState !== "hidden";
    report();
    askMinimized();
  };
  document.addEventListener("visibilitychange", onVisibility);
  report();
  askMinimized();

  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", onVisibility);
    unlisteners.splice(0).forEach((unlisten) => unlisten());
  };
}

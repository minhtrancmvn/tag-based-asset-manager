import type { RefreshOutcome, WatchDegradeReason } from "./types";

export const HEALTHY_MS = 300_000;
export const DEGRADED_MS = 60_000;
export const MIN_GAP_MS = 5_000;
export const FOCUS_THROTTLE_MS = 30_000;

/** Every state that must hold a background refresh off. One true flag blocks. */
export interface RefreshBlockFlags {
  loading: boolean;
  scanning: boolean;
  operationBusy: boolean;
  installingUpdate: boolean;
  updateDialogOpen: boolean;
  otherDialogOpen: boolean;
  usageDialogOpen: boolean;
  /** An open notes editor is typed work a revision change would discard. */
  notesDraftOpen: boolean;
  /** Rows inserted above can unmount the row being typed in. */
  tagInputDraft: boolean;
  notesSaving: boolean;
  tagSaving: boolean;
  bulkEditing: boolean;
  deleting: boolean;
  recoveryBusy: boolean;
  actionBusy: boolean;
  savingTheme: boolean;
  savingUsage: boolean;
  savingSearch: boolean;
  renamePreviewing: boolean;
  renameApplying: boolean;
  contextMenuOpen: boolean;
  tagMenuOpen: boolean;
}

export function isRefreshBlocked(flags: RefreshBlockFlags): boolean {
  return Object.values(flags).some(Boolean);
}

export type RefreshStatus = "live" | "polling";
export type RefreshFinish = RefreshOutcome["status"] | "error";

export interface RefreshSchedulerDeps<Handle> {
  now: () => number;
  setTimer: (callback: () => void, ms: number) => Handle;
  clearTimer: (handle: Handle) => void;
  /** Begins a background refresh; the caller later reports `finished`. */
  start: () => void;
  isBlocked: () => boolean;
  onStatus: (status: RefreshStatus) => void;
}

export interface RefreshScheduler {
  signal(signal: { kind: "changed" | "degraded"; reason?: WatchDegradeReason }): void;
  focus(): void;
  visible(visible: boolean): void;
  armed(healthy: boolean): void;
  setPaused(paused: boolean): void;
  readonly paused: boolean;
  unblocked(): void;
  nudge(): void;
  manualScanStarted(): number;
  manualScanSucceeded(seqAtStart: number): void;
  finished(outcome: RefreshFinish): void;
  rearmDue(reason: WatchDegradeReason): boolean;
  dispose(): void;
}

type Mode = "healthy" | "degraded";

export function createRefreshScheduler<Handle>(deps: RefreshSchedulerDeps<Handle>): RefreshScheduler {
  const { now, setTimer, clearTimer, start, isBlocked, onStatus } = deps;
  let mode: Mode = "healthy";
  let seq = 0;
  let dirty = false;
  let isVisible = true;
  let paused = false;
  let inFlight = false;
  let disposed = false;
  let lastStartAt: number | null = null;
  let backoffUntil = 0;
  let lastRearmAt: number | null = null;
  let deliveredStatus: RefreshStatus | null = null;
  let lastStatusAt: number | null = null;
  let recheckTimer: Handle | null = null;
  let intervalTimer: Handle | null = null;
  let statusTimer: Handle | null = null;

  function markDirty(): void {
    seq += 1;
    dirty = true;
  }

  function clearRecheck(): void {
    if (recheckTimer !== null) {
      clearTimer(recheckTimer);
      recheckTimer = null;
    }
  }

  function startNow(): void {
    dirty = false;
    inFlight = true;
    lastStartAt = now();
    start();
  }

  // Starts when every condition holds, else waits for the gap or backoff to end. Blocked states wait for `unblocked()`.
  function evaluate(): void {
    if (disposed) return;
    clearRecheck();
    if (!dirty || !isVisible || paused || inFlight || isBlocked()) return;
    const earliest = Math.max(lastStartAt === null ? 0 : lastStartAt + MIN_GAP_MS, backoffUntil);
    const wait = earliest - now();
    if (wait > 0) {
      recheckTimer = setTimer(() => {
        recheckTimer = null;
        evaluate();
      }, wait);
      return;
    }
    startNow();
  }

  function scheduleInterval(): void {
    if (intervalTimer !== null) clearTimer(intervalTimer);
    intervalTimer = setTimer(() => {
      markDirty();
      scheduleInterval();
      evaluate();
    }, mode === "healthy" ? HEALTHY_MS : DEGRADED_MS);
  }

  // Delivers the latest mode at most once per DEGRADED_MS, even when it flaps.
  function emitStatus(): void {
    if (disposed) return;
    const label: RefreshStatus = mode === "healthy" ? "live" : "polling";
    if (statusTimer !== null) {
      clearTimer(statusTimer);
      statusTimer = null;
    }
    if (label === deliveredStatus) return;
    const wait = lastStatusAt === null ? 0 : lastStatusAt + DEGRADED_MS - now();
    if (wait > 0) {
      statusTimer = setTimer(() => {
        statusTimer = null;
        emitStatus();
      }, wait);
      return;
    }
    deliveredStatus = label;
    lastStatusAt = now();
    onStatus(label);
  }

  function setMode(next: Mode): void {
    if (next === mode) return;
    mode = next;
    scheduleInterval();
  }

  scheduleInterval();

  return {
    signal(signal): void {
      if (disposed) return;
      if (signal.kind === "changed") {
        markDirty();
      } else if (mode !== "degraded") {
        setMode("degraded");
        markDirty();
        emitStatus();
      }
      evaluate();
    },
    focus(): void {
      if (disposed) return;
      const throttled = mode === "healthy" && lastStartAt !== null && now() - lastStartAt < FOCUS_THROTTLE_MS;
      if (!throttled) markDirty();
      evaluate();
    },
    visible(visible): void {
      if (disposed) return;
      if (visible && !isVisible) markDirty();
      isVisible = visible;
      evaluate();
    },
    armed(healthy): void {
      if (disposed) return;
      setMode(healthy ? "healthy" : "degraded");
      markDirty();
      emitStatus();
      evaluate();
    },
    setPaused(next): void {
      paused = next;
      evaluate();
    },
    get paused(): boolean {
      return paused;
    },
    unblocked(): void {
      evaluate();
    },
    nudge(): void {
      if (disposed) return;
      markDirty();
      evaluate();
    },
    manualScanStarted(): number {
      return seq;
    },
    manualScanSucceeded(seqAtStart): void {
      if (seq === seqAtStart) dirty = false;
    },
    finished(outcome): void {
      inFlight = false;
      if (outcome === "stale" || outcome === "cancelled") {
        markDirty();
      } else if (outcome === "error") {
        markDirty();
        backoffUntil = now() + DEGRADED_MS;
      }
      evaluate();
    },
    rearmDue(reason): boolean {
      if (reason !== "watch-unavailable" && reason !== "watch-error") return false;
      const current = now();
      if (lastRearmAt !== null && current - lastRearmAt < DEGRADED_MS) return false;
      lastRearmAt = current;
      return true;
    },
    dispose(): void {
      disposed = true;
      clearRecheck();
      if (intervalTimer !== null) clearTimer(intervalTimer);
      if (statusTimer !== null) clearTimer(statusTimer);
      intervalTimer = null;
      statusTimer = null;
    },
  };
}

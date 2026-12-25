import type { RefreshOutcome, WatchDegradeReason } from "./types";

export const HEALTHY_MS = 300_000;
export const DEGRADED_MS = 60_000;
export const MIN_GAP_MS = 5_000;
export const FOCUS_THROTTLE_MS = 30_000;
/** After a return to the window, refreshes wait this long at most for the re-arm (the hook may wait 10 s for an earlier arm). */
export const ARM_GRACE_MS = 15_000;
/** The next interval waits at least this many times the last refresh's duration, so a slow volume isn't polled flat out. */
export const COST_FACTOR = 5;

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
  /** Rows on their way to a folder; the ones under the pointer must stay where they are. */
  dragging: boolean;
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
  /** True while a due refresh waits only on a block (an edit, dialog, menu or operation); false once it starts or is no longer due. */
  onHeld: (held: boolean) => void;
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
  /** Marks a refresh due after `ms`, when native has cleanup waiting; replaces any earlier wait, null clears it. */
  reconcileDue(ms: number | null): void;
  manualScanStarted(): number;
  manualScanSucceeded(seqAtStart: number): void;
  finished(outcome: RefreshFinish): void;
  rearmDue(reason: WatchDegradeReason): boolean;
  /** Forgets the delivered status and its throttle, so the next library's first status shows at once. */
  resetStatus(): void;
  dispose(): void;
}

type Mode = "healthy" | "degraded";

export function createRefreshScheduler<Handle>(deps: RefreshSchedulerDeps<Handle>): RefreshScheduler {
  const { now, setTimer, clearTimer, start, isBlocked, onStatus, onHeld } = deps;
  let mode: Mode = "healthy";
  let seq = 0;
  let dirty = false;
  let isVisible = true;
  let paused = false;
  let inFlight = false;
  let disposed = false;
  let lastStartAt: number | null = null;
  let lastDuration = 0;
  let held = false;
  let backoffUntil = 0;
  let lastRearmAt: number | null = null;
  let deliveredStatus: RefreshStatus | null = null;
  let lastStatusAt: number | null = null;
  let recheckTimer: Handle | null = null;
  let intervalTimer: Handle | null = null;
  let statusTimer: Handle | null = null;
  let reconcileTimer: Handle | null = null;
  /** Set from a return to the window until its re-arm reports (or ARM_GRACE_MS passes); no refresh starts meanwhile. */
  let armWaitTimer: Handle | null = null;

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

  function clearReconcile(): void {
    if (reconcileTimer !== null) {
      clearTimer(reconcileTimer);
      reconcileTimer = null;
    }
  }

  function stopArmWait(): void {
    if (armWaitTimer !== null) {
      clearTimer(armWaitTimer);
      armWaitTimer = null;
    }
  }

  function startArmWait(): void {
    stopArmWait();
    armWaitTimer = setTimer(() => {
      armWaitTimer = null;
      evaluate();
    }, ARM_GRACE_MS);
  }

  function startNow(): void {
    dirty = false;
    inFlight = true;
    lastStartAt = now();
    start();
  }

  function reportHeld(): void {
    const next = dirty && isVisible && !paused && !inFlight && armWaitTimer === null && isBlocked();
    if (next === held) return;
    held = next;
    onHeld(next);
  }

  // Starts when every condition holds, else waits for the gap or backoff to end. Blocked states wait for `unblocked()`.
  function tryStart(): void {
    if (!dirty || !isVisible || paused || inFlight || armWaitTimer !== null || isBlocked()) return;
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

  function evaluate(): void {
    if (disposed) return;
    clearRecheck();
    tryStart();
    reportHeld();
  }

  function scheduleInterval(): void {
    if (intervalTimer !== null) clearTimer(intervalTimer);
    const base = mode === "healthy" ? HEALTHY_MS : DEGRADED_MS;
    intervalTimer = setTimer(() => {
      intervalTimer = null;
      // The refresh in flight covers this tick; its finish schedules the next one.
      if (inFlight) return;
      markDirty();
      scheduleInterval();
      evaluate();
    }, Math.max(base, COST_FACTOR * lastDuration));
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
        // Something changed (for example a missing folder came back), so retry now rather than after the error backoff.
        backoffUntil = 0;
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
      const throttled = lastStartAt !== null && now() - lastStartAt < FOCUS_THROTTLE_MS;
      if (!throttled) markDirty();
      evaluate();
    },
    visible(visible): void {
      if (disposed) return;
      // Becoming visible re-arms the watch, and `armed` (or a failed arm) marks the refresh due: one start per return (C67).
      // A window focus usually comes with the return, before or after it; what it marks waits for that arm too.
      if (visible && !isVisible) startArmWait();
      isVisible = visible;
      evaluate();
    },
    armed(healthy): void {
      if (disposed) return;
      stopArmWait();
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
    reconcileDue(ms): void {
      if (disposed) return;
      clearReconcile();
      if (ms === null) return;
      reconcileTimer = setTimer(() => {
        reconcileTimer = null;
        markDirty();
        evaluate();
      }, ms);
    },
    manualScanStarted(): number {
      return seq;
    },
    manualScanSucceeded(seqAtStart): void {
      if (seq === seqAtStart) dirty = false;
      if (!disposed) reportHeld();
    },
    finished(outcome): void {
      inFlight = false;
      if (disposed) return;
      lastDuration = lastStartAt === null ? 0 : Math.max(0, now() - lastStartAt);
      if (outcome === "stale" || outcome === "cancelled") {
        // Dirty without a new seq: a manual scan that superseded this refresh still covers it.
        dirty = true;
      } else if (outcome === "error") {
        markDirty();
        backoffUntil = now() + DEGRADED_MS;
      }
      scheduleInterval();
      evaluate();
    },
    rearmDue(reason): boolean {
      if (reason !== "watch-unavailable" && reason !== "watch-error") return false;
      const current = now();
      if (lastRearmAt !== null && current - lastRearmAt < DEGRADED_MS) return false;
      lastRearmAt = current;
      return true;
    },
    resetStatus(): void {
      if (statusTimer !== null) clearTimer(statusTimer);
      statusTimer = null;
      deliveredStatus = null;
      lastStatusAt = null;
    },
    dispose(): void {
      disposed = true;
      clearRecheck();
      stopArmWait();
      clearReconcile();
      if (intervalTimer !== null) clearTimer(intervalTimer);
      if (statusTimer !== null) clearTimer(statusTimer);
      intervalTimer = null;
      statusTimer = null;
    },
  };
}

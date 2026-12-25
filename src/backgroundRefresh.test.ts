import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARM_GRACE_MS, DEGRADED_MS, FOCUS_THROTTLE_MS, HEALTHY_MS, MIN_GAP_MS, createRefreshScheduler, isRefreshBlocked } from "./backgroundRefresh";
import type { RefreshBlockFlags, RefreshStatus } from "./backgroundRefresh";

const noFlags: RefreshBlockFlags = {
  loading: false,
  scanning: false,
  operationBusy: false,
  installingUpdate: false,
  updateDialogOpen: false,
  otherDialogOpen: false,
  usageDialogOpen: false,
  notesDraftOpen: false,
  tagInputDraft: false,
  notesSaving: false,
  tagSaving: false,
  bulkEditing: false,
  deleting: false,
  recoveryBusy: false,
  actionBusy: false,
  savingTheme: false,
  savingUsage: false,
  savingSearch: false,
  renamePreviewing: false,
  renameApplying: false,
  contextMenuOpen: false,
  tagMenuOpen: false,
  dragging: false,
};

function setup() {
  const start = vi.fn();
  const statuses: RefreshStatus[] = [];
  const held: boolean[] = [];
  const state = { blocked: false };
  const scheduler = createRefreshScheduler({
    now: () => Date.now(),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (handle) => clearTimeout(handle),
    start,
    isBlocked: () => state.blocked,
    onStatus: (status) => statuses.push(status),
    onHeld: (value) => held.push(value),
  });
  return { scheduler, start, statuses, state, held };
}

const changed = { kind: "changed" } as const;
const degraded = { kind: "degraded", reason: "watch-error" } as const;

describe("background refresh scheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts once for a single signal", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HEALTHY_MS - 1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("starts once for a burst inside the minimum gap", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(1_000);
    for (let i = 0; i < 5; i += 1) scheduler.signal(changed);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN_GAP_MS - 1_000);
    expect(start).toHaveBeenCalledTimes(2);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(100_000);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("delays the start while blocked", () => {
    const { scheduler, start, state } = setup();
    state.blocked = true;
    scheduler.signal(changed);
    vi.advanceTimersByTime(10_000);
    expect(start).not.toHaveBeenCalled();
    state.blocked = false;
    scheduler.unblocked();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("delays the start while hidden, then until the re-arm", () => {
    const { scheduler, start } = setup();
    scheduler.visible(false);
    scheduler.signal(changed);
    vi.advanceTimersByTime(10_000);
    expect(start).not.toHaveBeenCalled();
    scheduler.visible(true);
    expect(start).not.toHaveBeenCalled();
    scheduler.armed(true);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("leaves the refresh on becoming visible to the re-arm that follows, so a return starts once (C67)", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(MIN_GAP_MS + 1_000);
    scheduler.visible(false);
    scheduler.visible(true);
    expect(start).toHaveBeenCalledTimes(1);
    scheduler.armed(true);
    expect(start).toHaveBeenCalledTimes(2);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(MIN_GAP_MS * 2);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it.each([["before", true], ["after", false]])("waits for the re-arm when a window focus comes %s the return, so a return starts once (C67)", (_order, focusFirst) => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(FOCUS_THROTTLE_MS + 1_000);
    scheduler.visible(false);
    if (focusFirst) scheduler.focus();
    scheduler.visible(true);
    if (!focusFirst) scheduler.focus();
    vi.advanceTimersByTime(MIN_GAP_MS);
    expect(start).toHaveBeenCalledTimes(1);
    scheduler.armed(true);
    expect(start).toHaveBeenCalledTimes(2);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(MIN_GAP_MS * 2);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("starts a due refresh when the re-arm after a return never reports", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(FOCUS_THROTTLE_MS + 1_000);
    scheduler.visible(false);
    scheduler.visible(true);
    scheduler.focus();
    vi.advanceTimersByTime(ARM_GRACE_MS - 1);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("still starts at once on a window focus without a return", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(FOCUS_THROTTLE_MS + 1_000);
    scheduler.focus();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("ends the error backoff on a change signal", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("error");
    vi.advanceTimersByTime(10_000);
    scheduler.signal(changed);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("keeps the error backoff for focus and degraded signals", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("error");
    vi.advanceTimersByTime(FOCUS_THROTTLE_MS + 10_000);
    scheduler.focus();
    scheduler.signal(degraded);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(DEGRADED_MS - FOCUS_THROTTLE_MS - 10_000);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("dirties when the watch is armed", () => {
    const { scheduler, start } = setup();
    scheduler.armed(true);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("gives no starts while paused", () => {
    const { scheduler, start } = setup();
    scheduler.setPaused(true);
    expect(scheduler.paused).toBe(true);
    scheduler.signal(changed);
    scheduler.armed(true);
    scheduler.visible(false);
    scheduler.visible(true);
    scheduler.nudge();
    vi.advanceTimersByTime(HEALTHY_MS * 2);
    expect(start).not.toHaveBeenCalled();
    scheduler.setPaused(false);
    expect(scheduler.paused).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("refreshes on the healthy interval", () => {
    const { scheduler, start } = setup();
    vi.advanceTimersByTime(HEALTHY_MS - 1);
    expect(start).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(1);
    scheduler.finished("unchanged");
  });

  it("refreshes on the 60 s interval while degraded", () => {
    const { scheduler, start } = setup();
    scheduler.signal(degraded);
    expect(start).toHaveBeenCalledTimes(1);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(DEGRADED_MS - 1);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("backs off 60 s after an error", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("error");
    vi.advanceTimersByTime(DEGRADED_MS - 1);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("changes the mode once for repeated degraded signals", () => {
    const { scheduler, start, statuses } = setup();
    scheduler.signal(degraded);
    scheduler.finished("unchanged");
    scheduler.signal(degraded);
    scheduler.signal(degraded);
    vi.advanceTimersByTime(MIN_GAP_MS * 2);
    expect(start).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(["polling"]);
  });

  it("throttles focus while healthy", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(10_000);
    scheduler.focus();
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FOCUS_THROTTLE_MS - 10_000);
    scheduler.focus();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("throttles focus while degraded too", () => {
    const { scheduler, start } = setup();
    scheduler.armed(false);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(MIN_GAP_MS + 1_000);
    scheduler.focus();
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FOCUS_THROTTLE_MS - MIN_GAP_MS - 1_000);
    scheduler.focus();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("ignores interval ticks while a refresh is in flight and measures the next interval from its finish", () => {
    const { scheduler, start } = setup();
    scheduler.armed(false);
    expect(start).toHaveBeenCalledTimes(1);
    // Ticks at 60 s and 120 s land while the first refresh still runs.
    vi.advanceTimersByTime(DEGRADED_MS * 2);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(MIN_GAP_MS);
    expect(start).toHaveBeenCalledTimes(1);
    // A 120 s refresh sets a floor of five times its duration.
    vi.advanceTimersByTime(5 * DEGRADED_MS * 2 - MIN_GAP_MS - 1);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("starts the healthy interval again from a refresh's finish", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    vi.advanceTimersByTime(10_000);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(HEALTHY_MS - 1);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("keeps a signal that arrives during a manual scan", () => {
    const { scheduler, start, state } = setup();
    state.blocked = true;
    const seq = scheduler.manualScanStarted();
    scheduler.signal(changed);
    scheduler.manualScanSucceeded(seq);
    state.blocked = false;
    scheduler.unblocked();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("drops pending dirt that a successful manual scan covered", () => {
    const { scheduler, start, state } = setup();
    state.blocked = true;
    scheduler.signal(changed);
    const seq = scheduler.manualScanStarted();
    scheduler.manualScanSucceeded(seq);
    state.blocked = false;
    scheduler.unblocked();
    expect(start).not.toHaveBeenCalled();
  });

  it("starts a second refresh after the gap when a signal arrives in flight", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    vi.advanceTimersByTime(1_000);
    scheduler.signal(changed);
    vi.advanceTimersByTime(1_000);
    scheduler.finished("changed");
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN_GAP_MS - 2_000);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it.each(["stale", "cancelled"] as const)("starts again after the gap when a refresh finishes %s", (outcome) => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished(outcome);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN_GAP_MS);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it.each(["stale", "cancelled"] as const)("lets a manual scan cover a refresh that finished %s during it", (outcome) => {
    const { scheduler, start, state } = setup();
    scheduler.signal(changed);
    state.blocked = true;
    const seq = scheduler.manualScanStarted();
    scheduler.finished(outcome);
    scheduler.manualScanSucceeded(seq);
    state.blocked = false;
    scheduler.unblocked();
    vi.advanceTimersByTime(MIN_GAP_MS);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("reports held only while dirty work waits on a block", () => {
    const { scheduler, start, state, held } = setup();
    state.blocked = true;
    scheduler.unblocked();
    expect(held).toEqual([]);
    scheduler.signal(changed);
    scheduler.signal(changed);
    expect(held).toEqual([true]);
    state.blocked = false;
    scheduler.unblocked();
    expect(start).toHaveBeenCalledTimes(1);
    expect(held).toEqual([true, false]);
  });

  it("clears held when a manual scan covers the waiting refresh", () => {
    const { scheduler, start, state, held } = setup();
    state.blocked = true;
    scheduler.signal(changed);
    const seq = scheduler.manualScanStarted();
    scheduler.manualScanSucceeded(seq);
    expect(held).toEqual([true, false]);
    state.blocked = false;
    scheduler.unblocked();
    expect(start).not.toHaveBeenCalled();
  });

  it("does not report held while paused, hidden or in flight", () => {
    const { scheduler, state, held } = setup();
    scheduler.setPaused(true);
    state.blocked = true;
    scheduler.signal(changed);
    expect(held).toEqual([]);
    scheduler.setPaused(false);
    expect(held).toEqual([true]);
    scheduler.visible(false);
    expect(held).toEqual([true, false]);
    scheduler.visible(true);
    // Waiting for the re-arm too, so not held by the block alone.
    expect(held).toEqual([true, false]);
    scheduler.armed(true);
    expect(held).toEqual([true, false, true]);
    state.blocked = false;
    scheduler.unblocked();
    expect(held).toEqual([true, false, true, false]);
    state.blocked = true;
    scheduler.signal(changed);
    expect(held).toEqual([true, false, true, false]);
  });

  it("delivers the first status after resetStatus at once", () => {
    const { scheduler, statuses } = setup();
    scheduler.signal(degraded);
    vi.advanceTimersByTime(1_000);
    scheduler.armed(true);
    expect(statuses).toEqual(["polling"]);
    scheduler.resetStatus();
    scheduler.armed(true);
    expect(statuses).toEqual(["polling", "live"]);
    vi.advanceTimersByTime(DEGRADED_MS * 2);
    expect(statuses).toEqual(["polling", "live"]);
  });

  it("allows a re-arm for transient reasons at most once per 60 s", () => {
    const { scheduler } = setup();
    expect(scheduler.rearmDue("watch-error")).toBe(true);
    expect(scheduler.rearmDue("watch-error")).toBe(false);
    expect(scheduler.rearmDue("watch-unavailable")).toBe(false);
    vi.advanceTimersByTime(DEGRADED_MS - 1);
    expect(scheduler.rearmDue("watch-error")).toBe(false);
    vi.advanceTimersByTime(1);
    expect(scheduler.rearmDue("watch-error")).toBe(true);
  });

  it.each(["watcher-disabled", "volume-no-alerts", "volume-non-local"] as const)("never re-arms for the non-transient reason %s", (reason) => {
    const { scheduler } = setup();
    expect(scheduler.rearmDue(reason)).toBe(false);
    vi.advanceTimersByTime(DEGRADED_MS * 2);
    expect(scheduler.rearmDue(reason)).toBe(false);
    expect(scheduler.rearmDue("watch-unavailable")).toBe(true);
  });

  it("reports status at most once per 60 s under flapping", () => {
    const { scheduler, statuses } = setup();
    scheduler.signal(degraded);
    expect(statuses).toEqual(["polling"]);
    vi.advanceTimersByTime(1_000);
    scheduler.armed(true);
    vi.advanceTimersByTime(1_000);
    scheduler.armed(false);
    vi.advanceTimersByTime(1_000);
    scheduler.armed(true);
    expect(statuses).toEqual(["polling"]);
    vi.advanceTimersByTime(DEGRADED_MS - 3_001);
    expect(statuses).toEqual(["polling"]);
    vi.advanceTimersByTime(1);
    expect(statuses).toEqual(["polling", "live"]);
  });

  it("skips a status delivery when the mode flapped back to the delivered one", () => {
    const { scheduler, statuses } = setup();
    scheduler.signal(degraded);
    scheduler.armed(true);
    scheduler.armed(false);
    vi.advanceTimersByTime(DEGRADED_MS * 2);
    expect(statuses).toEqual(["polling"]);
  });

  it("starts once within the gap when unblocked after a signal that arrived while blocked", () => {
    const { scheduler, start, state } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(1_000);
    state.blocked = true;
    scheduler.signal(changed);
    expect(start).toHaveBeenCalledTimes(1);
    state.blocked = false;
    scheduler.unblocked();
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN_GAP_MS);
    expect(start).toHaveBeenCalledTimes(2);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(HEALTHY_MS - MIN_GAP_MS - 1_000 - 1);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("starts once after the gap on nudge", () => {
    const { scheduler, start } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    vi.advanceTimersByTime(1_000);
    scheduler.nudge();
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN_GAP_MS - 1_000);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("gives no further starts or status after dispose", () => {
    const { scheduler, start, statuses } = setup();
    scheduler.signal(changed);
    scheduler.finished("unchanged");
    scheduler.signal(changed);
    scheduler.dispose();
    vi.advanceTimersByTime(HEALTHY_MS * 2);
    scheduler.signal(degraded);
    scheduler.nudge();
    expect(start).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual([]);
  });

  describe("reconcile timer", () => {
    it("reconcileDue starts a refresh when it fires", () => {
      const { scheduler, start } = setup();
      scheduler.reconcileDue(1_000);
      vi.advanceTimersByTime(999);
      expect(start).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(start).toHaveBeenCalledTimes(1);
    });

    it("reconcileDue replaces the earlier timer", () => {
      const { scheduler, start } = setup();
      scheduler.reconcileDue(1_000);
      scheduler.reconcileDue(3_000);
      vi.advanceTimersByTime(2_999);
      expect(start).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(start).toHaveBeenCalledTimes(1);
    });

    it("reconcileDue(null) clears the timer", () => {
      const { scheduler, start } = setup();
      scheduler.reconcileDue(1_000);
      scheduler.reconcileDue(null);
      vi.advanceTimersByTime(10_000);
      expect(start).not.toHaveBeenCalled();
    });

    it("reconcileDue waits while blocked", () => {
      const { scheduler, start, state, held } = setup();
      state.blocked = true;
      scheduler.reconcileDue(0);
      vi.advanceTimersByTime(10_000);
      expect(start).not.toHaveBeenCalled();
      expect(held).toEqual([true]);
      state.blocked = false;
      scheduler.unblocked();
      expect(start).toHaveBeenCalledTimes(1);
    });

    it("reconcileDue waits while hidden or paused", () => {
      const { scheduler, start } = setup();
      scheduler.visible(false);
      scheduler.reconcileDue(0);
      vi.advanceTimersByTime(10_000);
      expect(start).not.toHaveBeenCalled();
      scheduler.setPaused(true);
      scheduler.visible(true);
      scheduler.armed(true);
      expect(start).not.toHaveBeenCalled();
      scheduler.setPaused(false);
      expect(start).toHaveBeenCalledTimes(1);
    });

    it("reconcileDue keeps the minimum gap between refreshes", () => {
      const { scheduler, start } = setup();
      scheduler.signal(changed);
      scheduler.finished("unchanged");
      scheduler.reconcileDue(0);
      vi.advanceTimersByTime(MIN_GAP_MS - 1);
      expect(start).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(start).toHaveBeenCalledTimes(2);
    });

    it("dispose clears the reconcile timer", () => {
      const { scheduler, start } = setup();
      scheduler.reconcileDue(1_000);
      scheduler.dispose();
      expect(vi.getTimerCount()).toBe(0);
      scheduler.reconcileDue(0);
      vi.advanceTimersByTime(10_000);
      expect(start).not.toHaveBeenCalled();
    });
  });

  describe("blocked predicate", () => {
    const names = Object.keys(noFlags) as (keyof RefreshBlockFlags)[];

    it("is not blocked when no flag is set", () => {
      expect(isRefreshBlocked(noFlags)).toBe(false);
    });

    it("covers the 23 required flags including notesDraftOpen", () => {
      expect(names).toHaveLength(23);
      expect(names).toContain("notesDraftOpen");
    });

    it.each(names)("blocks on %s alone", (name) => {
      expect(isRefreshBlocked({ ...noFlags, [name]: true })).toBe(true);
    });
  });
});

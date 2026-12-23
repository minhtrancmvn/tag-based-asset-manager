import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STALE_MESSAGES, STALE_REPAIR_ENDINGS, isStaleMessage, isStaleRepairMessage } from "./staleMessages";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/stale-messages.json", import.meta.url), "utf8")) as string[];

describe("stale messages", () => {
  it("match the pinned native fixture exactly", () => {
    expect([...STALE_MESSAGES].sort()).toEqual([...fixture].sort());
    expect(new Set(STALE_MESSAGES).size).toBe(STALE_MESSAGES.length);
  });
  it("recognize only exact native messages", () => {
    for (const message of fixture) expect(isStaleMessage(message)).toBe(true);
    expect(isStaleMessage("Duplicate metadata UUID; rescan before editing")).toBe(false);
    expect(isStaleMessage("1 of 2 items moved to Trash / Recycle Bin. Asset changed since scan; rescan before deleting")).toBe(false);
    expect(isStaleMessage(undefined)).toBe(false);
    expect(isStaleMessage(null)).toBe(false);
  });
});

const endings = JSON.parse(readFileSync(new URL("../fixtures/stale-repair-endings.json", import.meta.url), "utf8")) as string[];

describe("reconcile repair endings", () => {
  it("reconcile: match the pinned fixture exactly", () => {
    expect([...STALE_REPAIR_ENDINGS].sort()).toEqual([...endings].sort());
  });
  it("reconcile: recognize messages by their ending", () => {
    expect(isStaleRepairMessage("Source exists again; rescan before reconnecting")).toBe(true);
    expect(isStaleRepairMessage("Missing entry changed; rescan before removing it")).toBe(true);
    expect(isStaleRepairMessage("Metadata changed since scan; rescan before editing")).toBe(false);
    expect(isStaleRepairMessage("rescan before removing it, then retry")).toBe(false);
    expect(isStaleRepairMessage(null)).toBe(false);
  });
});

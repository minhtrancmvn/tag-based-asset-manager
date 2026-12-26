/**
 * Native errors meaning a row changed outside the app since the last scan ("rescan before…").
 * Pinned to fixtures/stale-messages.json by staleMessages.test.ts, and that fixture to the Rust sources by refresh_tests.rs.
 * "Duplicate metadata UUID…" is deliberately absent: a refresh can't fix it.
 */
export const STALE_MESSAGES: readonly string[] = [
  "Asset was absent during scan; rescan before deleting",
  "Asset changed since scan; rescan before deleting",
  "Asset was absent during scan; rescan before renaming or moving",
  "Asset changed since scan; rescan before renaming or moving",
  "Asset changed since scan; rescan before editing",
  "Metadata changed since scan; rescan before editing",
  "Manifest changed since scan; rescan before editing",
  "Manifest changed before replacement; rescan before editing",
  "Asset was blocked, missing or absent during scan; rescan before editing",
  "Manifest changed during bulk preflight; rescan before editing",
];

/**
 * How native errors end when Reconnect or Remove missing entry found the entry changed.
 * Pinned to fixtures/stale-repair-endings.json.
 */
export const STALE_REPAIR_ENDINGS: readonly string[] = ["rescan before reconnecting", "rescan before removing it"];

export function isStaleRepairMessage(message: string | null | undefined): boolean {
  return typeof message === "string" && STALE_REPAIR_ENDINGS.some((ending) => message.endsWith(ending));
}

export function isStaleMessage(message: string | null | undefined): boolean {
  return typeof message === "string" && STALE_MESSAGES.includes(message);
}

/** Shown when notes the user is typing were also changed elsewhere. */
export const NOTES_ALSO_CHANGED = "Notes for this item also changed outside the app. Your text is kept; Save will replace them.";

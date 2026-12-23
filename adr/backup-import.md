# ADR: Metadata backup import

**Date:** 2026-12-23
**Status:** Accepted by the owner. Implemented on `feature/backup-import`, not merged.
**Complexity:** Medium. One new native module, two new commands, one new dialog. No new dependency (one more `serde_json` feature), no frontend permission, CSP or sidecar format change.

Design: `docs/design/backup-import.md`. Plan: `docs/design/backup-import-plan.md`.

## Context

The app exports a library's metadata to a JSON file but could not read that file back. After lost sidecars or a bad bulk edit, the owner had to restore them by hand.

## Decisions

1. **Merge entry by entry through a native preview and apply**, like the whole-library rename. The preview writes nothing. Apply takes only the library ID and an opaque preview ID.
2. **Two modes for the whole import.** Keep and add never removes anything. Replace is needed to undo a bad bulk edit. The preview returns one ID per mode, so switching needs no second scan and the ID decides the mode.
3. **Match by UUID first, then by exact path.** Items that don't exist are skipped and listed.
4. **An item's current UUID stays**, because the cleanup records refer to it.
5. **Every sidecar is checked again before the first write**, by SHA-256, together with the library's change counter. If anything differs, nothing is written.
6. **Writes stop at the first failure, without rollback.** Importing the same file again finishes the job.
7. **The waiting preview lives in its own `ImportState`**, not in the backend's `Inner`. Its lock is never held together with the backend lock.
8. **`rawBytes` in the backup is skipped while reading.** The limit is 1 GiB, about 320,000 tagged items at the measured 3.3 KB per item.

## Alternatives rejected

- Copying the sidecars back byte for byte: overwrites every later change and ignores moved files.
- A choice per item: not usable for hundreds of items.
- An undo command: exporting first and importing with Replace covers changed items. Entries that the import added stay, and the dialog says so.

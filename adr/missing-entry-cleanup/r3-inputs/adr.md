# ADR: Automatic missing-entry cleanup

**Date:** 2026-12-23
**Status:** Accepted by the owner. Revised the same day after consultation rounds 1 and 2 (`adr/missing-entry-cleanup/concerns.md`). Not implemented.
**Complexity:** Medium. Three new native modules, one new command, one new lock shared by every sidecar writer, and private file IDs collected during scans. No new dependency, frontend permission, CSP change or sidecar format change.

Design: `docs/design/missing-entry-cleanup.md`. Plan: `docs/design/missing-entry-cleanup-plan.md`.

## Context

Sidecar entries are keyed by file name. A deleted file leaves a Missing entry, and a file renamed outside the app loses sight of its tags. The scanner knows only paths, so it can't tell the two apart, and `docs/metadata-format.md` forbids automatic removal and matching.

## Decisions

1. **Recognize files by system file ID, stored per library in app data.** IDs are trusted on APFS and NTFS only, are bound to the volume, and count only for the same extension. Lookalike matching (one new untagged file with the same size, extension and modified time to the second) covers sync clients that turn a rename into a delete plus a new file.
2. **An entry is acted on only where its record says it is.** If the sidecar changed before the files arrived, nothing happens until the file has been seen at the new place. This keeps two computers from undoing each other.
3. **Anything ambiguous stays Missing**, and so does an entry whose file was never seen on this computer. Every automatic action needs a complete scan, except restoring a removed entry at its old path.
4. **Swapped and renumbered names in one folder are corrected as a group**, in one write, or not at all (owner's choice).
5. **Waiting time before removal:** two complete scans at least 60 s apart, or 7 days apart without a lasting ID (owner's choice). A move waits 5 s, or 60 s when it must create a sidecar. Folder entries held by the parent are never removed automatically.
6. **Records hold the full entry, and removed entries are kept for 30 days in app data.** They are restored by ID, lookalike or the same path. Entries whose folder disappeared, or whose sidecar disappeared after their files, are kept the same way. If the copy is not on disk, nothing is removed.
7. **Scans stay read-only.** A separate, cancellable `reconcile_missing` command applies a plan one sidecar at a time and reads every fact again from disk before each write. That replaces a generation check.
8. **A sidecar write lock is taken before the backend lock by every sidecar writer.** `reconcile_missing` holds it for one unit at a time. The rule against library-volume calls under the backend lock on background paths stays.
9. **No journal for moves between folders.** The destination is written first. The source is removed only after the destination is found on disk with equal content.
10. **Automatic writes leave `updatedAt` unchanged**, so two computers that apply the same change to the same bytes write identical bytes.
11. **Delete in the app drops the entry in the same operation.** This replaces the earlier rule that Delete never writes remaining sidecars.

## Alternatives rejected

- Rename events from the watcher: miss every change made while the app is closed or hidden.
- Content hashes: download every tagged cloud file.
- File IDs in the sidecar: they differ per computer, so the file would change constantly.

## Consequences

- Three rules in `docs/metadata-format.md` change, and the privacy policy names the new local file.
- Missing rows that exist before this version stay manual.
- A lookalike match can be wrong. Recovery copies exist only on the computer that removed the entry.
- Lock order is fixed: sidecar write lock, then backend lock. The sightings lock is never held together with the backend lock.
- **Changed invariant:** library removal used to wait for a sidecar write in progress, because both used the backend lock. Now one unit already under way may finish after the removal. No further unit starts.
- One unreadable folder pauses automatic cleanup for that library.

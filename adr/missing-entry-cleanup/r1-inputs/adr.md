# ADR: Automatic missing-entry cleanup

**Date:** 2026-12-23
**Status:** Accepted by the owner. Not implemented.
**Complexity:** Medium. Two new native modules, one new command, one new lock shared by every sidecar writer, and private file IDs collected during scans. No new dependency, frontend permission, CSP change or sidecar format change.

Design: `docs/design/missing-entry-cleanup.md`. Plan: `docs/design/missing-entry-cleanup-plan.md`.

## Context

Sidecar entries are keyed by file name. A deleted file leaves a Missing entry, and a file renamed outside the app loses sight of its tags. The scanner knows only paths, so it can't tell the two apart, and `docs/metadata-format.md` forbids automatic removal and matching.

## Decisions

1. **Recognize files by system file ID, stored per library in app data.** IDs are trusted on APFS and NTFS only and are bound to the volume. Lookalike matching (one new untagged file with the same size, extension and modified time to the second) covers sync clients that turn a rename into a delete plus a new file.
2. **Anything ambiguous stays Missing**, and so does an entry whose file was never seen on this computer.
3. **Waiting time before removal:** two complete scans at least 60 s apart, or 7 days apart on drives without lasting IDs (owner's choice over leaving those as Missing).
4. **Removed entries are kept for 30 days in app data** and restored when the file returns by ID or at the same path. If the copy can't be saved, nothing is removed.
5. **Scans stay read-only.** A separate `reconcile_missing` command applies a plan computed from a scan, after checking the disk again.
6. **A sidecar write lock is taken before the backend lock by every sidecar writer.** The rule against library-volume calls under the backend lock on background paths stays.
7. **Automatic writes leave `updatedAt` unchanged**, so two computers that apply the same change to the same bytes write identical bytes.
8. **Delete in the app drops the entry in the same operation.** This replaces the earlier rule that Delete never writes remaining sidecars.

## Alternatives rejected

- Rename events from the watcher: miss every change made while the app is closed or hidden.
- Content hashes: download every tagged cloud file.
- File IDs in the sidecar: they differ per computer, so the file would change constantly.

## Consequences

- Three rules in `docs/metadata-format.md` change, and the privacy policy names the new local file.
- Missing rows that exist before this version stay manual.
- A lookalike match can be wrong. Recovery copies exist only on the computer that removed the entry.
- Lock order is fixed: sidecar write lock, then backend lock. The sightings lock is never held together with the backend lock.

# Design: Automatic missing-entry cleanup

Status: approved by the owner on 2026-12-23. Not implemented yet.

## Problem Statement

Tags live in `.asset-tags.json` under the file's name. When a file is deleted, its entry stays behind as a Missing row that must be removed by hand, one at a time. When a file is renamed or moved outside the app, its tags stay under the old name: the old row shows as Missing and the new file is untagged.

The scanner knows only paths, so it can't tell those two cases apart. Removing every missing entry would lose the tags of every renamed file.

## Decisions by the owner

| Date | Decision |
|---|---|
| 2026-11-18 | Delete in the app also removes the entry. Files deleted outside the app lose their entries automatically. Renames and moves keep tags where possible. "Hide missing rows" and "bulk remove all missing" were declined. |
| 2026-12-23 | Recognize files by system file ID, remembered on this computer. |
| 2026-12-23 | Keep removed entries for 30 days and restore them if the file comes back. |
| 2026-12-23 | If the ID doesn't match but exactly one new untagged file has the same size, modified time and extension, move the tags to it. |
| 2026-12-23 | On drives without lasting file IDs, remove the entry after 7 days. |

## Requirements

- [ ] **R1: Delete in the app removes the entry.** After an item reaches the Trash, its entry is dropped in the same confirmed operation, on every kind of drive. If the entry can't be written, the delete still counts as done, the message says the tags entry is left, and R3 cleans it up later.
- [ ] **R2: Renames and moves inside the library keep tags.** UUID, tags, notes and unknown fields move to the new name or folder. This includes changes made while the app was closed and renames that change only letter case.
- [ ] **R3: Outside deletions remove the entry**, only when every condition under "When an entry may be removed" holds.
- [ ] **R4: Unsure means Missing.** Anything ambiguous stays in Needs attention, with today's Reconnect metadata and Remove missing entry actions.
- [ ] **R5: Removed entries can come back.** An entry removed under R1 or R3 is kept on this computer for 30 days and restored when its file returns.
- [ ] **R6: Two computers don't fight.** When both apply the same change to the same sidecar bytes, they write identical bytes.
- [ ] **R7: No downloads and no content reads.** File IDs come from folder listings and file attributes. Online-only files stay online-only.
- [ ] **R8: Never in the user's way.** Automatic writes start only when background refresh may run: window visible, no dialog, menu, draft or operation open.
- [ ] **R9: Visible.** The status area beside Last scan says what happened, for example "Kept tags for 2 renamed items. Removed 1 entry for a deleted file."
- [ ] **R10: Existing safety rules stay.** Asset files are never touched. Malformed, blocked or unreadable sidecars are never written. Every write is atomic and checks the exact earlier bytes.

## Selected Approach

The app keeps a small "sightings" file per library in its own data folder. For each tagged item it records what the item looked like when it was last present. After a complete scan, a missing entry is compared with that record.

```
scan or background refresh (still read-only)
   │  rows, plus a private file ID for each item
   ▼
sightings updated in app data
   ▼
for each entry whose name is gone from its folder:
   never seen on this computer ................ stay Missing
   its ID is at exactly one other path ........ move the entry
   one new untagged lookalike ................. move the entry
   several matches, or target has metadata .... stay Missing
   nothing matches, and the wait is over ...... save a copy, remove the entry
   ▼
reconcile_missing: check again on disk, then write the sidecar
   ▼
one background refresh shows the new rows
```

### Approaches considered

| | File IDs in app data (selected) | Rename events from the watcher | File contents (hash) | File IDs in the sidecar |
|---|---|---|---|---|
| App closed during the change | Works | Misses it | Works | Works |
| Cloud files | No download | No download | Downloads every tagged file | No download |
| Two computers | Each keeps its own IDs | Each sees its own events | Works | IDs differ per computer, so the sidecar would change constantly |
| Decision | Chosen | Rejected | Rejected | Rejected; it also changes the file format |

## Rules

### What is remembered

For each sidecar entry whose item is present: UUID, relative path, kind, size, modified time, file ID and last-seen time. For entries now missing: when they were first found missing. Entries never seen present on this computer have no record, so they are never moved or removed automatically.

A present tagged file also remembers its lookalikes: untagged files with the same size, modified time and extension, and when each was first seen. This separates an old copy from a file that has just arrived.

### File IDs

- **Trusted on APFS and NTFS only.** Every other file system counts as a drive without lasting IDs. That includes exFAT, network shares and CloudMounter, and it applies until spike S1 proves otherwise.
- **macOS:** the inode number, already part of the attributes the scan reads.
- **Windows:** one folder listing with `GetFileInformationByHandleEx` (`FileIdBothDirectoryInfo`), so files are not opened one by one.
- **Bound to the volume.** If the volume's identity changes, stored IDs are discarded and relearned on the next scan.
- Local check on APFS, 2026-12-23: a rename and a move between folders kept the ID, a copy got a new one, and the ID of a removed file was not reused by the next new file.

### When an entry is moved

All of these must hold:

1. The old name is absent from its folder's listing, and that folder was listed without errors.
2. Either the same ID and kind is found at exactly one path, or there is no ID match and exactly one new lookalike exists. A lookalike must be a nonempty untagged file with the same size, extension and modified time to the second. It counts as new if it was first seen no more than 10 minutes before the old name disappeared, because sync often creates the new file before it deletes the old one.
3. If two missing entries claim the same file, neither moves.
4. The target has no metadata of its own, not even an entry without tags.
5. At least 5 s after the first sighting, a fresh check still finds the old name gone and the target unchanged. This avoids moving tags to a backup file while another program is in the middle of saving.

### When an entry may be removed

All of these must hold:

1. The item was seen present on this computer earlier.
2. The whole library was listed without read errors, because the file could be in the folder that failed.
3. The path is really absent: the system answers "not found", not "access denied" or a timeout, and no `.<name>.icloud` stand-in exists (macOS 13 and older).
4. No ID match and no new lookalike exists, not even an ambiguous one.
5. The wait is over: found missing by two complete scans at least 60 s apart, or at least 7 days apart on drives without lasting IDs.
6. The copy for recovery is already saved. If it can't be saved, nothing is removed.

### When an entry comes back

Within 30 days, an entry is restored with its original UUID when its item has no metadata and either has the same ID, anywhere in the library, or appears again at the same path. The same-path rule keeps today's behavior: a new export with the old name gets its tags back. If the UUID is already in use elsewhere in the library, nothing is restored.

Entries removed by hand with Remove missing entry are not kept, because that action is an explicit choice about the tags.

### Writing

- **Moves between folders need two sidecars.** The planned move is recorded in the sightings file first, then the destination is written, then the source. If the app stops in between, the UUID exists twice. The next pass recognizes the recorded move and removes the missing source entry.
- **Identical bytes on every computer.** Automatic writes leave `updatedAt` as it was. A destination sidecar that has to be created copies the source's value.
- **An emptied sidecar stays**, as with manual removal today.
- **Folders** normally carry their own tags in their own sidecar and need nothing. Older folder entries held by the parent follow the same rules as files.

## Components

### Native (Rust)

- **`sightings.rs` (new).** The per-library file `sightings/<sha256 of library id>.json` in app data, with its own lock. It holds the records, planned moves and removed entries. It is written like the saved catalog, deleted with the library, and drops removed entries after 30 days. If it is damaged or unreadable it counts as empty, so nothing is removed until items have been seen again.
- **`reconcile.rs` (new).** A pure planner: sidecar entries, current items and sightings in; moves, removals, restores and the next due time out. A separate apply step repeats the disk checks before each write.
- **`backend.rs` scan.** `list_directory` also collects file IDs and whether each folder was listed completely. These stay native: they are not in `Asset`, so the catalog token and the frontend are unaffected. Scans still never write to the library.
- **`reconcile_missing(library_id)` command (new).** It takes no paths or targets from the frontend and returns counts only. It calls `note_mutation` after any write.
- **Sidecar write lock (new).** Background work must not touch the library volume while holding the main backend lock, so that lock can't protect these writes. Every sidecar writer takes the new lock first, then the backend lock: tags, notes, bulk edit, reconnect, manual removal, rename apply, Delete and `reconcile_missing`. The update-install guard takes it too, so an update can't start in the middle of a write.
- **`asset_operations.rs` Delete.** After the Trash step, it saves the copies and drops the entries of completed items, once per sidecar, also when a later item failed.
- **Volume check.** `watch.rs` already reads the file system name; add the volume's identity.

### Frontend (TypeScript)

- `ScanResult` and `RefreshOutcome` carry `reconcileInMs` (a number, or null when nothing is waiting).
- `backgroundRefresh.ts` schedules that moment under the existing blocked, hidden and paused rules. `useLibrary` then calls `reconcile_missing` and, if anything changed, starts one refresh.
- The Delete dialog says that tags are removed too and come back if the file is restored within 30 days.
- The status area shows the R9 message. No new usage events.

### Docs

`metadata-format.md` (three rules change: "Do not delete entry automatically", "No automatic matching" and "Scans still never remove entries"), `privacy-policy.md` (the new local file, including the 30-day copies), `CLAUDE.md`, `AGENTS.md`, `README.md`, `product-backlog.md` and `manual-test-plan.md`.

## Checks before building

| ID | Question | If the answer is no |
|---|---|---|
| S1 | On OneDrive, Dropbox, iCloud Drive and CloudMounter, on macOS and Windows: does a file keep its ID after a local rename, after a rename on another computer, and after its download is removed? | That service relies on lookalike matching. If IDs change without a rename, it is treated as a drive without lasting IDs. |
| S2 | On Windows, does the folder listing return IDs for online-only files without downloading them? | Windows cloud folders are treated as drives without lasting IDs. |
| S3 | Does a scan of about 50,000 items stay within 10% of today's time? | Stop and reconsider before building. |

S1 creates test files in a disposable folder in each cloud account and needs the owner's OK first.

## Testing

- **Planner:** a table of cases for every rule above, including swapped names, case-only renames, hard links, a failed folder listing, a clock set backwards and damaged sightings.
- **Apply:** a failure or stop at each write step, a file that reappears between plan and write, and two simulated computers producing the same bytes.
- **Locks:** an edit, a rename and Delete each racing `reconcile_missing`.
- **Native:** each service on macOS and Windows, with the app open and closed, plus restore from Trash.

## Domain Agents

- **Rust:** main session (no Rust agent exists).
- **Frontend:** `typescript-frontend-engineer`.
- **Reviews:** `reviewer-concurrency`, `reviewer-silent-failures` and `reviewer-skeptical-senior`.
- **Docs:** `technical-documentation-engineer`.

## Open Questions

None block the plan. S1 to S3 decide which drives count as having lasting IDs.

## Trade-offs Accepted

- **Missing rows from before this version stay manual.** The app never saw those files present, so it can't know what happened to them.
- **Rows show as Missing for a short time:** roughly 15 s for a rename. A deletion usually takes 1 to 5 minutes on drives with lasting IDs, and 7 days on others.
- **Moving a file out of the library counts as deleting it.** Moving it back within 30 days restores its tags.
- **A lookalike match can be wrong** if an unrelated new file has the same size, modified time and extension.
- **Recovery copies are local.** Only the computer that removed an entry can restore it.
- **A renamed file can still lose its tags** if its ID changed, its size or time changed too, and it doesn't come back at the old path within 30 days.
- **Different sidecar versions can still conflict.** If two computers start from different bytes, sync may create a conflict copy. It is reported as today and never merged.
- **No on/off setting and no list of removed entries.** Neither was requested.

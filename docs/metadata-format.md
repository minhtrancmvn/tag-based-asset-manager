# Directory metadata format

Milestone 3 uses this version-1 sidecar format as canonical tag metadata. Scans read manifests without creating, repairing or changing them; explicit single-item tag edits write only owning sidecar, a confirmed tag rename rewrites matching tags only in the sidecars that own them, a confirmed Delete removes the entries of the items it trashed, a confirmed Rename or Move takes the entry along with the item, undoing a Delete puts the removed entries back, and automatic cleanup (below) moves, removes and restores entries after a scan. Original asset contents always remain unchanged; only Rename, Move and Delete change where an asset is. See progress log for implementation verification and platform limits.

## Location and scope

Canonical metadata lives in `.asset-tags.json` next to assets. Each manifest describes only its containing directory via `.` and direct children by basename; never descendants or absolute paths. Create manifests only when metadata must be stored. Ignore manifests and app-private temporary files in asset browsing.

```text
library-root/
  .asset-tags.json
  Figures/
    .asset-tags.json
    Flexi Dragon.3mf
    Robot.stl
  Animals/
    .asset-tags.json
    Articulated Octopus.3mf
```

Directory tags are not inherited. New directory metadata belongs to `.` in its own manifest, so whole-folder moves carry self-tags. Legacy parent manifest entries for direct child folders are honored when child self-entry is absent; edits preserve that existing owner and UUID. If both exist, report ownership conflict and block editing rather than merge, discard or duplicate identities. A malformed child manifest also blocks folder editing because self-ownership cannot be established safely. Manual reconciliation remains later work.

## Schema version 1

UTF-8 JSON object:

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-10-05T00:00:00.000Z",
  "items": {
    ".": {
      "id": "bb4e208d-7415-4ba7-9d7d-92192611f6f8",
      "tags": ["collection:3d-models"],
      "notes": ""
    },
    "Flexi Dragon.3mf": {
      "id": "76bfd01c-2055-43b1-996a-c3f9f4ab8f7e",
      "tags": ["category:animal", "status:printed", "style:flexi", "theme:fantasy"],
      "notes": "Works well in PLA."
    }
  }
}
```

| Field | Meaning |
|---|---|
| `schemaVersion` | Integer `1`; unsupported versions must be reported, not rewritten |
| `updatedAt` | UTC timestamp of the last edit the user made through the app. Automatic cleanup leaves it unchanged; see "Automatic cleanup" |
| `items` | Map from `.` or direct-child basename to metadata |
| `id` | App-generated UUID, never reassigned or reused for another asset |
| `tags` | Array of strings; trim whitespace, lowercase, deduplicate, sort deterministically on app writes |
| `notes` | Optional string; omission means no notes |

Preserve separator conventions and tag prefixes, including `category:`, `style:`, `theme:`, `status:`, and arbitrary user-defined strings. Prefixes are not a rigid taxonomy. Reject invalid tag value types rather than coercing them. Duplicate JSON object keys, invalid UUID/time fields and explicit null/non-string notes are blocked, not silently collapsed or rewritten. Keys must be `.` or direct basenames, never exact `..`, traversal or absolute paths. Nested path separators are rejected. Basenames containing repeated dots (for example `model..v2.stl`) are ordinary names, not traversal. Unicode basenames are supported; do not rename assets to normalize them. Cross-platform safety rejects metadata keys containing backslash/colon and reserved manifest/private-temp names. Such names can still appear as ordinary filesystem assets on systems that permit them, but metadata editing rejects unsafe keys rather than inventing aliases.

## Safe edits and recovery

1. Authorize selected library root in Rust and validate requested directory against it. Reject traversal and symlink escapes; do not follow symlinked directories recursively by default.
2. Read and validate existing manifest before mutation. If malformed or unsupported, show visible error with path and optional technical details. Preserve original bytes unchanged; never silently replace malformed JSON.
3. Change only requested metadata, or, for automatic cleanup, only the entries its rules below cover. Keep every other entry, including stale references. Check for external manifest changes before replacement; concurrency/conflict handling needs explicit tests during implementation.
4. Write complete new JSON to uniquely named app-private temporary file in the same directory. Flush and atomically replace destination using platform-correct semantics. Failure must preserve existing manifest and surface error. Rust write abstraction and Windows replacement behavior require tests before enabling edits.
5. Never modify asset contents, embed tags in files, use filesystem metadata as canonical storage, or upload or duplicate assets. An asset is renamed, moved or deleted only when the user asks for exactly that; a metadata write never does it.

Manifest symlinks/reparse points are blocked before reads/writes; Unix hardlinks also blocked. Windows hardlink-specific validation is not implemented. Path-based validation is not race-free sandboxing: hostile process can replace components between OS calls, and cloud/external writer can change metadata after final byte check. No distributed lock or automatic conflict merge is claimed. Untouched entries keep original tag spelling in JSON; display is normalized and targeted tag edits serialize normalized/sorted values. A semantic no-op writes nothing.

Entry names are compared exactly, in the Unicode form the drive stores. macOS lists names on exFAT and FAT drives decomposed whatever is stored, so a scan takes the stored form for them.

Tags, notes and UUIDs persist in manifests; approved roots, UI preferences and saved searches belong in local app-data. No global path-only catalog or authoritative database.

## Missing references and reconciliation

Scan marks a child entry `missing` when child no longer exists. `missing` is derived scan state, not an extra stored flag. A scan writes nothing in the library. Show stale entries in Needs attention. Such an entry can later be moved or removed by automatic cleanup (below); whenever that cleanup is unsure, the entry stays `missing`. Malformed manifests, unreadable directories, duplicate UUIDs and invalid tag types are validation issues. Detect likely OneDrive conflict copies when practical and report them; never merge or delete them automatically. A duplicate UUID is changed automatically only in the one case under "Finishing an interrupted move".

Initial reconciliation: user selects existing regular file in same directory, reviews confirmation, then app transfers missing entry's UUID, tags, notes and unknown fields to chosen basename. Preserve asset bytes/paths. Reject targets already owning metadata—even zero-tag identity—rather than replacing it. Fresh validation checks missing source, revision, duplicate UUIDs, malformed/unreadable manifests and path safety before single atomic sidecar edit. Reconnect removes the source entry only as part of the explicitly confirmed transfer and preserves all unrelated stale entries. Reconnect itself does no matching or hashing; automatic cleanup is a separate step with its own rules.

Explicit removal: when the file was deleted on purpose, the user can remove one missing file entry after a confirmation that names its tags and notes. Fresh validation checks the row is still missing with the same revision, the file has not reappeared, and the owning manifest is valid and inside the root. Then a single atomic sidecar edit drops only that key; other entries, unknown fields, the sidecar file itself and all asset bytes are preserved. Entries removed this way are not kept for restoring. A refresh failure after the write returns committed rows with a visible "Missing entry removed; library refresh failed" issue.

After durable reconnect, fresh scan refreshes rows. If refresh fails, report committed transfer plus visible refresh issue rather than pretending nothing was saved. App-local settings persistence is not required after commit. Later Rescan rebuilds snapshot from filesystem/manifests.

## Automatic cleanup of moved and deleted items

The app remembers tagged items in its own app-data folder (`sightings/<sha256 of library id>.json`, never inside a library). This is a local memory, not a second source of tags: sidecars stay canonical, and losing the file only means nothing happens until items have been seen again. Scans write nothing in the library and file contents are never read or hashed (only relative paths are hashed, inside that local file). Writes happen in a separate step, `reconcile_missing`, which the app starts after a background refresh while the window is visible and nothing blocks it.

### Terms

- **Complete scan:** every folder was listed and every sidecar was read or found absent, and every name was valid Unicode. A sidecar that macOS 13 or older shows as `..asset-tags.json.icloud` is online only, not absent, so it makes the scan incomplete. The system folders `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `.DocumentRevisions-V100`, `.TemporaryItems`, `System Volume Information` and `$RECYCLE.BIN` directly under the root don't count. All automatic actions need a complete scan, except a restore at the same path.
- **Lasting file ID:** the macOS inode or Windows file ID, trusted only on a local `apfs` or `NTFS` volume with a volume identity, on the same volume as the library root, and outside untested sync folders. Untested means a Dropbox folder, a folder named `My Drive` or `Google Drive`, any `~/Library/CloudStorage` folder other than OneDrive, and on Windows the OneDrive, iCloud Drive, Dropbox and CloudMounter folders. Sync folders are recognized by folder name or location (and, on Windows, the OneDrive environment variables), so another sync client's folder on a local APFS or NTFS disk, such as a Syncthing folder or a renamed Google Drive folder, is treated like any local folder although it was not tested. Only OneDrive and iCloud Drive on macOS were tested for keeping IDs, and only for changes made on the same Mac. Stored IDs are dropped when the volume identity changes. An entry whose file is missing at that moment then stays `missing` until the file is seen at that place again, because its ID can't be learned again.
- **Record:** what was last seen of one entry. An entry that was never seen together with its item on this computer gets no automatic action.
- **New file:** an untagged file first seen after the app's first complete scan of that library.

An entry whose UUID is in more than one place gets no automatic action, except "Finishing an interrupted move". Entries inside a path with a part that starts with a dot get no automatic action except a restore at the same path, and such a path is never a target. The same holds for paths with a part named `#recycle` or `@Recycle`, where network drives keep deleted files. A target never has metadata of its own, not even an entry without tags. If two actions want the same target, neither runs. All waits are counted on this computer's clock; a stored time later than the clock is set back to the clock.

### Finding a target

1. **Same ID:** exactly one path has the recorded ID. It must be the same kind, and a file must keep its extension (ignoring case). If the ID is found but the target does not qualify, the entry stays Missing.
2. **Lookalike:** only if the ID is found nowhere. Exactly one new untagged file, first seen no earlier than 10 minutes before the entry was found missing, has the same non-zero size, the same extension and the same modification time to the second. Folders never match this way.

### Moves

An entry moves when it was seen at its place, its exact name is gone from its folder's listing (a change of letter case counts), and one target is found. Both the loss and the target must have been known for 5 seconds, or 60 seconds if the target folder has no sidecar yet. A folder's own `.` entry goes back into the target folder's sidecar.

**Swapped and renumbered names.** When files in one folder took each other's names, the whole group moves in one write, after 5 seconds, only if every entry's ID is found at exactly one path in that folder, every file keeps its extension, and the last target is another member's name or has no metadata. Otherwise nothing in the group changes. An item is treated as displaced only when its name now holds an ID recorded for another entry; an unknown ID at a known name is an ordinary save by replacing, and the tags stay with the name.

### Removals

All of these must hold:

1. The entry was seen with its file at its current place on this computer.
2. It is a file. Folder entries are never removed by this rule.
3. The path is really absent (another file under the same name is not a loss, and the wait starts when the name goes away): not listed, the system answers "not found" just before writing, and there is no `.<name>.icloud` stand-in.
4. The ID is nowhere in the library and no lookalike exists, not even several. If Windows could not list the file IDs of a folder on the root's volume, an ID that was not found counts as unknown and nothing is moved or removed for it.
5. No new untagged file with the same extension was first seen in that folder within 10 minutes of the loss.
6. Two complete scans found it missing at least 60 seconds apart if its record has a file ID, otherwise at least 7 days apart.
7. A copy of the entry was saved on this computer first. If it can't be saved, nothing is removed.

If a tagged item's folder or sidecar disappears, the entry is not removed by these rules, because it is in no sidecar. If the folder is gone, or the sidecar is gone and the file is gone too, the app keeps a copy (it can be restored as below). If only the sidecar is gone and the file is still there, the app keeps the record for 30 days and never writes it back, unless the entry turns up in a sidecar again. In both cases another sidecar holding the UUID means the entry simply moved.

### Restores

Removed entries (by cleanup, by Delete, or because their folder or sidecar disappeared as above) are kept as copies for 30 days and come back with the same UUID, tags, notes and unknown fields, either to a target found by ID or lookalike, or to an item that appears again at the old path. The waits are the same as for a move, counted from both the removal and the first sighting of the target. No copy is restored while any sidecar that was read holds its UUID.

A restore at the old path also works after an incomplete scan: the item's folder must have been listed, its sidecar read or absent, and the item must have no metadata and be of the same kind. A copy older than 30 days is deleted by the next scan of that library, complete or not, except while an item at its old path can take it (it is then restored) or while that folder or sidecar can't be read.

### Finishing an interrupted move

A move between folders writes the destination first. If the app stopped before writing the source, the source entry is removed only if the record points to the source and was seen there, both entries are equal, the source name is absent, neither path is inside a dot path, and the destination item matches the record by ID, or it is a lookalike and this app had noted that very move before writing the destination. For a noted move, a folder or an empty file, which can't be a lookalike, only needs to be of the same kind. A folder copied together with its sidecar looks like a stopped move, so a lookalike alone is not enough. A copy is saved first. Otherwise both stay and are reported as duplicates.

### What an automatic write changes

- `updatedAt` of an existing sidecar stays as it was, so two computers that apply the same change to the same bytes write the same bytes. A sidecar that has to be created takes the latest `updatedAt` among the entries written into it (the remembered `updatedAt` of the sidecar each entry came from).
- All changes to one sidecar go into one atomic replacement, and all moves from one folder to another write each of the two sidecars once, under the same rules as other writes. An emptied sidecar is not deleted.
- Every fact is read from disk again right before writing. An action that no longer agrees is skipped. A plan is used once, only from the newest scan and for less than 60 seconds.
- A failed sidecar or copy write is reported and tried again after 5 minutes or when the sidecar's content changes.

A confirmed **Delete** is not an automatic write. After an item reaches Trash, its entry in the parent folder's sidecar is removed, one write per sidecar, after a copy was saved, and `updatedAt` is set to the time of the Delete. A folder's own sidecar goes to Trash with the folder. If an entry can't be removed, the item stays trashed and the app says which entry is left.

**Undoing a Delete** (`undo_delete`) is not an automatic write either. First every item is checked: it is still at the place in the Trash that the system reported and is the same one (kind, for files also size and time, and the file ID where IDs last), its old folder is there and not a link, its old name is free without regard to case and Unicode form, that folder's sidecar can be read, and no other entry has the name. If one check fails, nothing changes. Then the items go back one by one with the rename that never replaces, and after them each sidecar is written once: the removed entries return as they were, with UUID, notes and unknown fields, and `updatedAt` is set to the time of the undo. An entry that is there already is kept if it has the same UUID. If the UUID is in use at another path of the last scan by then, the item returns without its entry, and the app says so. Afterwards the saved copy is dropped. If the sidecar can't be written, or the app stops in between, the copy is still there and a later scan restores the entry by the rules above. The places in the Trash and the entries are only in memory, for the latest Delete.

This cleanup was tested in the app on one Mac (local APFS, exFAT, OneDrive and iCloud Drive). The app on Windows, changes made on another computer, Dropbox and CloudMounter are untested.

## Adding files from outside

Files and folders dropped on the app (`add_dropped`) are copied, and no sidecar is written: a new item has no entry until its first tag or note. Sidecars inside a dropped folder are copied unchanged, so its tags come along. A folder is refused when a UUID in one of its sidecars is already in use in the library, or in another folder of the same drop. A sidecar in it that can't be read is copied as it is and reported by the next scan. A name that a Missing entry still holds counts as taken, so a new file never gets the tags of another one by its name. Copies are made in the same hidden folder as for a move to another drive, `.asset-tags.tmp-move-<uuid>`.

## Moving to another library

A confirmed move to another library (`move_to_library`) carries the entry with its UUID, tags, notes and unknown fields from the sidecar of the old folder to that of the new one. Sidecars inside a moved folder travel in it unchanged, and a folder's entry in its parent goes to the new parent.

1. Before anything changes, every item is checked as for any other move. In addition, the two libraries must not be inside one another, and no UUID that goes along may be in use in the other library.
2. If the other library is on another drive, the items are first copied into a hidden folder `.asset-tags.tmp-move-<uuid>` in the destination and compared byte by byte. Scans ignore that folder. A stop or an error up to here deletes it and changes nothing else; a folder left by a crash is deleted at a later start.
3. The destination's sidecar is written first, then the items are put in their places without ever replacing anything, then the source's sidecar is written. On another drive the original goes to the Trash after its copy is in place. It is never deleted for good. `updatedAt` of both sidecars is set to the time of the move.

This order differs from a move inside one library, where one UUID in two places would block both entries. Between libraries it means that the tags are never without a place: a run that stops halfway can leave an entry without its item in one of the two libraries (shown as Missing there), or on another drive an item with its tags in both, but never an item without its tags. An entry left in the destination is used when the same item is moved there again. An entry left in the source follows the rules for automatic cleanup.

**Undoing** such a move (`undo_library_move`) is the same move in the other direction, with the same checks, back into the folders the items came from.

This was tested in the app on one Mac, between two libraries on APFS and to and from an exFAT disk image. The app on Windows, network drives, OneDrive and iCloud Drive are untested.

## Fixture library

[`fixtures/sample-library/`](../fixtures/sample-library/) contains valid version-1 manifests, inert `.3mf` and `.stl` placeholders, Unicode text path, and intentional `Missing Fox.stl` reference with no matching file. Placeholder model files are not printable models. [`src/fixtures.test.ts`](../src/fixtures.test.ts) checks UUID uniqueness, folder `.` tags, fixture filtering and Unicode path existence. Fixture tests alone do not prove native validation/writes. Milestone 3 Rust domain tests must exercise copied disposable libraries, real manifest edits/reloads and atomic-write failure paths; original fixture content must remain unchanged.

## Frontend DTOs

[`src/types.ts`](../src/types.ts) mirrors native DTOs. `Asset.id` is path-derived UI row identity; `metadataId` is durable manifest UUID or null for never-tagged assets. `metadataState` distinguishes `none`, `valid`, `blocked`; `status` distinguishes ready/untagged/missing/warning. `metadataRevision` is opaque edit precondition based on target metadata and ownership state, not asset contents. Missing entries retain metadata UUID/tags/notes; kind may be unknown after deletion and is presented as file until reconnect/type recovery is implemented.

`edit_tags` accepts approved library ID, row asset ID, expected revision and add/remove tags. UUID conflicts found by latest scan block involved rows on backend; newly introduced cross-directory duplicate IDs require Rescan to discover. No full-library filesystem scan is performed on every tag keystroke/edit. Rust re-reads manifest, rejects changed target/ownership, preserves latest unrelated entries, and compares exact source bytes again before replacement. This permits independent sibling edits without stale revision errors. Edit command also requires an editable row in latest successful native scan snapshot; blocked/missing/absent rows cannot bypass checks by crafting a revision. Snapshot is disposable app-memory authorization context, never authoritative tag storage. Revision is not authentication or filesystem sandbox. App serializes edits locally; OneDrive/external modifications still require manual Rescan when errors/conflicts occur. Edit commands hash no asset contents and do no matching; matching happens only in automatic cleanup (above). Conflict copies are never merged automatically.

`bulk_edit_tags` accepts exact target IDs/revisions plus add/remove arrays after UI confirmation. Every target preflighted before first write; shared owner entries grouped into one sidecar replacement. Across directories there is no atomic transaction. Failure returns completed Asset DTOs plus AppError with completed/selected count, path and details; earlier saves remain durable. Unchanged rows may be included among completed targets. No automatic cross-directory rollback.

`change_tags` is the same edit with separate add/remove lists for each target, and shares its code and its result. The page uses it to undo the latest tag edit or tag rename. Both read and parse each sidecar once per run, however many of its items change, and compare every sidecar with what was read once more before the first write. An undone first tag leaves the entry with an empty list of tags, as removing the last tag by hand does.

`edit_notes` replaces the optional `notes` of one item (at most 64 KiB of UTF-8) under the same revision check, and an empty text removes the field. An item without an entry gets one with a new UUID, as with a first tag; an empty text for such an item writes nothing. The page uses the same command to undo the latest notes edit, only while the notes are still the ones that edit saved.

`change_notes` replaces the notes of several items, each with its own complete text and expected revision. It shares its checks, the single write for each sidecar and its result with the tag commands above. It also gives an item without an entry one with a new UUID. The page uses it to add a text below the notes of a selection and to undo that; an undone first note leaves the entry without notes.

`LibraryState`, `ScanResult`, `ScanProgress`, `ScanIssue` and `AppError` carry typed command/results. App-local settings remain separate from this sidecar schema.

## Tag and prefix-group rename

A confirmed rename changes tags across the whole active library, subfolders included, in two native steps. `preview_tag_rename` runs a fresh, cancellable, read-only scan and returns an opaque preview ID with counts of files, folders and sidecars, the rows to change, skipped rows and uninspectable metadata. It creates no manifest, UUID or settings write, and a new preview replaces the previous one for that library. `apply_tag_rename` accepts the library ID and that preview ID only, never a client-supplied target list.

- **Mapping:** names are trimmed and lowercased like tag edits. Exact mode replaces one whole tag. Prefix mode takes one segment, with an optional trailing colon in the input, and rewrites only tags that start with `source:`, keeping the full suffix: `status:printed:large` becomes `state:printed:large`. A plain `status` tag is not a prefix match. Empty, unchanged and multi-segment prefix names are rejected.
- **Targets:** rows with existing metadata identity whose tags match. Ownership follows the rules above: root, self `.` or legacy parent entry, with no inheritance. Only targeted entries are normalized (trimmed, lowercased, deduplicated, sorted). Renaming onto an existing tag merges without duplicates; the preview reports whether the destination already exists, tag collisions and duplicates collapsed per row.
- **Skips:** missing and metadata-blocked rows are never changed and are returned with a reason. A row whose metadata cannot be read is reported as uninspectable, not counted as a match.
- **Writes:** every target is preflighted before the first write, and each owning sidecar is serialized before any is replaced. Revisions, ownership and the exact sidecar bytes captured by the preview are rechecked; a mismatch rejects the whole apply with nothing written. Each owning sidecar is then replaced once, atomically, one after another, under the native operation mutex. Unrelated entries, UUIDs, notes, unknown fields, stale entries and asset bytes and paths are preserved. Any native mutation of metadata, a scan or a library change invalidates pending previews, so stale confirmation is refused with "preview again".
- **Failure:** the first failed write stops the run. The result partitions the targets into committed (with refreshed Asset rows), failed (every row of the failing sidecar) and unattempted, names the failing sidecar, and carries the error. There is no cross-directory transaction and no rollback. The page can undo the latest rename, also a partial one, through `change_tags` and the settings commands: it sends each item the exact difference the rename made, leaves out items that are gone, Missing, blocked or replaced, and touches saved searches, the current filter and the pin only after all other tags are back. Only committed rows update cached state; apply never rescans.
- **Saved searches:** sidecars and app-data settings are separate stores with no joint atomicity. Replacements for active-library saved searches are computed by the TypeScript query parser, sent with the preview and bound by native after checking library ownership, exact expected filters and validity; native never parses query text. They are persisted only after every eligible sidecar commits. If that settings write fails, in-memory searches roll back, committed rows stay renamed, and native keeps an in-memory retry proof that allows a settings-only preview with no sidecar targets. The proof is not durable: it ends when the app closes, the library is removed or a later rename overwrites it. After a restart, saved searches must be corrected by hand.

## Renaming and moving items

`rename_assets` and `move_assets` rename or move files and folders inside one library and take their entries along. Design: [rename-move.md](design/rename-move.md) and, for several names at once, [batch-rename.md](design/batch-rename.md).

- Nothing is replaced. The app refuses a name that is taken, compared without case and Unicode form, and the system call itself refuses it again. Where a drive has no such call (exFAT, FAT32, some network drives), the app reserves the name with an empty item first and renames over that. A program that writes into that empty item in the instant before the rename would lose what it wrote.
- A destination sidecar that already holds an entry under the new name, which is a Missing entry, blocks the action, because the moved item would get its tags.
- The item goes first. Then the destination's sidecar is written with the entry, and then the source's sidecar without it. A rename inside one folder is one write, also for many items. A new name must be free before the rename starts: one that another item of the same rename still has is refused, because a stop in between would leave that item's entry on the wrong file. An entry keeps its UUID, tags, notes and unknown fields, and each sidecar written gets a new `updatedAt`.
- `rename_assets` also takes the row IDs of a video's subtitle files. Each must be a file in the video's folder that the player's name rule matches to it. They get the video's new name in the same step and the same sidecar write, and the video goes first. Design: [move-subtitles.md](design/move-subtitles.md).
- An untagged item needs no write. A folder's own `.` entry travels inside the folder; an entry for the folder in its parent's sidecar moves to the new parent's sidecar.
- If the destination's sidecar can't be written, the items are put back. If the source's sidecar can't be written, both sidecars hold the entry until automatic cleanup finishes the move with the rule under "Finishing an interrupted move". The app notes the move, with what it knows about each item, in its local record before the first item moves, so this also works after a crash and for tags that no scan has recorded yet. It does not work while a folder of the library can't be read, because cleanup waits then.
- New names must work on macOS and Windows: no `/ \ : * ? " < > |` or control characters, no dot at the start, no dot or space at the end, no name Windows reserves, not `Thumbs.db` or `$RECYCLE.BIN`, which scans leave out, and at most 255 bytes in UTF-8. Existing names that break this can still be moved, except those that can't be a key.

`create_folder` makes one empty folder in a scanned folder, under the same name rules, and writes no sidecar. It refuses a name that is taken and a name that a Missing entry in that folder's sidecar still holds, and it refuses when that sidecar can't be read. A folder made with the name of a tagged one whose tags were removed during the last 30 days can get them back from automatic cleanup, as one made in Finder does. Dragging items onto a folder uses `move_assets` after a confirmation. Design: [new-folder-and-drag.md](design/new-folder-and-drag.md).

## Validation and backup

`validate_metadata` performs fresh read-only scan and reports malformed/unsupported/invalid-value manifests, duplicate UUIDs, missing direct references and unreadable directories. Likely `.asset-tags*.json` conflict copies are attention issues, excluded from normal assets, never automatically merged or deleted. Validation does not repair or persist scan state.

`export_metadata` accepts only library ID; native save picker authorizes one new JSON destination. Existing destinations—including assets or canonical sidecars—refused. Backup version 1 includes `exportedAt`, library summary, scanned `assets`, `issues` and `manifests`. Each readable manifest record contains relative `path`, `state`, parsed `metadata` when valid and exact `rawBytes` array; blocked/unreadable records include error and raw bytes only when safely readable. No ordinary asset contents copied. Two more fields hold app settings of that library: `savedSearches` (each `name` and `filters`, without IDs) and `pinnedCategories` (names). Backups of older versions lack them, and older versions ignore them, so the backup version stays 1. Shape: `fixtures/backup-settings.json`. In the same way `tagColors` (color names by tag, or by group written `status:`), `favoriteFolders` (paths inside the library) and `singleGroups` (groups of which an item has one tag at most, written `status:`) hold what the page keeps for that library; shape: `fixtures/backup-looks.json`. If this computer's copy of one of them can't be read, the backup is made without it and the result names it in `notIncluded`.

Backup publication uses flushed same-directory private temporary file and create-only hardlink publication, so existing destination cannot be replaced by a race. Requires hardlink-capable destination filesystem; unsupported filesystems return error without overwrite fallback. No backup upload. Native-selected parent canonicalized/revalidated; symlink/reparse destinations rejected. Existing filesystem race limitations still apply.

### Importing a backup

`preview_backup_import` lets the user pick a file in the native picker, reads it, scans the library and returns what each mode would change. It writes nothing. `apply_backup_import` takes the library ID and a preview ID, which also decides the mode.

- **File:** a regular file of at most 1 GiB with `backupVersion` 1. Entries come from the parsed `metadata` of manifests with state `valid`, checked by the same rules as a sidecar; `rawBytes` is ignored. Manifests that are blocked or fail the check are listed, not imported. A manifest path must be `.asset-tags.json` in a relative folder, without empty parts or `..`.
- **Matching:** by UUID if exactly one sidecar of the library has it and the item exists, otherwise by exact path if the library doesn't have the UUID. The kind must be the same. Missing items, items whose sidecar is blocked, duplicate UUIDs and entries that want an item another entry fits better are skipped and listed. An entry that is not found is listed separately if a folder on its path could not be listed completely. The preview names every folder of the library whose files or sidecar could not be read, because an ID there is unknown.
- **Combining:** an item without an entry gets the backup's entry, UUID included. Otherwise the current UUID stays. *Keep and add* adds missing tags, missing unknown fields, and notes where there are none. *Replace* takes tags and notes from the backup, also when it has no notes; unknown fields in the backup win, other current ones stay. Items that the backup doesn't mention are never changed.
- **Writing:** before the first write every affected sidecar is read again and must be as the preview saw it, or nothing is written. Every item must still have the same name, spelled the same, and the same kind. Each sidecar is written once, atomically, with a new `updatedAt`. A sidecar that the import creates also gets the unknown fields the backup holds for that folder's sidecar itself; an existing sidecar keeps its own. Writing stops at the first failure without rollback, and the result names the written, failed and unattempted items. Importing the same file again finishes the job.
- **Undoing the latest import** (`undo_backup_import`, by an opaque ID; the old entries are only in the app's memory): an entry that still equals what the import wrote gets its old content back, unknown fields included, or is removed if the item had none. An entry that changed or is gone, or whose sidecar can't be read, is left alone and listed. Everything else in the sidecar stays, each sidecar is written once with a new `updatedAt`, and a sidecar the import created stays without entries. For removed entries the app also deletes its record and copy, so cleanup doesn't bring them back.
- **Restoring chosen items** (`preview_backup_import` with row IDs): the whole backup is matched first and then cut down to the chosen items and what lies in chosen folders, by their place in the library now. Settings, and the unknown fields of a sidecar itself, are left out. Chosen items the backup has nothing for are named and stay as they are.
- **Saved searches and pinned categories** are app settings, not metadata. They are matched by name (searches ignoring case) and never deleted. Both modes add missing ones, with new IDs; only *Replace* gives a search with the same name the filters in the backup. Invalid and repeated ones are listed and skipped. They are saved in one settings write after all sidecars, and not at all if a sidecar failed. Undo takes them back after all entries, except a search that was changed since.
- **Tag colors, favorite folders and groups with one tag per item** are not metadata either. Native hands them to the page unchanged, and the page adds missing ones in both modes, changes a tag's color only with *Replace*, and never removes any. Colors this version doesn't know and folders that the library doesn't have are left out. They are saved after everything else, and not at all if anything before them failed. Undo takes them back last, except a color that was changed since.

A new folder entry goes to the folder's own `.` entry; an entry held by the parent stays there.

## Theme preference in local settings

Settings version 1 accepts `theme`: `workshop|coral|lavender|ocean|mint|sunset|stone|midnight`. Missing field defaults to `workshop` without rewriting legacy files during load. Invalid values block settings mutations and preserve original bytes. `set_app_theme` accepts only the theme enum, persists through the shared atomic settings path, and returns committed `LibraryState`; failed closure or persistence rolls back the theme. Library roots, saved searches and unknown settings fields remain intact. Theme never belongs in `.asset-tags.json` or metadata backups.

## Saved searches in local settings

Settings version 1 adds optional `savedSearches` (default empty for prior installations), without moving canonical asset metadata. Each search has app UUID, `libraryId`, nonempty name and filters `{query, view, matchMode, kind}`. `view` is `all|untagged|attention`, `matchMode` is `all|any`, `kind` is `all|file|folder`. Query text retained exactly; parser applies case-insensitive semantics when loaded. Names unique case-insensitively within each library. Explicit update/rename/delete persists app-data atomically; failed settings writes roll back in-memory preferences/roots. Library removal deletes associated app-local searches only, never sidecars. A confirmed tag rename may rewrite only the `query` of active-library searches through replacements bound at preview; names, other filter fields and other libraries' searches are untouched.

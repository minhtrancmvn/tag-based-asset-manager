# Find a ZIP file by what is in it

Status: built on 2027-01-02 on `feature/tag-colors`. The owner gave time for the backlog and left the choice open; the design was not approved beforehand. Not run on Windows. See SEARCH-ZIP-01 in the [manual test plan](../manual-test-plan.md).

## Problem

Model packs are often named after the shop or the month, not after what is in them. A search for "dragon" misses `2026-10 release.zip`, although the dragon is in it. The app can list a ZIP, but only one at a time.

## What the user sees

- While there is text in the search box and ZIP files in reach have not been looked into, a line above the list says so: "12 ZIP files are searched only by name." with the button **Look inside**.
- The button reads their lists of files. Nothing is unpacked. Found ZIP files appear in the list one after the other, and **Stop** ends it. The app can be used meanwhile.
- From then on every search also finds those ZIP files by what is in them, until the app is closed or the library is switched.
- A found ZIP shows where the word is, for example "In ZIP: Dragon/left wing.stl", at the place where a hit in the notes is shown.
- ZIP files that are only in the cloud, or that can't be read, are counted in the same line.

## Rules

- **Only when asked.** Typing never reads files. On a network drive, hundreds of ZIP files take a while.
- **The words that the ZIP's name and notes lack must all be in one path inside it.** Otherwise "dragon base" would find every big pack that has a dragon somewhere and a base somewhere else.
- **Never downloads.** A ZIP that is only in the cloud isn't opened.
- **"In reach"** means the items that the other filters (tags, kind, folder) leave.
- **Kept in memory only**, with the ZIP's size and time. A changed, moved or renamed ZIP counts as not looked into.
- Saved searches stay as they are: they hold only text, and find by contents once the ZIP files have been looked into.
- No usage event.

## How it is built

- `zip_names(library_id, asset_ids)` in `src-tauri/src/asset_operations.rs` takes up to 20 row IDs, opens each ZIP through the checks of the preview (`preview_zip_domain`) and returns its paths or why there are none. One ZIP that fails doesn't stop the others. It holds no lock while it reads.
- `src/zipSearch.ts` (`useZipSearch`) asks for 20 at a time, so **Stop**, a switch of the library or a manual scan end it after the current ones at the latest. It works outside the operation lock, like thumbnails.
- `matchesAsset` in `src/catalog.ts` takes the paths as an optional argument, `searchExcerpt` says what to show.

## Limits

10,000 entries for each ZIP, as for the preview. At most 64 million characters of paths are kept; the rest counts as not looked into, and the line says so.

## Left out

- Keeping the lists on disk, and looking inside by itself after a scan. Reading takes little time on a local drive, so first see whether anybody misses it.
- Opening the preview at the found file. RAR and 7z.

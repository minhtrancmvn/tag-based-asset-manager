# Take one file or folder out of a ZIP file

Status: built on 2027-01-02 on `feature/tag-colors`. The owner gave time for the backlog and left the choice open; the design was not approved beforehand. Not run on Windows. See UNPACK-PART-01 in the [manual test plan](../manual-test-plan.md).

## Problem

A pack of forty models has to be unpacked whole to get one of them, and then thirty-nine have to be deleted. Since a search also finds ZIP files by what is in them, this is the usual next step.

## What the user sees

- In the list of a ZIP's contents, in the details panel and in the preview window, each file and folder has a button **Unpack…**. It is always there, and darker with the pointer on the row.
- It opens the dialog that **Unpack…** in the row menu opens, for this one item: the new name when the name is taken, the tags and notes of the ZIP, tags for the new item, progress, Stop.
- The item goes beside the ZIP file, without the folders around it in the ZIP. A folder keeps everything in it.
- The dialog doesn't offer to move the ZIP file to the Trash, because the rest is only in there.
- Undo is the same as for all added items.

## Rules

- The whole ZIP is checked as before. One bad path, a link or a password anywhere in it refuses it, also when the chosen item is fine. Otherwise the app would say different things about the same ZIP.
- The path comes from the page, but it is only compared with the paths in the ZIP. It is never used as a path on the drive; the name of the new item goes through the checks for names.
- Everything else is as in [unpack-zip.md](unpack-zip.md) and [unpack-in-library.md](unpack-in-library.md): a hidden working folder, checksums compared, never replaces a name, the mark of files from the internet.
- No usage event.

## How it is built

`wait_for_unpacking` takes an optional `inside`, a path as `preview_zip` lists it, only with exactly one ZIP. `Waiting.inside` keeps it until the dialog closes, and `Plan::read` cuts the plan down to that item and takes away the folders around it. `preview_drop` and `add_dropped` are unchanged for the page.

## Left out

Choosing several items at once, and dragging one out of the list.

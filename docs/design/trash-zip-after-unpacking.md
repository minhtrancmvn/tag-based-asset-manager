# Move the ZIP file to the Trash after unpacking

Status: built on 2027-01-02 on `feature/zip-and-folders`. It builds on [unpack-in-library.md](unpack-in-library.md), which left this out. The owner left the choice and the details open, so the decisions below were not approved beforehand.

## Problem

After **Unpack…** the ZIP file and its contents take up space twice. Deleting the ZIP file is a second trip through the list.

## What the user sees

- The dialog has a checkbox **Move the ZIP file to Trash / Recycle Bin afterwards**. It is off at first, so what the owner decided before stays as it was: the ZIP file stays.
- The line below the list says "Unpacked Dragon.zip and moved it to Trash / Recycle Bin". **Undo** brings the ZIP file back. **Undo** again puts the unpacked item in the Trash.

## Rules

- Only a ZIP file whose contents were added goes, after every file was compared with its checksum.
- If tags or notes could not be taken over, no ZIP file goes, and the dialog says so.
- With **Copy tags and notes** off, the dialog says that they go with the ZIP file. Undo brings both back.
- It is the same Delete as everywhere: to the system's Trash, never for good.

## How it works

Page only. `addToFolder` in `App.tsx` calls `addDropped` and then `deleteAssets` with the rows of the new list. `unpackedNotice` in `src/deleteUndo.ts` keeps the undo for the added items in `DeleteUndo.then`, which `bringBack` offers once the ZIP files are back.

## Left out

The same while adding ZIP files from outside: those originals are only read, never changed.

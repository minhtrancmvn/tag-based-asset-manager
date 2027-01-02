# Look inside a ZIP file

Status: built on 2027-01-02 on `feature/zip-and-folders`. The owner left the choice and the details open ("another 4 hours to work on the backlog"), so the decisions below were not approved beforehand.

## Problem

Downloaded model packs are ZIP files. To see whether the right model is in one, it has to be unpacked first, although the list of files is stored at the end of every ZIP.

## What the user sees

- Selecting a ZIP shows its files and folders in the details panel, with sizes and a total: "12 files, 48.0 MB unpacked". Space opens the same list in the preview window.
- Folders open and close with a click. A folder that is the only item of the ZIP is open at first.
- A ZIP with a password shows its names too, when it has them in the open, and says that the app can't unpack it.
- Helper files of macOS and Windows are left out, as when unpacking.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| A ZIP that is only in the cloud | Not read; the panel says to download it first | It can be many gigabytes, and selecting a file must not start that |
| A ZIP that can't be unpacked safely | Listed all the same | Names are only shown, never used as a path. The reason still appears when unpacking |
| More than 10,000 files and folders | Not listed | The same limit as for unpacking; the list would also take long to draw |
| Folders with many files | 200 rows, then **Show more** | Keeps the page quick |

## How it works

`preview_zip(library_id, asset_id)` takes row IDs. It resolves the file as every preview does (size and time as scanned, no links, the backend lock released before the file is touched) and checks that it isn't only in the cloud before opening it. `zip_contents.rs` then reads the table of contents through `open_archive` of `unpack.rs`, so the limits on entries and memory are the same. Nothing is unpacked. A newer request stops an older one. `fixtures/zip-contents.json` pins the shape. `src/zipContents.ts` builds the tree, `ZipViewer.tsx` draws it.

## Left out

RAR and 7z. Followed later: [pictures and models in it](preview-in-zip.md), [single items](unpack-part.md), and [finding a ZIP by the names in it](search-in-zips.md).

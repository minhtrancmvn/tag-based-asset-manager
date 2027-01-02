# See a picture or 3D model in a ZIP file

Status: built on 2027-01-02 on `feature/tag-colors`. The owner gave free time for the app and left the choice open; the design was not approved beforehand. Not run on Windows. See PREVIEW-IN-ZIP-01 in the [manual test plan](../manual-test-plan.md).

## Problem

The app lists what is in a ZIP file and can take one file out. To know which of the forty models is the right one, each still has to be unpacked first.

## What the user sees

- In the list of a ZIP's contents, files that can be shown are buttons: pictures, text files and 3D models (3MF, STL, OBJ, STEP). A click shows the file below the list, in the preview window beside it, so the list stays where it is from one file to the next. A line above the list says that files can be clicked. Another click on it, or the X, closes it.
- A model turns with the mouse as always. Of a long text only the beginning is shown.
- A file that is damaged, protected or too large says so in its place. The list stays usable.

## Rules

- Nothing is written to the drive. The file is unpacked into memory, with the limits of the normal preview: 32 MiB for a picture, 128 MiB for a model, 64 KiB of a text. The size that the ZIP states is not trusted.
- The path comes from the page. It is only compared with the paths in the ZIP and asked for its extension, never used as a path on the drive.
- The ZIP is opened as for the list: size and time as scanned, no links, never one that is only in the cloud. A bad path elsewhere in the ZIP doesn't matter here, because nothing is unpacked to the drive.
- A newer request stops an older one: another file in a ZIP, another ZIP, or a 3D model of the library.
- STEP files are meshed in the helper process, as always.
- It is part of the ZIP preview that is already counted; no usage event of its own.

## How it is built

`preview_zip_item` returns a picture or text in the shape of `preview_asset`, and `preview_zip_model` a mesh in that of `preview_model`. Both read the file with `read_item` in `zip_contents.rs`. `zipItemKind` in `src/zipContents.ts` decides by the extension which one is asked. `ZipViewer.tsx` holds which file is open, `ZipItemBody` in `AssetPreview.tsx` loads and draws it.

## Left out

PDF and Office files, videos and a ZIP in a ZIP; arrow keys from one file to the next. Pictures on the card of a ZIP came later, see [zip-card-pictures.md](zip-card-pictures.md).

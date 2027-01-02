# Show what is in a ZIP file on its card

Status: built on 2027-01-02 on `feature/tag-colors`. The owner gave free time for the app and left the choice open; the design was not approved beforehand. Not run on Windows. See ZIP-CARDS-01 in the [manual test plan](../manual-test-plan.md).

## Problem

3D models are often downloaded and kept as ZIP files. In the card view they all look the same, so finding one means reading names or opening each.

## What the user sees

- The card of a ZIP file shows a picture from inside it, or its first 3D model if it has no picture. A small ZIP mark in the corner tells it apart from a picture or model that isn't packed.
- A ZIP without either keeps its icon. So does a damaged or protected one, and one that is only in the cloud.
- **Find duplicates** shows the same picture for copies of a ZIP, without the mark, because the picture is small and the name stands beside it.

## Rules

- Files are tried in this order: pictures named like a cover (`cover`, `preview`, `thumbnail` and similar), other photos, then small picture types (SVG, ICO, GIF, BMP), then 3MF, STL and OBJ models. Within each, files in the top folders come first, then by name.
- At most three files are tried, so a ZIP full of damaged files costs little.
- STEP files in a ZIP are not drawn: each needs the helper process and much memory.
- Only the table of contents and the chosen file are read, with the limits of the preview of a file in a ZIP. Nothing is unpacked to the drive, and a ZIP that is only in the cloud is never opened.
- Cards and the details panel never stop each other's reading (`for_card`).
- The finished picture is kept like every other thumbnail and drawn again when the ZIP changes.
- The collage on a folder's card leaves ZIP files out. Many have nothing to show, which would leave an empty place.

## How it is built

The thumbnail kind `zip` in `src/thumbnails.ts` shares the lane of the models, so one is drawn at a time beside them. `zipThumbnail` in `src/thumbnailLoaders.ts` asks `zip_names` for the list, `zipCovers` in `src/zipContents.ts` chooses, and `preview_zip_item` or `preview_zip_model` read the file. `FileThumbnail.tsx` adds the mark.

## Left out

Choosing the picture by hand; several pictures on one card; PDF files and videos in a ZIP.

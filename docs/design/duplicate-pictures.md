# Pictures in Find duplicates

Status: approved by the owner on 2026-12-30 and built on `feature/duplicate-pictures`. The app test on one Mac passed; the app was not run on Windows. See DUPLICATES-06 in the [manual test plan](../manual-test-plan.md). It extends [find-duplicates.md](find-duplicates.md) and [find-copies.md](find-copies.md), which left pictures out.

## Problem

Find duplicates lists names, folders, dates and tags. Names like `part_03_final(1).stl` say little, so before deleting, the user has to choose **Show in its folder**, which closes the dialog and ends the result, only to see what the file is.

## What the user sees

- Each group has one picture on its left: the model, image, first page or video frame that the cards show. Its size is 96 by 72 points.
- Files without a picture, such as text, Office and ZIP files, show their type icon in the same place, so all groups line up.
- The list appears at once. Pictures come in one after the other, and nothing moves when they do.
- **Find copies…** on one file has the same picture above its list, beside **Choose all others**.
- Nothing else changes: nothing is checked ahead, and the buttons, texts and the Delete dialog stay as they are.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| A picture for each copy, or one for each group? | One for each group | The copies have exactly the same contents, so their pictures would be the same. One is quicker to draw and leaves room for names and folders |
| Size | 96 × 72 points | Enough to recognize a model, and hardly taller than a group with two copies |
| A larger view on click | Not in this version | It needs the preview window on top of this dialog, with its own rules for keys and focus. It can follow if the small picture isn't enough |
| Pictures in the Delete dialog, too | No | It is opened from here with the same files, and it also serves deletes of hundreds of items |

## How it works

- The dialog gets the `ThumbnailApi` that the cards use. It brings the pictures in memory, the ones kept on disk, the limits on how many are drawn at once, and the rule that nothing is read during a scan.
- The picture belongs to the first copy in the group that can have one. Usually that is the first copy; copies can have different extensions, and the extension decides which files get a picture. Checking and unchecking copies doesn't change it.
- `FileThumbnail` moves from `AssetCard.tsx` to a file of its own, so that cards and dialog draw icon and picture in the same way.
- Only groups on the page are asked for: 25 at first, and 25 more with each **Show 25 more groups**. Closing the dialog drops what hasn't started.
- While the search runs there are no groups, so drawing never competes with it for the drive.
- The picture is decoration for screen readers. The group is already named after its file.

No native change, no new command and no new package. No change to tag files, settings, the content security policy or the capabilities, and no new usage event.

## What gets read

- Kept pictures are used first. A file is read only if it has none yet, by the same checked commands and with the same size limits as for a card.
- Nothing is downloaded: files that are only in the cloud were never compared, so they are in no group. The exception is a drive that doesn't mark such files, such as CloudMounter; there the search itself has already read them.
- On a network drive, drawing means reading up to 25 files again. The pictures are kept afterwards, so that happens once.

## Tests

- Frontend: one picture for each group; the first copy that can have one is used; the icon for a file without a picture and while one is drawn; checking copies asks for nothing new; only the groups on the page are asked for, and closing lets go of them; the picture in **Find copies…**; no request during the search. The tests of the cards still pass after `FileThumbnail` has moved.
- In the real app: a throwaway library with models, a STEP file, images, a PDF, a video and a text file, each with copies; first without kept pictures, then with them; the smallest window; Delete and Undo from the dialog.

## Risks

- A STEP file can take up to 15 seconds to draw, and they are drawn one at a time. Until then the icon shows. Choosing and deleting don't wait for pictures.
- A file may be deleted while its picture is drawn. The cards have the same situation today: the picture fails, and the icon stays.

## Left out

- A larger view, and turning a model in the dialog.
- Pictures in the Delete dialog and in the other dialogs with lists.
- Similar models, as before.

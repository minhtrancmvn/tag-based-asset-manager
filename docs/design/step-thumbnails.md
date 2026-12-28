# Card pictures for STEP files

Status: approved by the owner and built on 2026-12-28 on `feature/step-thumbnails`. Tried in the app on one Mac, see CARDS-10 in the [manual test plan](../manual-test-plan.md). Not tried on Windows.

## Problem

In card view, 3MF, STL and OBJ files show a picture of the model. STEP files (`.step`, `.stp`) show only an icon, although the app can already draw them in the details panel and the Space window. In a folder of STEP files every card looks the same.

They were left out on purpose. The STEP reader can't be stopped from inside and runs forever on some files, so the app runs it in a separate helper process and stops that after 30 seconds. At that time card pictures were also lost when the app closed, so every start would have read every file again. Since v0.41.0 finished pictures are kept, so that second reason is gone.

## What the user sees

- A STEP file's card shows its model, in the same grey and from the same side as the other models.
- The picture appears a moment after the card is shown the first time. After that it is kept like every other card picture, also after a restart, until the file changes.
- A folder card can show STEP files in its small pictures too.
- A file that takes too long, is too large, is damaged or has no shapes keeps the icon. There is no message on the card. The details panel still says what is wrong, and still tries for the full 30 seconds.
- There is no setting.

## Measured first

On 2026-12-28, on one Mac with 8 cores, I sent public STEP files through the helper of the installed release build, two at a time. The files come from the FreeCAD parts library on GitHub: one from each of 200 randomly picked folders, plus the largest of the whole library. 205 files were measured; 3 could not be downloaded.

| What | Result |
|------|--------|
| Files that gave a model | 204 of 205; the other one has no shapes |
| Time per file, with starting the helper | Half within 0.03 s, 90% within 0.3 s, 99% within 3.5 s, the slowest 8.4 s |
| Files over 1 s | 8 |
| Files that ran into a time limit | None. One is known from earlier tests (`ocsas_screw.step`) |
| Most memory used by the helper | 813 MB for the largest file (52 MB), 661 MB for one of 41 MB, about 200 to 300 MB for files of 9 to 18 MB |

So most files are as quick as an STL. Two things need care: the rare file that never finishes, and memory, which grows to about 16 times the file's size.

Not measured: Windows, where starting a process is usually slower; slower computers; files straight from Fusion, SolidWorks or Onshape. The run shows that a model came back, not that it looks right.

## Approaches

1. **Draw them like the other models, through the existing helper, with tighter limits and a queue of their own.** **Selected.** It uses only parts that exist, and a slow file holds up nothing but other STEP files.
2. **Draw a picture only after the file was opened in the details panel.** No extra work in the background, but a folder nobody has clicked through would still show icons.
3. **Read all STEP files of a library ahead, in the background.** Every picture would be ready, but a large library would keep the computer busy for files nobody looks at.

## How it works

1. A card asks for its picture as today. A kept one is shown at once.
2. If there is none, the file waits in a queue for STEP files, which draws one at a time. Cards that scroll away before their turn are dropped from the queue, as today.
3. The app checks the file as for every preview, reads it, and gives the bytes to a helper process. The checked mesh goes to the page, which draws it with the code used for the other models.
4. The finished picture is kept by the existing cache.

### Limits for card pictures

| Limit | Details panel | Card |
|-------|---------------|------|
| Time per file | 30 s | 15 s |
| File size | 128 MiB | 64 MiB |

15 seconds is almost twice the slowest file measured, which leaves room for a slower computer. 64 MiB keeps the helper at about 1 GB of memory by the numbers above. This matters more here than in the details panel, because cards read files nobody asked for one by one. It is an estimate, not a hard limit on memory.

### Beside the details panel

Selecting a STEP file while cards are drawn starts a second helper. Neither stops the other, as with the other models today. So at most two helpers run at once.

## Decisions

| Question | Decision | Why |
|----------|----------|-----|
| Remember files that failed? | Only until the app is closed or another library is opened, as for every other kind | Such files are rare, and the reason can be temporary. The cost is at most 15 seconds of one processor core per file and start |
| Stop the helper when its card scrolls away? | No, it finishes | The picture is then kept, and the work isn't lost |
| Show colours? | No | The reader ignores them, also in the details panel |
| Draw kept pictures of other files again? | No | Nothing about them changes |
| Usage event, privacy policy | No change | The policy already covers kept card pictures |

## What changes in the code

- `src/thumbnails.ts`: STEP counts as a model; a new `step` queue with one job at a time.
- `src/thumbnailApi.ts`: STEP files go to that queue.
- `src-tauri/src/backend.rs`: `preview_model_thumbnail` starts the helper with the card's time limit instead of refusing STEP.
- `src-tauri/src/asset_operations.rs`: the size limit for STEP on cards, checked before the file is read.
- `CLAUDE.md`, `README.md`, the backlog and the manual test plan, which say today that STEP has no card picture.

No new command, no new package, and no change to the content security policy or the capabilities. STEP is still never read inside the app's own process.

## Tests

- Page: a STEP file asks for a picture; a STEP file that hangs doesn't hold up an STL or a photo; two STEP files are drawn one after the other; a card that scrolled away before its turn is never read; a failure keeps the icon and isn't kept.
- Native: a card's STEP file goes to the helper with 15 seconds; a file above 64 MiB is refused for the card before it is read and still accepted by the details panel; a card's helper isn't stopped by a new preview, nor the other way round.
- In the app on a Mac, then on Windows: a folder of mixed STEP files with the time until all visible cards have a picture; pictures compared with the details panel; restart; `ocsas_screw.step` among STL files; a changed file; no helper left running after the app is closed for a minute; no library file changed.

## Limits

- A helper still at work when the app is closed ends by itself, 45 seconds after its start at the latest, as today with the details panel.
- An assembly whose parts are in other files keeps the icon, because the app doesn't open those.
- A folder with the same part as STEP and STL can show it twice in its small pictures.

## Left out

- Pictures for Office and text files.
- Drawing ahead for folders that were not opened yet.
- A hard limit on the helper's memory.

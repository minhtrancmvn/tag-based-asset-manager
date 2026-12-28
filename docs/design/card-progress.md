# How far a film was watched, on the cards

Status: approved by the owner and built on 2026-12-28 on `feature/card-progress`. The app test passed on one Mac; it was not run on Windows, see PREVIEW-33 in the [manual test plan](../manual-test-plan.md). It takes up "A progress bar on the cards", which [continue-film.md](continue-film.md) left out.

## Problem

The app remembers where a film was stopped, but shows it only after the film is selected. In a folder with many films or the parts of a series, nothing tells which one was started and how far it got.

## What the user sees

- In Cards, a film that was stopped somewhere has a thin bar along the bottom of its picture. The filled part shows how far it was watched.
- Resting the mouse on the card also says "Stopped at 42:10 of 1:55:00", below the path. Screen readers say "37% watched" with the card.
- The bar grows while the film plays, and goes away when the film is watched to the end or started from the beginning.
- The right-click menu of such a film has a new entry, **Forget where it stopped**. The bar goes away, and the film starts at the beginning next time. With several items selected, it counts for all films among them and says how many: **Forget where 2 films stopped**.
- The bar appears exactly when the film would continue somewhere. Videos under 5 minutes, films stopped in the first minute, and films watched to the last 5% have none.
- The List, folders and their small pictures don't change.

## Decisions

| Question | Decision | Why |
|---|---|---|
| A mark for films watched to the end | No | The app forgets the place at the end, so it doesn't know this today. Keeping it would mean storing more about what somebody watched |
| Always on, or a setting | Always on, without a setting | It shows only what the player already shows. The new menu entry removes it for a single film |
| The menu entry | Part of this | A place is now visible to anyone who looks at the screen, so it should be quick to remove without opening the film |
| In the List | No | A column for a few films takes room from all others. It can follow if wanted |
| On folder cards | No | One bar can't speak for several films |
| Colour | The theme's accent colour, mixed half with white, on a dark strip | It must be seen on light and dark pictures, in every theme. The pure accent of the light themes has a contrast of only 1.6 to 1 on the strip over a white picture; mixed it has at least 4.1 to 1 in all themes |
| Usage event | None | As for the rest of the player |

## Approaches

1. **Each video card asks for its own place.** The command exists and answers from memory, only the cards on the screen ask, and each film is asked for once in a session. No native change. **Selected.**
2. **One new command that returns all places of a library.** One question instead of many, but films are kept under a code, so native would have to match them to the rows. More work for no visible gain at 200 films.
3. **Add the place to each row of the scan.** The bar would be tied to scans, and every pause of a film would count as a change to the catalog.

## Rules

- **When a card asks.** Only cards of files the player can play, and only once the card is drawn. The answer comes from the app's data folder, so the library and cloud files aren't touched. It also works for the rows shown at the start before the first scan is done.
- **Changes while the app is open.** When a place is saved or forgotten, only that film's card is drawn again.
- **Short bars.** The filled part is at least 4 pixels wide, so a film stopped early in a long running time still shows it.
- **Copies.** Two exact copies with the same time share one place, so both show the bar, as both would continue there.
- **Forgetting a film that is open.** If it is paused in the details panel, the player goes to the beginning too. If it is playing, its place is saved again a few seconds later.
- **When the entry is there.** Only when at least one of the chosen films has a place. As before, the right-click menu doesn't open while a scan or another operation runs.

## Changes

- `src/watchPlace.ts`: tells listeners when the place of a film changes, works out the share watched, and forgets a film also in an open player.
- `src/components/AssetCard.tsx` and `src/App.css`: the bar, the tooltip and the text for screen readers.
- `src/App.tsx`: the menu entry.
- README, `continue-film.md`, backlog, manual test plan, progress log, `CLAUDE.md`. The privacy policy stays as it is, because nothing more is kept.
- No change to native code, libraries, tag files, the content security policy or the capabilities.

## Tests

- The share for usual and very early places; a card without a place, a short video, a folder and a missing file have no bar; a card asks once; the bar follows playing, the end and "Start from the beginning"; only the one card is drawn again.
- The menu entry with one film, several, none with a place, and a film that is open in the details panel.
- In the real app on macOS: the bar after a pause, while playing, at the end, after a restart, after a rename, in each theme on a light and a dark picture, and the menu entry. The same on Windows as soon as the PC can be reached.

## Risks

- Anyone who sees the screen in Cards can tell which films were started. Before, one had to select the film.

## Left out

- A "watched" mark, a list of films to continue, and sorting or filtering by progress.
- A bar in the List and on folder cards.
- A button that forgets all films at once.

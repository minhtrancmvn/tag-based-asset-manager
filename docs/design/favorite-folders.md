# Favorite folders

Status: built on 2027-01-02 on `feature/zip-and-folders`. The owner left the choice and the details open, so the decisions below were not approved beforehand.

## Problem

The folders used most often can lie several levels deep. Each visit means clicking through all of them, or searching.

## What the user sees

- A section **Favorites** in the sidebar. One click opens the folder. The open one is marked.
- **Add to favorites** in the right-click menu of a folder, or **+** beside the heading for the open folder. **Remove from favorites** in the same menu, or the **×** beside a favorite.
- Items can be dragged onto a favorite, as onto a folder in the list. That opens the Move dialog, as everywhere.
- Two folders with the same name also show the folder they are in.
- A folder renamed or moved in the app stays a favorite. One that can't be found shows "not found" and can be removed. It works again when the folder is back, for example after **Undo**.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Where are they kept? | In the app's data folder, per library, not in the library | They are about how one person works, like saved searches |
| Order | By name | No order to keep up by hand |
| A folder deleted or renamed outside the app | Stays in the list as "not found" | Removing it silently would lose it when a drive or cloud folder is only away for a moment |

## How it works

`favorites.json` holds library IDs and the folders' paths inside each library (`src-tauri/src/favorite_folders.rs`, `src/favoriteFolders.ts`, shape pinned by `fixtures/favorite-folders.json`). Only the page uses the paths, to choose rows; native never opens one. Unlike `folders.json`, these were chosen by the user, so a file that can't be read is an error and is never replaced, and the page shows a change only once it is saved. Removing a library drops its favorites.

## Left out

Own names or an own order, and favorite files. Favorites in the backup followed in [backup-looks.md](backup-looks.md).

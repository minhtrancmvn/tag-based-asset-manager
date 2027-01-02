# Filter by file type

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

A folder of a downloaded model holds models, sliced files, pictures, a manual and a license. **Kind** could only tell files from folders, so finding all models of a library meant typing `stl`, then `3mf`, then `step`.

## What the user sees

**Kind** offers six more entries: 3D models, Print files, Pictures, Documents, Videos, and ZIP and other archives. They work like **Files**: together with tags, the search and the views, and in saved searches.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Which extensions | More than the preview can show, for example Blender, Fusion and FreeCAD files | The filter should find the file, whatever can open it |
| Files the list doesn't know | Found by **Files** only | A seventh entry "Other" would say little |
| Folders | In none of the six | A folder has no type; its files are found anyway, because a filter looks below the open folder |
| Where the choice sits | In the existing menu | One choice of kind at a time, as before |

## How it works

`src/fileTypes.ts` holds the extensions and labels. Saved searches store the type by name (`model`, `print`, `picture`, `document`, `video`, `archive`). Native code checks that name, and `fixtures/search-kinds.json` pins both lists. An older version of the app doesn't know the new names: it doesn't show such a saved search and writes it back unchanged.

## Left out

Several types at once, and own lists of extensions.

# Tag colors and favorite folders in the backup

Status: built on `feature/tag-colors` on 2027-01-02 in free time the owner gave; the choices below are the builder's and wait for the owner's review. It extends [backup-settings.md](backup-settings.md), [tag-colors.md](tag-colors.md) and [favorite-folders.md](favorite-folders.md).

## Problem

Tag colors and favorite folders are kept in the app's data on one computer. A JSON backup doesn't contain them, so they are lost on a new computer, after removing a library from the app, or after resetting it. Saved searches and pinned categories already come along, so a user would expect these to do the same.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Backup version | Stays 1, with two new optional fields | Older versions ignore fields they don't know |
| Same tag, different color, **Keep and add** | The current color stays and is listed | As for saved searches |
| Same tag, different color, **Replace** | It gets the color from the backup | As for saved searches |
| Colors and favorites that the backup doesn't have | They stay, in both modes | An import never deletes anything |
| A favorite folder that this library doesn't have | It is left out and listed | It would be a dead row in the sidebar |
| A color that this version doesn't know | It is left out and counted | A newer version may have more colors |
| Restore of chosen items | Leaves both out | They belong to the library, not to an item |
| The colors or favorites can't be read while exporting | The backup is still made, and the message says what is not in it | Tags and notes are worth more than colors |
| Who compares and saves | The page | Both are saved by the page alone, one change after the other. A second writer in native code could overwrite a change that is on its way |

## What the user sees

- **Export** looks the same. If something could not be read, the message has one more sentence.
- **Preview** has one more part, "Settings of tags and folders", shown only if the backup has any: colors that are added, colors that change or stay, folders that become favorites, and what is left out.
- **Import** is also available when only these change.
- **The result and the line below the list** count them: "Imported a backup: 12 items, 3 tag colors, 1 favorite folder".
- **Undo** takes them back too. A color that was changed since the import stays.

## Rules

**The file**

```json
"tagColors": { "status:": "blue", "favorite": "red" },
"favoriteFolders": ["Models/Dragons"]
```

- Keys and values are those of `tag-colors.json` and `favorites.json` for this one library. There is nothing about other libraries.
- Native passes them through and checks only their types. Anything else counts as not there and doesn't stop the import. The page checks the colors against the ones it knows and the folders against the ones in the library.

**Order**

- They come last, after the tags, notes, saved searches and pinned categories, and only if all of those were saved. Importing the same file again then continues with what is left.
- Each of the two is one save. If one can't be saved, the result says why, and everything before it stays.
- Undo takes them back last as well, and only once everything else is back.
- An import that changes only these writes nothing in native code, so its Undo needs no native part either.

## Groups with one tag per item

The option of [single-groups.md](single-groups.md) was added later the same day and follows the same rules as favorites: `"singleGroups": ["status:"]`, only ever added, never turned off by an import, taken back by Undo. Anything that isn't a group is ignored. The part of the preview is therefore called "Settings of tags and folders".

## Not included

- The folder each library was left in, the window's place, the theme and the last programs: these belong to a computer, not to a library.
- The places in films. They are found by a hash that is only valid on this computer.

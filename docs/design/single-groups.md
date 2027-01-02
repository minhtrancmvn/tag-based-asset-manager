# Only one tag of a group per item

Status: built on 2027-01-02 on `feature/tag-colors`. The owner gave free time for the app and left the choice open; the design was not approved beforehand. Not run on Windows. See SINGLE-GROUPS-01 in the [manual test plan](../manual-test-plan.md).

## Problem

Some groups say one thing about an item: a model is `status:to-print` or `status:printed`, not both. Going from one to the other takes two steps, adding the new tag and removing the old one. When the second is forgotten, the item turns up under both.

## What the user sees

- The right-click menu of a tag group has **Only one status tag per item**, with a check when it is on. It is off for every group at first.
- When it is on, adding `status:printed` takes the other `status:` tags off in the same step. Undo brings them back. The line below the list says for example "Replaced status:to-print with status:printed on Lamp.stl".
- The dialog for several items says before the confirmation which tags go.
- **Tags from names** leaves such a tag unticked when the item has another of the group, and says "would replace status:to-print".

## Rules

- **Only adding a tag replaces another.** Turning the option on changes no item, and an item that has two tags of the group keeps both until it gets a new one.
- It holds wherever the user adds a tag: in the list, on cards, in the details panel, for several items, by dropping items on a tag, by pasting tags, from names, and for new items while files are added.
- Of two new tags of the group the last one counts. A tag entered for new items comes before one from their ZIP file.
- It doesn't hold where the app puts back or copies what was there: Undo, backup import, the tags of a ZIP for its unpacked item when none was entered, tags kept when duplicates are deleted, and renaming tags.
- The tags are removed by the same save that adds the new one, so an item is never left without either.
- A renamed group keeps the option. The old name keeps it too, so Undo needs nothing.
- Kept for each library in `single-groups.json` in the app's data folder, like tag colors. A file that can't be read is an error and is never replaced. Another computer doesn't know the option, unless it imports a JSON backup, which holds it ([backup-looks.md](backup-looks.md)).
- No usage event.

## How it is built

`src/singleGroups.ts` holds the rules. Every item of an edit gets the new tag, so the other tags of the group go from all of them, and the existing commands for one or several items take the list as it is. `SingleGroupsContext` gives the open library's groups to the dialogs. `src-tauri/src/single_groups.rs` only reads and saves the file.

## Left out

A list of items that have two tags of such a group.

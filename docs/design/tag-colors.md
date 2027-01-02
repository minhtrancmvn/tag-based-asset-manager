# Tag colors

Status: built on 2027-01-02 on `feature/tag-colors`. The owner gave time for the backlog and left the choice open; the design was not approved beforehand. Not run on Windows. See TAG-COLORS-01 in the [manual test plan](../manual-test-plan.md).

## Problem

All tags look the same. In a long list or among cards, the one thing that matters, for example whether something is printed already, has to be read tag by tag.

## What the user sees

- The right-click menu of a tag, and of a tag group, ends with a row of nine colors and **No color**.
- The color shows on the tag in the list, on the cards, in the details panel, in the small tag box and in **Find duplicates**, and as a dot in the sidebar.
- A color on a group holds for all of its tags. A tag can have its own instead, for example `status` gray and `status:printed` green. The first choice in the menu of such a tag is then **As the group**.

## Rules

- **Fixed colors, no free choice.** Each has one set for light themes and one for dark ones. Text on them reaches a contrast of 7:1 and the dots 3:1, tested for all twenty themes.
- **A color never says anything alone**: the tag's text is always there.
- **Kept in `tag-colors.json`** in the app's data folder, for each library, by tag in lower case or by group written `status:`. They are not in the tag files, because they are about showing, and every change would touch files in the library. So they stay on this computer. A JSON backup holds them too ([backup-looks.md](backup-looks.md)).
- **A file that can't be read is an error**, said above the tag list when a color is chosen, and is never replaced. A color name that this version doesn't know counts as none.
- **Renaming** a tag or group gives the new name the old one's color, unless the new name has its own. The old name keeps its color, so Undo needs nothing, and a tag that comes back later has its color again.
- Removing a library from the app drops its colors.
- No usage event. No change to the CSP or the capabilities.

## How it is built

- `src-tauri/src/tag_colors.rs`: reads and saves the file, as for favorite folders. Native doesn't look at the names.
- `src/keptByLibrary.ts`: the saving that favorite folders had, now shared by both.
- `src/tagColors.ts`: which color a tag has. `App` gives the open library's colors to everything that shows a tag through `TagColorsContext`; the attribute `data-tag-color` sets the theme roles for tags in `App.css`.
- `src/components/TagColorChoice.tsx`: the row in the menu. Up and down treat it as one stop; left and right go from color to color.

## Left out

- Own colors, colors on other computers without a backup, and coloring whole rows or cards.
- Undo: the earlier color is one click away.

# Tags from file names

Status: approved by the owner and built on 2027-01-02 on `feature/tags-from-names`. Not run on Windows. See NAME-TAGS-01 and NAME-TAGS-02 in the [manual test plan](../manual-test-plan.md).

## Problem

Model files often say in their name what they are: `dragon_pla_printed.stl`. The tags for that exist in the library already, but each one still has to be added by hand. For a folder with 80 such files, that means selecting the right ones again for every tag.

## What the user sees

- Right-click one or several items: **Tags from names…**, below **Edit tags…**. The bar above the list gets the same button when several items are selected. To go through a whole library, open **Untagged** and select everything with Cmd+A / Ctrl+A.
- A dialog lists the tags of the library that were found in the names, each with a checkbox and the number of items that would get it:

  ```
  Tags from the names of 80 items

  [x] material:pla              34 items   >
  [-] status:printed      15 of 21 items   >
      6 unclear
  [x] category:dragon            6 items   >
  [ ] size:100                   3 items   >
      only a number

  52 items get tags. 28 items get none.

                                   Cancel   Add tags
  ```

- The arrow opens the list of items behind a tag. Each has its own checkbox, so a wrong match can be taken out alone. The word that was found is marked in the name.
- **Add tags** saves and closes the dialog. The line below the list says "Added 3 tags to 52 items", with **Undo**, as after every other tag edit.
- If nothing was found, the dialog says so and that only tags already used in the library are looked for.

Nothing is saved before **Add tags**, and nothing is ever tagged by itself.

## What counts as a match

- **Only tags that the library already uses.** No new tags are made up from names.
- **Whole words.** A name is split at spaces, `_`, `-`, `.`, brackets and other signs, between `dragonHead`-style words, and between letters and digits. `pla` is found in `dragon_PLA.stl`, `DragonPLA.stl` and `pla2.stl`, but not in `plate.stl`. Upper and lower case don't matter, and accented letters match in both Unicode forms.
- **The part after the colon is compared**, so `material:pla` is found as `pla`. The word `material` is not needed. A plain tag such as `favorite` is compared as a whole.
- **Tags of several words** match with any sign between them, or none: `desk clamp` is found in `desk-clamp_v2.stl`, `DeskClamp.stl` and `deskclamp.stl`.
- **A plus sign at the end of a word belongs to it**, so `pla` and `pla+` stay two different tags.
- **The longer of two tags in one group wins**: `desk_clamp.stl` gets `households:desk clamp`, and `households:desk` is not offered.
- **The extension of a file is not looked at.** Otherwise a tag `stl` would match every model.
- **Only the item's own name**, not the folders above it, and not its notes.
- A tag that the item already has is not listed for it.

## What is ticked at the start

Everything that was found, except:

| Case | Example | Why |
|---|---|---|
| The item already has another tag of the same group | `status:todo` on `lamp_printed.stl` | The two may contradict each other. The item says "has status:todo" |
| The name holds two tags of the same group | `pla_petg_test.stl` | Only the user knows whether both are right |
| The same word belongs to several groups | `color:silver` and `material:silver` | It can't be told which one is meant |
| The tag is only a number or a single letter | `size:100`, `grade:a` | They often stand in names for other reasons |

These are still shown and can be ticked. A tag with some of its items ticked shows a half-filled box.

## Decisions

| Question | Recommendation | Why |
|---|---|---|
| New tags from words that occur often in names | No | Names are full of words such as `final`, `v2` and `part`. It would fill the tag list with noise. In a library without tags the feature therefore finds nothing until the first ones exist |
| Folders | Allowed. The folder itself gets the tag from its own name, not the files in it | As everywhere else in the app |
| Items that can't be changed (Missing, or a metadata problem) | Left out and counted in the dialog | Cmd+A often catches one of them, and it shouldn't stop the other 79 |
| Replacing a tag, for example `status:todo` by `status:printed` | No, tags are only added | A name can be out of date |
| Doing it while files are added | Later, if it proves useful | The dialog for adding would get a second list |
| Usage event | None | Names and tags are never counted, and Undo and similar edits have none either |

## Approaches

1. **All in the page, saved with the existing `change_tags` command.** It already takes different tags for each item, checks everything before the first write, and writes each tag file once. No native code. **Selected.**
2. **Group the items by tag and call the existing bulk edit once per tag.** Also without native code, but it writes the same tag file several times, and one Undo would no longer cover everything.
3. **Match in Rust.** Faster in theory, but it would need a second copy of the rules, and the page already has all names and tags.

## Rules

- The list of tags and items is worked out again whenever the list of items changes, also after a stop halfway. What the user ticked or unticked stays.
- Tags are compared and saved in the normal form of every tag edit: trimmed and in lower case.
- If a tag file can't be written, the tags saved so far stay. The dialog remains open with "Added tags to 30 of 52 items" and the reason. Trying again adds only what is left, and one Undo covers both.
- If metadata was changed outside the app, the list is read again once, the numbers are updated, and the user confirms again.
- The tags added count as recently used ones in the tag boxes.
- If the items leave the list, for example in **Untagged**, the next one is selected, as after other tag edits.
- While the dialog is open, background refresh, cleanup and updates wait. Escape closes it.

## Changes

- `src/nameTags.ts`: splits names, finds tags, decides what is ticked, and builds the changes. Pure, with its own tests.
- `src/components/NameTagsDialog.tsx`: the dialog.
- `src/useLibrary.ts`: `changeTags` can tell the caller which rows it saved, for Undo after a stop halfway.
- `src/App.tsx`: the menu entry, the button in the bar, and saving with the existing Undo.
- Docs: README, backlog, manual test plan, progress log, CLAUDE.md.
- No native code, no new command, no new file, and no change to the tag files, the CSP or the capabilities.

## Tests

- Matching: every example above, names in Vietnamese and Japanese, both Unicode forms, a name that is only an extension, and a file without one.
- What is ticked at the start, for each row of the table.
- The dialog: a tag and single items switched off and on, the half-filled box, nothing found, left-out items, a stop halfway and the second try, metadata changed outside, and Undo.
- Speed: 10,000 items and 500 tags in well under a second.
- In the real app on macOS with a throwaway library: one item, several folders, everything in **Untagged**, then Undo. On Windows once the app can be tested there again.

## Risks

- **Wrong matches.** `not_printed.stl` contains the word `printed`, and a name can be out of date. That is why the dialog shows every item first and Undo takes everything back.
- **Languages written without spaces**, such as Japanese, have no word borders. Tags are only found there when a sign or another script stands beside them.

## Left out

- Other forms of a word, such as `dragons` for `dragon`, and own rules such as "`prt` means `status:printed`".
- Tags from folder names for the files inside.
- Doing it automatically for new files.

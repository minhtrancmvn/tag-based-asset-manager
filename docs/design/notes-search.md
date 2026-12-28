# Searching in notes

Status: approved by the owner and built on 2026-12-28 on `feature/notes-search`. The app test on one Mac passed for what was run; the app was not run on Windows. See SEARCH-04 in the [manual test plan](../manual-test-plan.md).

## Problem

An item can hold notes: how it was printed, where it came from, what went wrong. The search box looks at names only, so a note can be read only by somebody who already knows which item it belongs to.

## What the user sees

- The search box says **Search names and notes**. Typing finds an item when every word is in its name or in its notes. `dragon petg` finds `Flexi Dragon.3mf` whose notes say "PETG, no supports".
- An item found through its notes shows the place in the notes, with the found word in bold: "… printed in **PETG**, no supports …". On a card this line stands where the type and size are; in the List it stands in grey after the name.
- An item whose name already holds every word looks as it does today.
- Tags, excluded tags, Kind, Untagged, Needs attention and Subfolders too work together with the text as before.
- Saved searches with text look in notes, too.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Always search notes, or a switch | Always | One box that finds things is easiest to understand, and the line from the notes explains each extra result. A switch would be one more control in a full bar |
| Must all words be in the same place | No, each word may be in the name or in the notes | One remembers a bit of both |
| Items found by name first | No | The list keeps the order the user chose |
| Saved searches | They find more than before | A second kind of saved text would need a new format, and older versions of the app could not read it |
| Usage event | None new | A search is already counted, without its text |

## Approaches

1. **Search the notes the page already has.** Each scanned row carries its notes, so only the comparison changes. **Selected.**
2. **A special word in the box, such as `note:petg`.** Nobody finds it without reading about it, and tags are written with a colon, too.
3. **A switch "Names / Names and notes".** Can be added later if the extra results disturb.

## Rules

- **Comparing.** As for names: capitals don't matter, both ways of storing "é" are equal, and a word may be part of a longer one. Folder paths still don't count.
- **The line from the notes.** It shows the first place of the first word that is missing in the name, on one line, with line breaks turned into spaces. It is plain text, never HTML. If the folder line is shown as well, both are shown on a card; in the List the notes come before the folder. The List has little room beside the name, so there the line starts with the found word; the app test showed the word cut off otherwise.
- **Row and card sizes** stay the same, so scrolling is not affected.
- **Screen readers** read the line as "Notes:" and the text.
- **Editing.** Unsaved notes are not searched. When saved notes no longer match, the item leaves the results, as with tags.
- **Folders.** A folder's own notes are found; the items inside it don't inherit them.
- **Items whose tag file can't be read** are found by name only, because their notes are unknown.
- **Old saved searches with a folder path.** The app offers to shorten saved text that holds `/` or `\`, because a name can't hold it. Notes can, as in `0.2/0.4` or a web address. The offer therefore appears only when such a search text finds nothing in the names and notes of the whole library.
- **Quote marks** typed in the box are dropped, as today.

## Speed

Measured with made-up rows in the JavaScript engine that the Mac app uses, outside the app. Each time is for one key press with two words.

| Items | Notes | Time |
|---|---|---|
| 10,000 | one in ten, 300 characters | 1 ms |
| 50,000 | one in ten, 300 characters | 4 ms |
| 50,000 | all, 500 characters | 26 ms |
| 100,000 | all, 500 characters | 51 ms |
| 1,000 | all, 64 KiB, the longest allowed | 42 ms |

Keeping the prepared text between key presses would bring the last three to 2 to 9 ms, but it needs more memory for a case that is unlikely. It is left out.

## Changes

- `src/catalog.ts`: `matchesAsset` compares notes, too; a new function returns the line from the notes, or nothing when the name holds every word.
- `src/App.tsx`: the texts of the box, the line in the List, the condition for the path offer.
- `src/components/NotesLine.tsx` (new), `AssetCard.tsx`, `CardGrid.tsx`, `src/App.css`: the line on the card.
- `src/savedSearches.ts`, `src/components/SavedSearchDialog.tsx`: "Name" becomes "Text" in the summaries.
- README, manual test plan, progress log, `CLAUDE.md`.
- No Rust code, no new command, and no change to tag files, settings, the content security policy or the capabilities.

## Tests

- Words only in the name, only in the notes, one in each, and in neither; capitals; both forms of "é"; notes with line breaks; no notes; a tag filter together with a word from the notes.
- The line: the place at the start, in the middle and at the end of long notes; none when the name holds every word; notes that look like HTML are shown as text.
- The line in List and Cards, also together with the folder; row and card heights unchanged.
- Saving notes adds the item to the results or takes it out.
- The path offer: shown for an old path that finds nothing, not shown for `0.2/0.4` that is in some notes.
- In the real app on macOS and Windows: a throwaway library with notes on files and folders, and one of 50,000 items while typing.

## Risks

- Short words find more than before, because long notes hold many of them. The line from the notes shows why an item is there, and a further word narrows the search.
- A saved search with text can show more items than it did.

## Left out

- Searching in tags by typing, in folder paths or in the contents of files.
- Searching for an exact phrase.
- Marking the found word in the details panel.
- Showing only items that have notes.

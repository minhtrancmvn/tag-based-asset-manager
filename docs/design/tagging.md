# Tagging with fewer steps

Status: built on 2027-01-02 on `feature/tagging-improvements`. The owner gave time for improvements that stay with what the app is for, and left the choice open; the design was not approved beforehand. Tried in the app on one Mac, except dropping on a tag; not on Windows. See TAGGING-01 to TAGGING-06 in the [manual test plan](../manual-test-plan.md).

## Problem

- The tag boxes suggested only tags of the open folder. In a new folder nothing was suggested, so the same tag got typed in two ways.
- Before anything was typed, nothing was offered, although most items in a row get the same few tags.
- Tagging from the keyboard was not possible without going through the row menu.
- After an item was tagged in **Untagged**, it left the list and the selection was lost, so the next one had to be found again.
- The dialog for several items didn't say which tags they have. A tag had to be known and typed to be removed, and text that was not confirmed with Enter was dropped without a word.
- A wrong tag could be renamed everywhere but not removed everywhere.
- There was no way to find items that still lack a kind of tag, for example everything without a `status:` tag.
- With dozens of tags, the sidebar list could only be scrolled.
- With a filter on, the numbers beside the tags still counted everything, so a second tag could lead to an empty list.

## What the user sees

- **Suggestions** come from the whole library. A click in the empty box, or the down arrow, offers the tags added most recently, then the most used ones.
- **Cmd+T** (Ctrl+T on Windows) opens the tags of the focused item, or the dialog for all selected ones.
- When tagged items leave the list, the next item is selected and has the focus. Cmd+T, a tag, Enter and Escape go through **Untagged** item by item.
- **The dialog for several items** lists the tags they have now and on how many, with **Add to all** and **Remove**. Typed text counts without Enter. The box for removing suggests only tags the items have.
- **Dropping items on a tag** in the sidebar adds it at once, with Undo below the list. A tag that all of them have is no target.
- **Remove tag … from all items…** in a tag's right-click menu takes it off the whole library after a question, with Undo.
- **Remove all … tags from all items…** in the right-click menu of a tag group does the same for every tag of the group. The question names the tags. Added on 2027-01-02 on `feature/tag-colors`.
- **Copy tags** in the right-click menu of an item (Shift+Cmd+C, Ctrl+Shift+C on Windows) and **Paste tags** on other items (Shift+Cmd+V, Ctrl+Shift+V). Pasting adds: every item keeps its own tags, and Undo takes back only what was added. The tags are kept in the app until it is closed, in any library, and the system's clipboard is not touched. Added on 2027-01-02 on `feature/tag-colors`.
- **List items with no … tag**, and **with any**, in the right-click menu of a tag group. The group then has a row **any tag**, checked or struck through; a click turns it round, the menu stops it.
- **Tags that match the search.** Typing in the search box looks in names and notes, but a user may well mean a tag. From two characters on, a line above the list shows up to six tags that contain the text, with the number of items. A click makes the tag a filter in place of the text; of several words only the last one is replaced if the whole text is in no tag, so `gear petg` becomes the tag `petg` with the text `gear`. Added on 2027-01-02 on `feature/tag-colors`. It is a line and not a list over the page, because that would cover the first results.
- **Find a tag** above the list from 12 tags on. Enter filters by the only match, Escape clears the text. Matches in closed groups are shown too.
- **The numbers beside tags and groups** follow the search, the tags and the kind that are set: each says how many items stay when that tag is added. Tags that none of the found items have stay in the list, paler, and can still be clicked.

## Rules

- A query tag that ends with a colon and has nothing behind it, such as `status:`, stands for any tag that starts with it; `-status:` for none. It is an ordinary tag token otherwise, so saved searches hold it, and renaming the group rewrites it. Older versions read it as an exact tag and find nothing. The plain tag `status` is not in the group.
- Recent tags are kept in memory until the library changes or the app closes, at most eight. Tags entered while adding files and tags brought back by Undo don't count.
- The plain tag `status` is not in the group `status:` and stays when the group is removed. A pin on the group stays, too, and shows nothing until the group is back.
- Removing everywhere uses `bulk_edit_tags` on the rows of now, so it is checked and written like every other tag edit. Missing items and items with a metadata problem keep the tag and are counted in the dialog. Saved searches are named, not changed. A filter on the tag is turned off; Undo doesn't turn it on again.
- The numbers don't follow with **Any tag**, where a further tag adds items, nor the views (**Untagged**, **Needs attention**), because a click on a tag leaves them. An excluded tag keeps the number of items it hides.
- A drop on a tag needs no question, unlike a move: no file is touched, and Undo is beside it. Items that can't be moved can still be tagged, except missing ones and ones with a metadata problem.
- No native code, no new command, no new file, and no new usage event.

## Left out

- Tags that follow from others. Colors for tags followed in [tag-colors.md](tag-colors.md), tags from file names in [tags-from-names.md](tags-from-names.md).
- Undo for several steps.

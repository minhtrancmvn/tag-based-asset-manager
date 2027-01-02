# Tag with the number keys

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Going through a hundred new models means the same few decisions again and again: printed, to print, failed. Each took Cmd+T, some letters, Enter and Esc. And to decide, the picture has to be seen large, where tags could not be changed at all.

## What the user sees

- The right-click menu of a tag in the sidebar has a row **Key** with the numbers 1 to 9. The chosen one appears beside the tag.
- Pressing it adds the tag to the selected items, or to the item with the focus. When all of them have the tag already, it takes it off.
- The preview window shows the file's tags. Those with a key are buttons. The keys work there as well, and the picture stays.
- A file that leaves the list because of its new tag, as in **Untagged**, stays open. The right arrow goes to the one after it.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Digits also jump to names | A digit with a tag tags; within a second of other letters it is part of a name | `3d` can still be typed, and without keys nothing changed |
| Press again | Takes the tag off when all items have it | A wrong key is corrected by the same key |
| One tag per group | Holds here too | `status:printed` on key 1 replaces `status:to-print` |
| Question before tagging many items | No | The line below the list offers Undo, as for pasted tags |
| Two tags on one key | The later one takes it over; the button says so before | One key, one meaning |
| JSON backup | Without the keys | They belong to the hands at this keyboard |

## How it works

The choice is kept like tag colors, in `tag-keys.json` in the app's data folder, and follows a renamed tag or group. Adding goes through the same function as dropping items on a tag.

## Left out

Other keys, several tags on one key, and keys in the backup.

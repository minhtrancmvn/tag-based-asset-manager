# Suggested tags

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Much of what a tag says is already there: in the name, in the name of the folder, in the sliced file, or on the files beside it. Typing it again is the slow part of tagging.

## What the user sees

Below the tags of the selected item stand up to four dashed tags with a plus sign. Pointing at one says where it comes from, for example "on 5 of 7 other files here". One click adds it. The preview window shows the same.

The window for adding and unpacking files has them too, below **Tags for the new items**: from the name when it is one file, from the folder's names, and from what is in that folder already. They change with the tags chosen so far.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Add them without asking | No | A wrong tag that nobody added is worse than a missing one |
| Which tags | Only ones that the library already uses | The same rule as for **Tags from names…**; new words would fill the sidebar |
| Order | Name, the file itself, files that belong to it, folder names, neighbors | From what is surely about this item to what is only likely |
| Groups | One suggestion of each group, none of a group the item has a tag of | An item tagged `material:pla` is not waiting for `material:petg` |
| Neighbors | At least two and at least half of the other files in the folder, not at the top of the library | Everything lies side by side there |
| Reading files for it | No | The filament is used when the preview has read it anyway |
| Hiding a suggestion | Not possible | Four small outlines do no harm, and a tag of the group makes the rest go away |

# Find similar tags

Status: built on `feature/tag-colors` on 2027-01-02 in free time the owner gave; the choices below are the builder's and wait for the owner's review.

## Problem

Over time the same tag gets written in two ways: `petg` and `pet-g`, `toy` and `toys`, `printed` and `prined`, `status:printed` and plain `printed`. A filter on one of them then misses the items with the other. The rename can already merge two tags, but the user has to notice them first, in a list that can be long.

## What the user sees

**Find similar tags**, a button beside the heading **Tags** in the sidebar, opens a list of pairs with the number of items of each and the reason. **Keep this** beside a tag opens the rename of the other one, with the new name filled in. From there everything is as always: the preview, the confirmation, saved searches that follow, and Undo. Closing it goes back to the list. **Not the same** takes a pair off the list until the app is closed.

## What counts as similar

Tags are compared inside the same group, by the part after the first colon; upper and lower case never count.

1. Only spaces, hyphens, underscores or accents differ.
2. Singular and plural, by the English endings.
3. One letter is wrong, missing, extra or swapped with the next. Only from five letters on, never a digit (`v1` and `v2`), and only if one of the two is rare: at most two items, or a fifth of the other. `printed` and `painted` in regular use are both meant.
4. A plain tag and the same one in a group.

Two groups whose names are similar by the same rules are one pair, and merging them renames the whole group. The same value in two different groups is not listed, because it is usually meant (`room:office`, `job:office`).

Above 2,000 tags only the first rule is used, because every tag is compared with every other one.

## Rules

- The whole library counts, not only the open folder.
- It is worked out on the page from the list, only while the dialog is open. Nothing is read or written. No native code and no usage event.
- Nothing is merged without the rename's own confirmation, and there is no "merge all": a wrong merge can't be told apart afterwards.

## Left out

Remembering **Not the same** after a restart, similar words with the same meaning, plural forms of other languages.

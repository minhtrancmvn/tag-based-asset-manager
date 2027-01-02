# The tags of several selected items

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

With several items selected, the details panel only showed the one selected last. Which tags the others have had to be read row by row, and every change needed the window for editing tags in bulk, which doesn't show what is there either.

## What the user sees

At the top of the panel: how many items are selected, how large they are, and their tags. A tag that all of them have is filled. One that only some have is outlined and shows how many; **+** gives it to the others, **×** takes it off those that have it. A box adds any other tag to all. What the panel showed before, the item selected last, follows below.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| A question before the change | No | Number keys, pasted tags and dropping on a tag work without one, too. The line below the list says what was done and offers Undo |
| Which items are written | Only those that lack the tag, or have it | Nothing changes for the others, so Undo leaves them alone |
| Items whose tags can't be changed now | Left out, and the panel says how many | One missing file should not stop the others |
| Many tags | The first 15, the rest on request | The preview below should stay in reach |
| The window for tags in bulk | Stays | It changes several tags in one go, after a look at all of them |

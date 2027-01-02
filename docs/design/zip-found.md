# A found ZIP file opens where the search found something

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

The search can find a ZIP file by what is in it. But the preview then showed the ZIP with all its folders closed, and the file that was searched for had to be looked for again by hand.

## What the user sees

The folders down to each found file are open, the files are marked, and the first of them is in view. The line above the list says how many there are.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Which words count | Those that neither the ZIP's name nor its notes have | These are the ones it was found by in its contents. Otherwise every ZIP named after a dragon would mark every dragon in it |
| A word in a folder's name | The folder is marked, not every file in it | The folder is what was found |
| Folders opened by hand | Stay open when the search changes | They were opened for a reason |
| Without a search | As before | |

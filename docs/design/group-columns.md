# A tag group as a column

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Tags with a prefix work like fields: each model has a status, a material, maybe a size. But the list shows all tags of an item in one cell, in alphabetical order, so neither "what is the status of these" nor "first what is still to print" can be seen at a glance.

## What the user sees

- **Show as column** in the right-click menu of a tag group's heading in the sidebar. The list gets a column with the group's name and only the part after the colon in it.
- A click on its heading sorts by it, as with the other columns. The sort menu of the cards has it too.
- The menu that shows and hides columns lists these as well.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Items without a value | Last, whichever way it is sorted | One sorts by status to work with those that have one; the others are in **List items with no status tag** |
| Several values | All, separated by commas, sorted by the first | The list shows what is there |
| Folders | Stay first | As with every other order |
| How many | 4 | More make every column too narrow to read |
| Editing in the column | No | The tags cell beside it does that, and number keys are faster |
| Remembered | For each library on this computer | Groups differ between libraries |

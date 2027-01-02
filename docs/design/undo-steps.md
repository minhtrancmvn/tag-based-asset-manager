# Several steps of Undo for tags and notes

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand. The approved design for moves said that only the latest one can be undone, because a key press could otherwise move files the user no longer has in mind. That stays so.

## Problem

Tagging is done in many small steps, and since tags can be set with a number key a wrong one is quickly made. But Undo only knew the very last change. Who noticed a slip two items later had to find it and repair it by hand.

## What the user sees

After Undo, the line below the list says what was undone and, when there is one, the edit before it: "Undone: added pla to a.stl. Before that: Added flexi to a.stl". **Undo** and Cmd/Ctrl+Z take that one back next.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Which changes | Tag edits and notes edits. Each of them is checked against the items of now, and changes no file | A rename, move or Delete found again after several other steps would surprise |
| A rename, move or Delete in between | Can be undone while it is the latest, and the edits before it are offered afterwards. Below a newer change it ends the history | The steps have to go back in order: the older edits belong to the old names |
| A change that can't be undone | Ends the history | The same |
| A tag rename | Its own undo first, then the older edits. Without one, the history ends | The older edits know only the old tag |
| How many | 20 | Enough for a slip, and nobody remembers more |
| How long | Until the library is changed, the line is closed or the app ends | As before |
| Redo | No | Nobody asked, and adding the tag again is one key |

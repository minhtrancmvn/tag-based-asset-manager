# Pictures beside the names in the list

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

The list shows tags, columns and many items at once; the cards show what a model looks like. Who sorts through files named `part_07_final.stl` needs both.

## What the user sees

**Pictures beside names** in the menu that chooses the list's columns. Each file that has a picture on its card shows it small in front of its name. Everything else keeps its icon in the same space.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| On from the start | No | A picture is drawn from the file, and drawing those of a whole folder reads each of them once. The list was quick without that, also on a network drive |
| Height of a row | Stays 40 pixels | Everything that counts rows, such as scrolling to an item, stays the same, and as many items fit as before |
| Where the pictures come from | The store of the cards, which also keeps them on disk | Each picture is drawn once for both |
| Folders | Keep their icon | Four pictures in this size say nothing |
| Remembered | With the layout, for all libraries | Like the columns |

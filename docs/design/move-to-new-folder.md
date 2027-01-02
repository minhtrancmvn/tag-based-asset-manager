# Move to a new folder

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Downloaded models often arrive as loose files: `wing_left.stl`, `wing_right.stl`, `wing_photo.jpg`. Collecting them in one folder took a new folder, a typed name, going back, selecting and moving.

## What the user sees

**Move to a new folder…** in the row menu, for one item or for a selection. It opens the known Move dialog with the row for a new folder already open. The name is filled in from what the names of the items share and is marked, so typing replaces it. Enter makes the folder and chooses it, Enter again moves the items.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| A dialog of its own | No, the Move dialog | The place, subtitles, another library and every message are there already |
| One step instead of two | No | If the move fails, it stays clear that the folder exists. Two times Enter is quick enough |
| The name | The common start of the names up to a whole word, at least three characters, without trailing separators; a number is added when it is taken | `wing_left` and `wing_lower` give `wing`, not `wing_l` |
| Nothing in common | `New folder`, as everywhere | A guess would be wrong |
| Undo | Undoes the move and leaves the folder | As after every move into a folder made in the dialog |

# Volume and weight of a model

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Is half a spool enough for this one? Of two vases, which takes more plastic? The size of the box around a model doesn't say that, and opening a slicer for a first guess is slow.

## What the user sees

Below the 3D view, after the size and the number of triangles: `29 cm³ · 36 g in solid PLA`. A tooltip says that a print with walls and infill takes less and that supports come on top.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| A surface with holes | Nothing is shown | It has no inside, and a number would be made up |
| Overlapping bodies | Counted twice | Working that out needs a slicer |
| Estimate for usual walls and infill | No | It depends on the settings of each print; a sliced file says it exactly, and that is shown |
| Which plastic | PLA, 1.24 g/cm³ | The most common one; others differ by less than a fifth |

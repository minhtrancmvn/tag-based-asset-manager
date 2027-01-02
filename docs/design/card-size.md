# Card size

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Cards had one size. Looking for a model among hundreds wants many small ones, telling two variants apart wants large ones.

## What the user sees

Two buttons above the cards make them smaller and larger, in four sizes. The second is the size from before. The choice is remembered for all libraries.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Steps or a slider | Four steps | Columns only change in steps anyway |
| The pictures | The same 400 by 300 pixels for every size | Kept pictures stay valid, and a list of large cards doesn't read every file again. The largest cards look a little soft on fine screens |
| The place in the list | The first card of the top row stays on top | Otherwise the change would jump to other items |

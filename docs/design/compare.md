# Compare two files

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

`bracket.stl` and `bracket-v2.stl`: which one is the right one? **Find duplicates** only knows files that are exactly the same. To tell two versions apart one had to look at them one after the other and remember.

## What the user sees

With two files selected, **Compare…** stands in the bar above the list and in the row menu. A window shows both previews side by side. Two 3D models have the same scale, so the larger one looks larger, and turning one turns the other. Below each stand the date, the size, the tags and the notes; what only one has is marked.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| How many | Exactly two | Three previews are too small to judge |
| Which files | All that have a preview, also of different kinds | A model and its picture is a sensible pair |
| Scale | The same for both, set by the larger model | A size of its own for each would hide the most common difference |
| Reading | One after the other | A new request for a model stops the one before |
| Deleting | The usual question follows | Nothing is deleted from this window alone |
| Keys | None of its own | The button is in sight when two files are selected |

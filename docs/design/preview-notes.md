# Notes in the preview window

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Notes say what the picture can't: print settings, the scale that worked, where a file is from. Somebody who steps through files with the arrow keys in the preview window didn't see them.

## What the user sees

A file's notes stand between its tags and the preview. Long notes scroll in their own small area, so the preview keeps its place. A web address in them asks before it opens, as in the details panel.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Above or below the preview | Above | A 3D view fills the window, and nobody would scroll for notes they don't know of |
| Writing them here | No | A half-written note needs one place that guards it, and that is the details panel |

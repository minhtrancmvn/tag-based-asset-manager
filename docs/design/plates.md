# The plates of a sliced project

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

A project of a large print has many plates. The panel showed the print time of all together and one picture, so what is on which plate, and what is still to print, was only visible in the slicer.

## What the user sees

Below the facts of a 3MF with two or more plates: each plate with its picture, its number and name, and how long it prints and how much filament it takes. A plate that was not sliced says how many objects stand on it.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| One plate | No list | It would repeat the picture and the facts above it |
| Where from | Only what the slicer stored | Working it out from the shapes would be a guess |
| Opening a plate | Not possible | The app shows files and leaves printing to the slicer |

## Tried with

A project of Bambu Studio's own folder, changed by hand so that it has three plates, because no real project with several plates was at hand.

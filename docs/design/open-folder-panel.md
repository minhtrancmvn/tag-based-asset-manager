# The open folder in the details panel

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Right after the start and after every change of folder nothing is selected, and the details panel stood there empty. What is in a folder was only shown after selecting it in the folder above.

## What the user sees

While nothing is selected, the panel shows the open folder: its name, its tags and notes, and under **Inside** the number of files by type, what has no tag, and the tags used most. A click on any of them filters the list. In the library folder it sums up the whole library.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Actions such as Delete for the open folder | None | It is easy to take the open folder for a selected file |
| Numbers while a filter is on | Those of the whole folder | They are the way to another filter |
| An empty folder | The plain hint as before | There is nothing to sum up |

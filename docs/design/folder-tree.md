# Folder tree

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Getting from one folder to another far away meant going up and down again, and a file could only be dragged to folders in sight. Favorites help for a few folders, not for all.

## What the user sees

A line **Folders** in the sidebar below the favorites. Unfolded it shows the library's folders as a tree. The open folder is marked, and the way to it unfolds by itself.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| At the start | Folded, then as it was left | The tags are what the sidebar is for, and a tree takes their room |
| Height | At most 280 points, with its own scrolling | Hundreds of folders must not push the tags away |
| Files in the tree | No | The list shows them, with tags |
| A click on a folder | Opens it. The arrow in front only unfolds | As in Finder and File Explorer |
| A click on the open folder | Takes the filters off | Otherwise it would do nothing |
| Right-click | The same menu as in the list | Nothing new to learn |
| Keys | Arrows, Home, End, Enter, Space, Shift+F10 | The usual ones for a tree |
| Order | By name, numbers by their value | "Part 9" before "Part 10" |
| Which folders are unfolded | Forgotten when the app closes | The way to the last folder unfolds by itself |

# What is in a folder, and tagging all its files

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Libraries of models are sorted into folders long before they get tags. The folder "Dragons" already says what its files are, but to put that into a tag, every subfolder had to be opened or the list searched and everything selected. And a selected folder showed little more than its size: not what is in it, nor whether its files still lack tags.

## What the user sees

- **Inside** in the details panel of a folder: number of files and folders, files by type, items without a tag, the ten tags used most. Each opens the folder with that filter on.
- **Edit tags of 34 files inside…** in the right-click menu of one or more folders. It opens the usual dialog for several items, with Undo afterwards.
- A box in **Tags from names**: also look in the names of the folders they are in.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Should tags of a folder count for its files | No | The metadata format says so, and a file that is moved would silently lose them |
| Does the folder get the tag too | No | It has its own entry in the menu, and a folder counted as a model is a nuisance in searches |
| Folder names in Tags from names | Off until ticked | Folders are often named loosely, such as "Printed or not yet" |
| Name and folder disagree within a group | The name wins, then the nearest folder | The closer label was given to this item |
| A click when only the open folder is searched | Turns **Subfolders too** on | The number would otherwise not match the list |

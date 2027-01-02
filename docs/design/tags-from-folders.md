# Tag files by the name of their folder

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Who starts with this app usually has folders already: `Toys`, `Household`, `Tools`. The sorting is there, but as folders, and nothing in the tag filters knows about it. Today each folder has to be opened in turn with **Edit tags of files inside…** and its name typed again. **Tags from names…** can look at folder names too, but only finds tags that exist already.

## What the user sees

The row menu of a folder, or of a selection with folders in it, has **Tag files by folder name…**. The window asks for the tag group, such as `category`, and lists the folders, each with the tag its files get and how many files that are. Every name can be changed; an emptied one leaves the folder out. A box switches to the folders inside the chosen ones. **Add tags** saves, and one Undo takes all of it back.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Files further down | They belong to the folder too | `Toys/Trains/loco.stl` is a toy |
| A chosen folder inside another chosen one | Its files get only its own tag | The nearer name says more |
| A file that has a tag of the group | It keeps it and gets nothing | A tag given by hand knows more than a folder; it also makes a second run harmless |
| Spelling | A tag of the library that means the same is used: `desk clamp` for the folder `Desk-Clamp` | Otherwise there would be two tags for one thing |
| Which group is filled in | The one whose tags fit the most of the folder names, or none | Nobody should have to find out which one it was last time |
| The folders themselves | Get no tag | Tags of folders and of files are separate in this app, and the list is about files |
| Without a group | The tag is just the name | Plain tags are fine too |

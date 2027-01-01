# Folders that are copies as a whole

Status: built on 2027-01-02 on `feature/zip-and-folders`. It builds on [find-duplicates.md](find-duplicates.md), which left this out. The owner left the choice and the details open, so the decisions below were not approved beforehand.

## Problem

When a whole project folder was copied, **Find duplicates** lists each of its files as a group of its own. Nobody sees that it is one folder, and each group has to be decided separately.

## What the user sees

- Above the groups, a list of folders with the same contents: "2 folders with the same 12 files, 48.0 MB each", the largest first.
- **Keep only this one** chooses the files of the other folders for deleting. Choosing another folder turns the choice around. Nothing is chosen at the start.
- **Show** closes the dialog and shows the folder in the list.

## Rules

- Folders are the same when they hold the same names, subfolders included, and each file is a copy of the other. The folders' own names don't matter.
- A file that was not compared, for example because it is only in the cloud, makes its folders count as different.
- Folders inside folders that are already named are left out. One that also is somewhere else is still named.
- The choice is for files, not folders. Everything that protects a Delete from this dialog stays as it is: one copy of each file stays and is checked right before, and tags that only the deleted copies have go to it. A folder can hold files that the app doesn't show, so the app never deletes one here. The folders themselves stay, with any empty files, and can be deleted from the list.

## How it works

Page only: `folderCopies` in `src/duplicates.ts` works it out from the groups and the rows, without reading a file. `chooseOtherFolders` makes the choice.

## Left out

Folders that are only partly the same, deleting the folders in the same step, and copies of one chosen folder.

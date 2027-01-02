# Go to a folder, file, tag or saved search by typing

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Getting to a folder three levels down takes three double-clicks and some scrolling, and a tag in a long sidebar takes looking. The search box finds the items, but it filters the list: it doesn't take you to a place, and its filter has to be cleared afterwards.

## What the user sees

**Cmd+K** or **Ctrl+K**, or **Go to…** below the views in the sidebar, opens a small window with one box. While you type, it lists what fits: folders, tags, saved searches and files, each with where it is. The arrow keys choose, Enter opens, Escape closes.

- A folder opens without filters.
- A file opens its folder with the file selected.
- A tag lists everything in the library that has it.
- A saved search is loaded.

Before anything is typed, the last eight places are there, the latest first: folders that were opened, files opened with their program, and what was chosen in this window. Below them come the favorite folders and the saved searches.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Order | The whole name, then its start, then whole words in it, then parts of words, then names where the other words are in the folders above. Folders before tags, saved searches and files | The place someone means is usually called what they type |
| Words that are only in the folders above | Count only together with one in the name | A folder's name would otherwise bring everything in it |
| Notes and the contents of ZIP files | Not looked through | That is what the search is for. This window is about names |
| How many | 50 | Who doesn't see it types one more letter |
| Missing items | Left out | There is nothing to open |
| The last places | Kept until the app closes or the library changes, never on the drive | They help within one sitting, and a list of opened files is nothing to leave behind |
| Files only looked at in the preview | Not among the last places | Stepping through a folder with the arrow keys would push everything else out |
| A typed path such as `dragon/wing` | Its words, in any order | The slash is not worth a different rule |
| Typing errors | Not guessed | The list would hold things nobody asked for |

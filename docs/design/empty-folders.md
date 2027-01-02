# Find empty folders

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Moving files around, unpacking ZIP files and deleting duplicates leaves folders behind that hold nothing. In a large library nobody finds them by hand, and every one has to be opened to be sure.

## What the user sees

**Find empty folders** stands below **Find duplicates** in the sidebar. It lists folders without a file at any depth. One that holds only other empty folders is listed once and says how many are in it. All are chosen except those with tags or notes. **Delete…** opens the usual question, and Undo brings them back.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Folders that hold only empty folders | Empty | Nothing in them would be missed |
| Folders with something the scan left out | Not listed | A link or an unreadable folder may matter to somebody |
| Folders with a Missing entry | Not listed | The file may come back, and its tags are kept there |
| Folders with tags or notes | Listed, not chosen | Somebody meant to keep them |
| `.DS_Store`, `Thumbs.db`, `._` files | Don't count | The system makes them by itself |

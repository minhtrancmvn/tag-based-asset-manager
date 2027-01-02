# Numbers beside saved searches

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

A saved search such as "to print" or "untagged models" is a list of work. To see whether anything was left, it had to be opened. And once open, nothing in the sidebar said which one it was.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| What the number counts | What the list would show after a click: the open folder, and what is below it unless that is switched off | A number that differs from the list after the click is wrong, whatever it counts |
| The one in use | Marked, like a tag that is on | The filters can come from a saved search or be put together by hand; equal is equal |
| Second click | Clears all filters | The same as a click on a tag |
| A search without filters | Counts the open folder | That is what the list shows then |

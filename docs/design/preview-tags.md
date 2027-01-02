# Typing tags in the preview window

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

What a model is can often only be seen in the large preview. The window offered the number keys, which need a tag chosen for each key beforehand. For any other tag the window had to be closed, the tag typed in the list and the window opened again.

## What the user sees

Above the file, after the tags with a number key, stands the same box for tags as in the list, with the same suggestions. Cmd/Ctrl+T goes there. Enter adds the tag, Enter in the empty box shows the next file with the box still ready.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Enter in the empty box | Goes on to the next file | It meant nothing before, and the hands stay where they are |
| Escape | First closes the list of suggestions, then leaves the box and drops the typed text, then closes the window | The same order as in the list |
| The arrow keys left and right in the box | Move in the text | As in every text field. Outside the box they still show the previous and next file |
| A change that fails | The text stays, and a line says so | The reason stands above the list, as for the small box beside a card |
| Tags with a number key | Stay buttons and are not listed twice | The button already shows whether the file has the tag |

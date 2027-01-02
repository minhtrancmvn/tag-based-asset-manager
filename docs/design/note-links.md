# Web addresses in notes

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Notes are where the page of a downloaded model goes: who made it, under which license, which settings. The address was plain text. To open it, it had to be marked, copied and pasted into the browser.

## What the user sees

In the details panel, web addresses in the notes are underlined. A click asks "Open this address in your browser?" and shows the full address, as links in a PDF do. Cancel is chosen at first; Esc cancels too.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Ask before opening | Yes | Notes can come from someone else's tag files, and letters of another alphabet can imitate a known name. The question shows the real address |
| What counts as an address | Only what starts with `http://` or `https://` | `readme.md` or `v1.2` must not become links |
| The end of an address | Full stops, commas, quotes and a bracket that the address didn't open stay outside | So they are written in sentences |
| An address with a user name or password in it | Plain text | The rule for links in a PDF |
| Marking and copying the note | Works across links | Notes are copied often |

## How it works

`noteParts` splits the text; joined again, the parts are the note, unchanged. Opening goes through `open_web_link`, which checks the address once more. Nothing changes in tag files, permissions or the content rules of the page.

## Left out

Addresses without `http://` or `https://`, e-mail addresses, and links in the shortened notes of the list and the cards.

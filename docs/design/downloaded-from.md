# Where a file was downloaded from

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

Months after downloading a model, its page is needed again: for the license, the print settings or a newer version. Browsers note the address with the file, but hide it well: in Finder it is in the Info window, in Windows nowhere.

## What the user sees

- The file details have a line **Downloaded from** with the website, for example "printables.com". A click shows the full address and asks before it opens.
- **Add to notes** puts the address below the item's notes. It can be undone like every notes edit, and the button goes once the address is there.
- Files without such a note have no line.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Page or file | The page, if the browser noted one | The address of the file has often expired, and opening it only downloads the file again |
| Keep the address automatically | No, a button | Writing tag files only happens on request, and not everybody wants it there |
| Why keep it at all | The button says it | The note belongs to the file on this computer. Cloud services, memory cards and ZIP files drop it |
| Files from a ZIP | Get the note of the ZIP, on macOS too | Most models come as a ZIP. On Windows the mark already held it |
| Files only in the cloud | Shown if the note is there | Only the note is read, so nothing is downloaded |
| Other kinds of addresses | Left out | Only http and https can be opened |

## How it works

`file_source` resolves the row like dragging out and copying, then reads the attribute (`kMDItemWhereFroms`, a property list with the file and the page) or the stream `Zone.Identifier` (`HostUrl`, `ReferrerUrl`). `SourceDetail.tsx` asks when a file is selected or has changed.

## Left out

Searching or sorting by website, folders, and the date of the download.

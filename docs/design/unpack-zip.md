# Unpack ZIP files when adding them

Status: approved and built on 2027-01-01. It extends the **Add to library** dialog of [drag-in.md](drag-in.md), [add-files.md](add-files.md) and [paste-files.md](paste-files.md).

## Problem

Downloads from model sites often come as a ZIP. Added as it is, a ZIP is one closed item: no preview, no card picture, and the models inside can't be found or tagged. The user has to unpack it in Finder or File Explorer first, then add the folder, and has the unpacked files twice.

## Requirements

1. A ZIP added with **Add…**, by pasting or by dragging can be unpacked on the way into the library.
2. The user sees beforehand what will be added, under which name and how large it is, and can choose to add the ZIP itself instead.
3. Nothing outside the new item is written, whatever the ZIP says. Nothing in the library is replaced.
4. A failure, a stop or a crash leaves no half-unpacked folder.
5. The original ZIP is only read.
6. Files from the internet stay marked as such, so that macOS and Windows still warn before opening one.
7. A ZIP that can't be unpacked can still be added as a file.

## What the user sees

1. Add one or more items, at least one of them a ZIP. The dialog has a checkbox **Unpack ZIP files**, which is on.
2. The list shows the result: "Dragon · From Dragon.zip · Folder, 12 files, 48 MB". With the checkbox off it shows "Dragon.zip · 21 MB", as today. New names for taken ones follow the choice.
3. A ZIP that can't be unpacked stays in the list as a file, with the reason: "Added as a ZIP file, because it is protected with a password".
4. The line below says "The original stays where it is." The ZIP itself is not added when it is unpacked.
5. Progress, **Stop**, the selection afterwards and **Undo** work as for other items. Undo puts the unpacked folder in the Trash or Recycle Bin.

Without a ZIP among the items the dialog looks as it does today.

### What it becomes

| Content of the ZIP | Result |
|---|---|
| One folder, and nothing beside it | That folder, under its own name |
| One file, and nothing beside it | That file |
| Several items | A folder named like the ZIP, without `.zip` |

macOS does the same. Helper files that only a system needs (`__MACOSX`, `.DS_Store`, names starting with `._`, `Thumbs.db`, `desktop.ini`) are left out and don't count.

## Decisions to confirm

| Question | Recommendation | Reason |
|---|---|---|
| Is the checkbox on at first? | Yes, each time | Unpacked models are what the library is for. The list shows the result before anything is copied |
| One choice for all ZIPs, or one for each? | One for all | Mixed wishes are rare, and adding twice covers them |
| Keep the ZIP in the library too? | No | It would hold every file twice. The original stays where it was |
| ZIPs inside the ZIP | They stay ZIPs | Unpacking them as well could go on without end, and the user can't see it beforehand |
| A tag file inside the ZIP | It comes along, as with a folder | A folder of a library, shared as a ZIP, keeps its tags. If one of its IDs is already used in this library, the item is refused, as today |
| Password-protected ZIPs | Not unpacked, added as a file | A password field is a step of its own |
| RAR and 7z | Not in the first version | Each needs another dependency. They are added as files, as today |
| Unpacking a ZIP that already is in the library | Not in the first version | It would be an entry in the row menu and could use the same code. A good next step |

## What isn't unpacked

The ZIP is then added as a file, with the reason:

- protected with a password, damaged, in several parts, empty, or packed with a method other than the two usual ones (stored and deflate). Windows itself uses another one, Deflate64, for very large files;
- more than 10,000 files and folders, the limit the app already has for previews, or a path longer than 1,000 bytes;
- a link inside, an absolute path, a path with `..`, or a name that Windows or the app doesn't allow;
- two entries with the same name, also if they differ only in case or Unicode form, or a file and a folder with one name;
- entries that share the same packed data, which is how small ZIPs pretend to hold huge contents.

One bad entry stops the unpacking of the whole ZIP. Leaving it out silently would look as if everything had been unpacked.

There is no fixed limit for the size. The unpacked size is shown beforehand, and there must be enough free space for it. An entry that turns out larger than the ZIP says ends the unpacking at once.

## Approaches

1. **Let the system unpack** (`ditto`, the Windows shell). No code for the format, but two different behaviours, no reliable progress, and no say in names, links and limits. Rejected.
2. **Unpack to a temporary folder first, then add that folder.** Simple, but it needs twice the space and copies everything twice. Rejected.
3. **Unpack straight into the hidden working folder** that adding already uses. **Selected.** From there on, an unpacked item is like a copied one: it gets its name at the very end, with the same locks, the same rule for taken names, and the same cleanup after a crash.

The app already has the ZIP reader (`zip`) and the check of the entry count for 3MF and Office previews. No new dependency.

## How it works

### Native

- `src-tauri/src/unpack.rs`, new: `Plan::read` opens a ZIP, applies the rules above and returns either the list of folders and files with their sizes and the resulting name and kind, or the reason why not. It reads only the ZIP's table of contents, and tag files up to a fixed size to check their IDs. Whether a file is a ZIP is decided by its extension, so `.3mf` and Office files stay as they are.
- `preview_drop` returns a second list, `unpacked`, beside `items`, when at least one ZIP can be unpacked or gives a reason. Each list has its own new names, because a ZIP and its folder can meet different taken names. An entry may carry `from` (the name of the ZIP) or `note` (why it stays a ZIP).
- `add_dropped` gets one more value, `unpack`. It makes its own plan again, because the ZIP may have changed since the preview.
- `Plan::write` unpacks into the item's place in the working folder, creating each file with a call that never opens an existing one. It counts the bytes against the size in the ZIP and checks the checksum. Then it reads the written file back and checks again, where copying compares with the original. The ZIP stays open throughout, and its size and time must be the same at the end.
- A failure while unpacking adds nothing, as with copying. The message names the ZIP and says that turning off **Unpack ZIP files** adds it as it is.
- Progress counts unpacked bytes twice, as copying does. **Stop** works between blocks.
- **Mark of downloaded files:** the quarantine attribute on macOS and the `Zone.Identifier` stream on Windows are copied from the ZIP to every unpacked file. A drive that can't hold them is no reason to fail, as when copying.
- **Names:** UTF-8 where the ZIP says so or where the bytes are valid UTF-8, because ZIPs made on a Mac may leave the hint out. Otherwise the old DOS character set, which the reader applies itself. Names in other old character sets come out wrong but usable.
- **Times** are those in the ZIP, read as local time. Folders get the time of unpacking. Access rights in the ZIP are ignored, so nothing becomes executable.
- Locks, `note_mutation`, tag files and the library's own rules don't change.

### Page

- `AddDroppedDialog.tsx` shows the checkbox when `unpacked` is there and switches between the two lists without asking native again.
- `useLibrary.addDropped` and `native.ts` pass the choice on. Undo needs no change: the unpacked item is an added row like any other.

No change to the content security policy, the frontend's permissions, the settings or the format of tag files, and no usage event.

## Tests

- Rust, with ZIPs built in the test: each row of "What it becomes"; helper files; each reason under "What isn't unpacked", with a check that nothing was written outside the working folder and nothing stays behind; an entry larger than stated; a wrong checksum; a stop and a full drive halfway; a taken name; a tag file with free and with used IDs; accented names with and without the UTF-8 hint; the mark of downloaded files on macOS and, in the Windows checks, on Windows; a ZIP changed between preview and adding.
- The shapes stay pinned on both sides by `fixtures/drop.json`.
- Page: the checkbox on and off, new names in both lists, a ZIP with a reason, only ZIPs that can't be unpacked, a mix with other items, and no checkbox without a ZIP.
- In the real app on the Mac: ZIPs made by Finder and by the `zip` tool, with accented names and with tags; one with a password; a large one with **Stop**; Undo. ZIPs from model sites only if the owner names some, because their structure differs from site to site.
- On Windows: ZIPs made by File Explorer, once a PC is at hand.

## Risks

- A ZIP is untrusted input. The rules above are checked before the first write, and the working folder holds everything until the end. The reader is written in Rust, without C code.
- Unpacked files can be programs or scripts. The app never starts them by itself, and the mark of downloaded files stays on them.
- The app's part on Windows stays untried until a PC is at hand.

## Left out

- Passwords, RAR, 7z, ZIPs inside ZIPs, choosing single files from a ZIP, unpacking a ZIP that already is in the library, and making ZIPs.

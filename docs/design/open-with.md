# Opening files with a chosen program

Status: approved by the owner and built on 2026-12-29 on `feature/open-with`. The app test on one Mac passed; the app was not run on Windows. See OPEN-WITH-01 in the [manual test plan](../manual-test-plan.md).

## Problem

**Open** always uses the program the system has set for a file type. For models that is often the wrong one: on the test Mac an STL opens in Preview and a 3MF in Shapr3D, although Bambu Studio is installed as well. To slice a model, one has to reveal it in Finder and choose the program there, or change the system setting for every file of that type.

## What the user sees

- The right-click menu of a file has a new entry below **Open**: **Open with**, in the List and in Cards. It unfolds a second list beside the menu.
- The list holds the programs the system knows for this file type. The usual one is marked "(default)". Programs used here before for this type come first, the latest at the top.
- The last entry is **Choose another program…**. It opens the system's file window in the programs folder. The chosen program opens the file and is in the list next time.
- With several files selected, the entry reads **Open 4 files with**, and the program gets all of them at once. The list then holds only programs that fit every one of their file types.
- **Open** works as before.

Choosing a program by hand is for file types no installed program claims, and for programs that open more than they say. The Mac offers only programs that say they can open a type. It hands the file to a program chosen by hand as well, but the program can still refuse it: Blender starts and then reports an STL as an unsupported format, because it takes such files only through its own import.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Where the list comes from | The system, plus programs chosen by hand | A list of slicers kept in this app would always be incomplete |
| What is remembered | For each file type the last five programs used here | The slicer is then one step away. It is kept on this computer only, for all libraries |
| Changing the default program | No | That is a system setting for all programs, and Windows no longer lets other programs change it this way |
| Several files | Yes, up to 50, handed over together | A print plate often has several parts. The limit avoids opening hundreds by mistake |
| A program that takes only one file | A message, nothing opens | Starting it once per file could open 50 windows |
| Folders | No | Opening a folder already shows it in Finder or File Explorer |
| Usage event | None | The program's name would say something about the user, and the event without it says little |

## Approaches

1. **A list of the app's own, filled by the system.** The page shows names, and the native part starts the program. Works the same on both systems and for several files. **Selected.**
2. **The system's own "Open with" window.** Windows has one, but it takes a single file. macOS offers no such window to other programs.
3. **One fixed slicer in the settings.** Simple, but it covers only one program and one kind of file.

## How it works

1. When the second list unfolds, the page sends the row IDs. The native part looks up the file types in the last scan, asks the system for programs, adds the remembered ones and returns names with random IDs. Paths of programs never reach the page.
2. A click sends the row IDs and one program ID back. IDs are valid until the next list is made or the library changes.
3. Every file is checked as for **Open**: it is in the last scan, exists inside the library, is no link and is still a file. If one fails, nothing opens, and the message names it.
4. The program gets the files in list order. Then it is remembered for their file types.

- **macOS:** `NSWorkspace` lists the programs and opens the files. The list needs macOS 12. On older versions only the default program, the remembered ones and **Choose another program…** are there.
- **Windows:** `SHAssocEnumHandlers` lists the programs, Store apps included. Several files go through `CreateInvoker`, which first says whether the program takes them. A program chosen by hand is started directly with the files as separate arguments, never through a command line shell, and gets ordinary paths without the `\\?\` prefix.

## Rules

- **Choosing by hand** accepts an application on macOS and an `.exe` file on Windows, nothing else. Cancelling the window changes nothing.
- **Programs inside the library** are not listed and can't be chosen. A shared library could otherwise bring its own program with a familiar name.
- **A remembered program that is gone** is left out of the list. If it disappears before the click, the message says so.
- **No program found:** the list says "No programs found for this file type" above **Choose another program…**.
- **Different file types without a common program** give the same list with "No program found for all of these files". Choosing by hand still works.
- **When the entry is missing or off.** Missing entries and folders don't have it, and neither does a selection that contains one. It is off for more than 50 files and while another operation runs.
- **Files only in the cloud** are downloaded by the system when the program reads them, as with **Open** today.
- **Changes the program makes** to a file show up through the normal background refresh.
- **Keyboard:** Right arrow or Enter unfolds the list, Left arrow or Escape goes back to the menu, the arrows move in it. Near the window's edge the list unfolds to the other side.
- **A damaged or missing file of remembered programs** counts as empty. If it can't be saved, the files still open.

## Changes

- `src-tauri/src/open_with.rs` (new): the commands `list_programs`, `open_with` and `choose_program`, the checks and the order. The system calls can be replaced in tests, so no test starts a program.
- `src-tauri/src/program_prefs.rs` (new): the remembered programs in `programs.json` in the app's data folder, on `app_data_file.rs`, as for the player's languages. No library setting and nothing in tag files.
- `src-tauri/src/milestone5.rs`: the lookup and path checks are shared. The backend lock is released before the system is asked or a program starts.
- `src-tauri/Cargo.toml`: `objc2-app-kit` 0.3.2, already in the lock file through other packages, and more parts of the `windows` package.
- `src/components/OpenWithMenu.tsx` (new), `src/App.tsx`, `src/App.css`: the second list and its keys.
- `src/native.ts`, `src/types.ts`, `src/useLibrary.ts`: the three commands.
- `fixtures/open-programs.json` (new): the list's shape, pinned on both sides.
- README, manual test plan, progress log, `CLAUDE.md`.
- No change to the content security policy or the capabilities: the page gets no right to start anything by path.

## Tests

- Rust: the order with default, remembered and other programs; the common programs of several types; a program without an entry for a type; unknown, old and foreign IDs; a missing, replaced, linked or outside file among several opens nothing; programs inside the library; the limit of 50; a program that takes one file only; five remembered per type; a damaged file of remembered programs; paths with spaces, quotes and Vietnamese names arrive as one argument each.
- Frontend: the entry for one file, several files, folders, missing entries and mixed selections; loading, empty and failed lists; keys and edges; the message when a program can't be started; a library switch while the list is open.
- In the real app on macOS and Windows, on a throwaway library: an STL in the slicer, two at once, a program chosen by hand that is there next time, a program removed in between.

## Risks

- Some programs refuse a file or a mix of files only after they got it, and the app can't see that. Bambu Studio takes several STL files at once, but refuses an STL together with a 3MF, although the Mac lists it for both types.
- The Mac's list can hold odd entries, such as a browser for OBJ files. The programs used here come first, so they matter less after the first use.
- Windows is the larger part of the native work, and the Windows app test is open for the last features as well.

## Left out

- Setting the default program for a file type.
- Program icons in the list.
- Opening folders with a program, for example a code editor.
- A keyboard shortcut and a button in the details panel.
- Own arguments for a program.

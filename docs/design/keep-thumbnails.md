# Keeping thumbnails after the app is closed

Status: approved by the owner and built on 2026-12-27 on `feature/keep-thumbnails`. Tried in the app on one Mac and one Windows 11 PC, see CARDS-09 in the [manual test plan](../manual-test-plan.md).

## Problem

The pictures on the cards live only in memory, at most about 400 of them. After every start the app reads each file again and draws its picture again: a video is loaded and searched for a frame, a 3D model of up to 128 MiB is read whole. The same happens when a library is switched and when a long folder is scrolled back up. On a network drive or in a cloud folder it also means fetching the files again.

## What the user sees

- Cards that had a picture show it right after the app starts, also while the first scan is still running.
- Scrolling back and switching libraries no longer draws pictures again.
- A file that changed gets a new picture once a scan has seen the change, as today.
- The first time a file is shown its picture still has to be drawn, as today.
- There is no setting and no message.

## Approaches

1. **One small file per picture in the app's own cache folder.** **Selected.** A picture is written once and read alone, a damaged one costs only itself, and removing some is simple.
2. **One database or pack file per library.** Fewer files, but it needs a new dependency or an own format, and one damaged file loses everything.
3. **Pictures inside the library, next to the files.** Other computers would get them too, but the app would write many files into the user's folders and cloud storage. The app writes nothing there except tag files.

## Where the pictures are kept

In a `thumbnails` folder in the app's cache folder on this computer: `~/Library/Caches/com.tagbasedassetmanager.desktop` on macOS and `%LOCALAPPDATA%\com.tagbasedassetmanager.desktop` on Windows. Neither is meant to be backed up or copied to other computers, and the system or the user may empty it at any time. The app then simply draws the pictures again.

Each library has its own folder, named by a hash of the library's ID. Each picture's name is a hash of:

- the library's folder path,
- the file's path inside the library,
- its size and last-changed time from the scan,
- a drawing version, a number in the code that is raised whenever the app draws pictures differently.

So a changed file, a library at another place and an improved way of drawing all lead to a new name, and an outdated picture is never found. No file name can be read from the folder, but the pictures themselves can be looked at.

## How it works

1. A card asks for its picture. The page looks in memory first, then asks the app for a saved one.
2. If there is one, it is shown. The library is not touched, so this also works while a scan runs and while a drive is not connected.
3. If there is none, the picture is drawn as today, once the scan has finished.
4. The page hands the finished picture to the app, which saves it in the background. A failed save is not reported; the picture is drawn again next time.

Two new commands:

| Command | Takes | Does |
|---------|-------|------|
| `load_saved_thumbnail` | Library ID, row ID, size and last-changed time | Returns the saved picture or nothing. It reads only the cache folder, never the library |
| `save_thumbnail` | The same, and the picture | Saves it only if the row is in the current scan with that size and time, and the file on disk still has them. The last check matters because a file can change between the scan and the drawing |

Neither takes or returns a path. The app accepts only a JPEG or PNG, told by its first bytes, of exactly 400 by 300 pixels and at most 1 MiB, and checks this again when it reads one back. Files are written through a temporary file and a rename. The library-volume check runs without the app's main lock. The pictures reach the page as `data:` addresses as today, so the content security policy and the frontend's permissions don't change.

Saved pictures are read in a queue of their own, so they never wait behind a film or a model that is being drawn.

## Removing pictures

| When | What is removed |
|------|-----------------|
| After a finished scan or background refresh that changed the list | Pictures of this library that fit no row any more: files that were deleted, moved, renamed or changed |
| The same, but the scan could not read some folder | Nothing, because the files may only be out of reach |
| A library is removed from the app | All its pictures; a save still on its way is refused |
| At the start | Folders of libraries the app no longer knows, and leftover temporary files. Nothing if the settings can't be read |
| All pictures together exceed 500 MB | The ones not shown for the longest time, until 450 MB are left |

To know which pictures were not shown for long, the app sets a picture's own last-changed time when it reads it, at most once a day.

A file that is renamed or moved gets its picture drawn again once. Carrying the picture over would save little and would need its own rules.

## Decisions

| Question | Decision | Why |
|----------|----------|-----|
| Which files | Every kind that has a picture on the cards today | One rule |
| Files without a picture (damaged, too large, locked PDF), and videos whose frame took too long | Not remembered; tried again after each start, as today | The reason can be temporary, such as a drive that was slow |
| Size limit | 500 MB for all libraries together | Room for roughly 20,000 photo cards, see below |
| A setting to turn it off | None | The pictures stay on this computer, and removing the library removes them. Can be added if someone asks |
| Usage event | None | Nothing the user does |
| The privacy policy | Gets a new entry and a new date | The app newly stores pictures of the user's files |

## Privacy

Small pictures of the user's files stay on this computer after the app is closed. They can be looked at by anyone who can open the user's account there. This matters most for a library on an encrypted or removable drive: its pictures stay on the computer when the drive is taken away, just as its file names, tags and notes already do. A deleted file's picture goes after the next scan, but if the app is not opened again, or the drive is not connected, it stays.

The privacy policy will say this in "What the app stores" and "Removing your data".

## Measured first

On 2026-12-27 on one Mac, outside the app:

| What | Result |
|------|--------|
| 30 of Apple's desktop pictures at thumbnail size as JPEG, quality 82 | 22 kB in the middle, 50 kB at most |
| The same as PNG, which the app uses only for transparent pictures, PDF pages and models | 104 kB in the middle, 193 kB at most |
| Writing 10,000 files of 40 kB | 1.1 s |
| Listing 10,000 files with their sizes | 0.03 s |
| Reading 1,000 of them, just written | 0.02 s |
| Deleting 10,000 | 0.5 s |

So one file per picture is fast enough on this Mac's own disk. Desktop pictures are only a stand-in: PDF pages and models were not measured, and neither was Windows, where many small files are usually slower.

## What changes in the code

- New `src-tauri/src/thumbnail_cache.rs` with its tests: names, checks, saving, reading, removing and the size limit.
- `backend.rs`: the two commands, removal after a committed scan and with a library, the sweep at the start. All of it runs off the main thread and outside the lock that a scan's result waits for.
- `src/thumbnailApi.ts`, `src/thumbnails.ts`: the saved picture first, its own queue, and asking again after the scan when there was none.
- `CLAUDE.md`, `README.md`, the privacy policy and the manual test plan.

`CLAUDE.md` says today that there must be no disk cache without invalidation like that of tag edits. The name with size and time takes that place: tags and notes don't change a picture, and a picture is never used for anything but showing it.

## Tests

- Native: a changed size, time, path, root or drawing version finds nothing; a wrong type, wrong dimensions, too many bytes and a damaged file are refused; a save for a changed file or an unknown row is refused; each row of the removal table; two saves of the same picture at once; a removed library's late save.
- Page: a saved picture is shown while a scan runs without reading the file; a miss is drawn after the scan and saved once; no picture is saved for a failed drawing; a library switch drops late answers.
- In the app, on a Mac and on Windows: photos, PDFs, videos and models, close and open; the time until all visible cards have a picture, before and after; a changed, a renamed and a deleted file; a removed library; an emptied cache folder; no library file changed.

## Limits

- A file changed by a program that keeps both its size and its last-changed time keeps its old picture. Today a restart would fix that; afterwards it stays until the file changes again or the cache is emptied.
- A library with a folder that can never be listed completely, for example because a name in it isn't valid Unicode, keeps the pictures of deleted files until the size limit or the library's removal.
- Each computer keeps its own pictures.
- A very large library can exceed the limit; the pictures not shown for the longest time are then drawn again.

## Left out

- Drawing pictures ahead for folders that were not opened yet.
- Pictures for STEP, Office and text files.
- Larger pictures for the preview window.
- A button to empty the cache.

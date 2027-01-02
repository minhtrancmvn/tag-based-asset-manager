# Tag-Based Asset Manager

[Downloads](https://github.com/minhtrancmvn/tag-based-asset-manager/releases) · [Code signing policy](#code-signing-policy) · [MIT License](LICENSE)

Local-first Tauri v2 desktop catalog for ordinary files and folders. Milestone 5 completes native open/reveal/copy, metadata validation, confirmed reconnection and JSON backup export alongside tags, bulk edits and saved searches to native library registration/scanning. Tagging and scanning leave asset contents and paths untouched; tags live only in sidecars. Explicit Rename and Move change an item's name or folder and take its tags along, explicit Delete moves selected assets to system Trash / Recycle Bin after confirmation, and Details can preview supported files.

## Current milestone

Choose each library through native folder picker. Rust stores approved library registrations and active library in app-local data. Active library scans recursively on a background worker; progress, files/folders, relative paths, sizes, timestamps and recoverable scan issues appear in dense table. Changes made outside the app (in Finder or Explorer, by a sync client, or on another computer) appear without Rescan: while its window is visible, the app watches the active library and also rechecks it when you return to the window and every few minutes. Changes usually appear within seconds, otherwise on return to the app or within 5 minutes. On network drives, on Windows removable drives (such as USB sticks and SD cards) and on CloudMounter drives on Windows, it doesn't watch: it checks every minute and says so beside Last scan. A volume that answers slowly is checked less often, never sooner than five times as long as the last check took. While a dialog, menu or notes editor is open, a save is running, or a tag is typed but not added yet, outside changes wait until you finish; when a typed tag or an open notes edit is the only thing holding a change back, the line beside Last scan says so. If an edit, bulk edit or delete hits an item that changed outside the app, the list is updated and the message asks you to try again; typed text is kept. "Last scan" shows the last Rescan, or the last time a change was found. Rescan still forces a full scan, and after Stop the app checks for changes again only after the next Rescan. On Windows, to rename or move a folder that contains your library (or eject a USB library), minimize or close the app first. OneDrive may report a sync error for a remote rename. Stop in the scan progress bar cancels cooperatively and discards partial results, unlocking library selection without waiting for traversal to finish. Filesystem calls already in progress cannot be interrupted. Without a search or filter the list shows the open folder's own contents, but scanning still indexes the entire library recursively; lazy current-level scans are not implemented. Multiple libraries supported, one active at a time. Remove registration only after confirmation; files and sidecars remain untouched.

The table supports sorting, column resizing/hiding, Shift/Ctrl/Command multi-selection and optional details inspector. Scans retain a recursive index, while the catalog displays the direct children of the open folder until you search or filter; double-click a folder to enter, then use the breadcrumbs, Up, Back or Forward in the catalog toolbar to navigate. Folders always appear before files, with the selected sort key/direction applied within each group. Root `.` remains in the scan/metadata index but is not a catalog row or item count. A search or filter covers the open folder and every folder below it, and so do the tags in the sidebar, their counts and the scan issues; in the library folder that is the whole library. The switch beside the search box limits all of them to the open folder (**This folder only**) and is remembered. While a search or filter is on, each result says which folder it is in, and **Show in its folder** in its right-click menu opens that folder and selects it. The selected library name comes from its root folder, not a fixed Workspace/development label. Browser-only development shows a desktop-required state, not fictional data. Fixture placeholders under [`fixtures/sample-library/`](fixtures/sample-library/) support automated tests; native user must explicitly select that folder to scan it.

Scans load tags, notes and UUIDs from each directory’s `.asset-tags.json`. Add a tag directly in row’s Tags column and press Enter; remove with chip’s remove button. Tags of the whole library autocomplete; a click in the empty field, or the down arrow, offers the ones added last and the most used ones. **Cmd+T** (Ctrl+T on Windows) opens the tags of the focused item or of all selected ones. Once a tagged item has left the list, as in **Untagged**, the next one is selected. Items dropped on a tag in the sidebar get that tag. Tag chips filter. Sidebar groups are derived from text before the first `:` and sorted alphabetically, with no predefined groups or fallback bucket: `material:pla` appears as `pla` under `material`; plain tags use their whole name as group. Click a group header to collapse or expand it; a collapsed group still shows its checked and excluded tags, and the header counts the items carrying any of its tags. Collapsed groups last for the session and reset when the library changes. Sidebar tags are on/off filters with a checkbox each: a click requires the tag and checks its box, the next click turns it off. Right-click a tag and choose Exclude tag to hide items carrying it; the tag shows a minus and is struck through until you choose Stop excluding tag, or click it to require it instead. A tag the filter uses that nothing the search covers carries stays listed with a count of 0, so it can be turned off. Clicking a shortened label still filters by the full exact tag. Single-row edit writes only owning sidecar; no separate edit mode. To write an item's notes, choose Add notes or Edit notes in the details panel, then Save. It works on one item at a time, up to 64 KiB, and the item needs no tag. Scanning alone creates no manifests or UUIDs; first explicit metadata edit creates identity.

Malformed/unsupported manifests, duplicate identities, ownership conflicts and missing references surface visibly. Missing metadata stays in the sidecar and Needs attention until you act or automatic cleanup is sure what happened (see [Renamed, moved and deleted files](#renamed-moved-and-deleted-files-outside-the-app)). Edits reject blocked or missing targets and stale revisions. Delete in the context menu, inspector or bulk selection opens a two-step confirmation before moving items to Trash / Recycle Bin. Folder deletion includes contents and sidecars. The deleted items' tags entries are removed from the sidecars that stay behind, and this computer keeps a copy for 30 days. Native preflight checks approved scan IDs and fresh file kind/size/mtime, rejects root/missing/unsafe paths and overlapping parent/child targets. Partial failures preserve completed moves and report errors; no permanent-delete fallback. **Undo** below the list brings the latest Delete back; when it isn't offered, restore through the OS file manager. If you put an item back in the same place within 30 days, the app on the computer that deleted it restores its tags after a scan. Removing the library from the app ends that.

Keys work in the list and on the cards: arrows, Page Up, Page Down, Home and End move, Shift with them selects several, letters jump to a name, Cmd/Ctrl+A selects everything and Escape nothing, Cmd/Ctrl+O opens, and Delete or Cmd+Backspace asks before moving items to the Trash / Recycle Bin. Cmd+Up (Alt+Up on Windows) goes up a folder, Cmd+[ and Cmd+] (Alt+Left and Alt+Right) go back and forward, and F5 or Cmd/Ctrl+R rescans. In the preview window the left and right arrows show the previous and next file. Press `?` or the keyboard button in the top bar for all of them.

Each library opens in the folder you left it in, and the window keeps its size and place. Both are remembered only on this computer, in the app's data folder.

Open existing assets by double-click or inspector/context menu; reveal in Finder/File Explorer, copy full or relative path through native backend. Metadata warnings do not change asset contents. Missing paths cannot open; errors retain underlying details. Details previews UTF-8 text up to 64 KiB, PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG, TIFF (first page) and, on macOS only, HEIC images up to 32 MiB (an SVG is shown as a picture only; its scripts never run), MP4, M4V, MOV, MKV and WebM videos played in the details panel and the Space window (nothing plays by itself, and only the parts you play are read, so size doesn't matter; the exception is MKV on macOS, which is read once from start to end before it plays, and above 1 GiB only after you agree), with subtitles from `.srt`, `.vtt`, `.ass` and `.ssa` files beside the video under its name (`film.srt`, `film.en.srt`) and text subtitles stored inside an MKV, MP4, M4V or MOV (read only when you choose them or play a video that starts with them; subtitles stored as pictures, as on discs, are only counted), and a choice of sound track when the video holds several (DTS and Dolby TrueHD don't play; the sound and subtitle language you chose last is used for the next videos, until you choose Off or the film's own default sound; a video of 5 minutes or longer opens where you stopped it, with a button to start from the beginning; on macOS a WebM is read whole when you select it, and one over 256 MB plays only its beginning), PDF files up to 32 MiB as pages (Previous and Next, the first 50 pages; in the Space window text can be selected and searched and links followed, and a web link asks before it opens in your browser; a protected PDF asks for its password), Word, Excel and PowerPoint files up to 32 MiB as text (`.docx` as headings, paragraphs and table rows, `.doc` as paragraphs; `.xlsx` and `.xls` as the first 200 rows and 50 columns of up to 5 visible sheets; `.pptx` and `.ppt` as the text of each slide; up to 20 pictures of a `.docx` or `.pptx` are shown in their place), and 3MF, STL, OBJ and STEP (`.step`, `.stp`) models as an interactive 3D view (drag to rotate, scroll to zoom, right-drag to pan, Reset view), all through ID-authorized bounded native reads. Models are read in Rust: files up to 128 MiB, at most 3,000,000 triangles and vertices, and 3MF packages that unpack to at most 512 MiB; a 3MF's own units are used and its build items, components and Production-extension parts (Bambu Studio, OrcaSlicer) are followed, while colours and textures are not shown. STL and OBJ sizes are shown as millimetres (assumed). STEP files are turned into triangles by a separate copy of the app that is stopped after 30 seconds, so a file the reader can't finish shows a time-limit message and never stalls the app. A STEP file's length unit (mm, cm, m, inch, foot) and assembly placements are applied; an assembly whose parts are kept in other files shows "no shapes to show", and colours are not shown. The model's size and triangle count show under the view. Keyboard shortcuts: **Cmd+F** or **Ctrl+F** goes to the search box (in a PDF preview, to its own search), **Esc** cancels: it closes the open menu, dialog or preview, clears the search box, and gives up a half-typed tag; **Space** opens and closes the preview of the selected file; **F2** renames the focused item. Typing in a tag box lists existing tags that contain the text; choose one with the mouse or the arrow keys and Enter, or press Enter to add exactly what you typed. Press **Space** on a focused row to select it and open a larger preview window for any file the details panel can preview, like Quick Look; Space or Escape closes it, and **Open larger preview** in the details panel does the same. Enter only selects. Office previews show text and pictures, not the page layout, fonts, charts or formatting; pictures in `.doc` and `.ppt` files are left out, and password-protected Office files say so. Video plays only what the system's web view can decode: MP4 and MOV with H.264 and AAC are the reliable ones, WebM depends on the system (it plays on Windows, and on macOS only where WebKit supports it), MKV plays on macOS with H.264 or H.265 video and AAC, AC-3 or MP3 sound and names anything else it holds, and AVI, WMV, FLV, MPEG and 3GP show a message instead. HTML/SVG are not executed; IGES and other unsupported formats show a message instead of a fake preview. Selecting a cloud online-only file downloads it to show its preview, as for images. Preview availability still needs native platform acceptance.

**Open with**, in the right-click menu of a file, lists the programs the system knows for its type and opens the file in the one you pick. With several files selected (up to 50), one program gets them all at once. Programs you used here before come first, and **Choose another program…** takes any other installed program; whether it accepts the file is up to that program. The last five programs of each file type are remembered on this computer. **Open** and the system's default program stay as they are.

On a card, **Add tag**, or the plus sign beside its tags, opens the item's tags. **Edit tags…** in the right-click menu does the same, also for several selected files and folders, and so does **Edit tags** in the details panel.

Cards show small pictures of photos, PDFs, videos and 3D models (3MF, STL, OBJ and STEP; a STEP file that is larger than 64 MiB or takes longer than 15 seconds keeps its icon). The card of a ZIP file shows a picture from inside it, or its first 3MF, STL or OBJ model, with a small ZIP mark. A film you stopped has a bar on its picture that shows how far you watched it; **Forget where it stopped** in the right-click menu removes it, and the film then starts at the beginning. The app keeps them in its cache folder on this computer (at most about 500 MB), so they are there at once the next time it starts. Nothing is written into the library for them, and removing a library deletes its pictures.

Validate metadata scans fresh state and reports malformed manifests, missing referenced children, duplicate UUIDs, invalid tag fields and unreadable directories. Validation itself never repairs or deletes. Missing entries can reconnect to an existing regular file in same folder with no metadata identity: choose target, review tags/notes/UUID, then explicitly Confirm reconnect. Only the sidecar entry changes; Reconnect does no hashing or matching and renames or moves nothing.

### Rename and move in the app

**Rename…** in an item's right-click menu, or **F2**, changes the name of a file or folder. The extension is shown beside the field and can't be changed. With several items selected, **Rename…** (also in the bar shown for a selection) and F2 rename all of them by one rule: replace text, add text before or after the name, or number them in the order of the list. The dialog shows every old and new name first, and as long as one new name is a problem nothing can be renamed. Files that differ only in their extension get the same number. A new name that another selected item still has is refused, so numbers can't be shifted by one in a single step. **Move to…**, in the same menu and in the bar shown for a selection, moves the items to another folder of the same library; type in the box to find the folder, or choose **New folder** beside it to make one where the items are now or in the folder chosen in the list. That folder is made at once and stays if you then cancel the move. Tags and notes go along. Nothing is ever replaced: if the name is taken, or a Missing entry with that name still waits in the folder, the app says so and changes nothing. If only some items could be moved, the dialog lists the others with the reason. Subtitle files that the player finds for a video (`film.srt` or `film.en.ass` beside `film.mp4`) go along with it: a move takes them to the same folder, a rename gives them the video's new name. The dialog lists them with a checkbox to leave them as they are. A subtitle file stays, and the dialog says why, when another video in the folder uses it, when its metadata has a problem, or when a tag or note typed for it isn't saved. Delete takes them along by the same rules: the dialog lists them, and with its checkbox off they stay in the folder. Links from other programs to a renamed or moved file break, as they do in Finder or File Explorer. If the app stops in the middle of a move, the tags are still in the library, and automatic cleanup finishes the move or leaves a Missing entry. On exFAT, FAT32 and some network drives an empty file or folder can then stay behind under the new name.

**Move to…** can also take items to another library that the app knows: choose it under **Library** in the dialog, then a folder in it. **New folder** works there, too: it makes the folder in the one chosen in the list or in the library folder, and it stays if you then cancel. Tags, notes and IDs go along, also those inside a moved folder. If that library is on another drive, the items are first copied and compared byte by byte, with progress and a **Stop** button; the originals then go to the Trash / Recycle Bin and are never deleted for good, so the old drive gets its space back only when that is emptied. Nothing is replaced: a name that is taken, an ID already used in the other library, a file that is only in the cloud or a drive without a Trash stops the move with a reason. **Undo** brings the items back, also from another drive. Saved searches, pinned categories and the place where a film stopped stay behind. Tested on one Mac with an exFAT disk image; Windows, network drives, OneDrive and iCloud Drive are untested for this.

**Find duplicates**, at the bottom of the sidebar, finds files with exactly the same contents, whatever their names, in the whole library or in the open folder and below. It compares the files themselves, and reads only those that share their size with another one. Files that are only in the cloud are not read, only counted. Each group shows a picture of the file, the same as on the cards, or its type icon. Nothing is chosen ahead; **Choose all but one** keeps a copy with tags or notes, then the oldest. Tags that only the deleted copies have are added to the copy that stays, unless you turn that off for a group. One copy of every group always stays, and the app checks right before the Delete that it is still there. The others go to the Trash or Recycle Bin, and **Undo** brings them back and removes the added tags. Folders that are copies as a whole are listed above the groups, and **Keep only this one** chooses the files of the others. To check a single file, right-click it and choose **Find copies…**.

**Add notes to N items…**, in the right-click menu of a selection and in the bar above the list, adds one text to the notes of every selected item. Notes that are already there stay above it, items that already have exactly this text are skipped, and the dialog says first how many items are affected. One **Undo** gives every item its old notes back.

**Undo**, below the list, takes the latest rename, move (also to another library), tag edit, tag rename, notes edit, Delete, adding of files or backup import back; **Cmd+Z** or **Ctrl+Z** does the same while that line is shown and no text field has the focus. After a rename or move the items keep the tags and notes they have now. After a tag edit, also one on many items at once, each item gets back only what the edit changed on it: a tag it had before stays. A tag rename is undone the same way, item by item, also on items that had the new name before, together with its saved searches, the current filter and a pinned category, unless you changed those since; items that are gone or were replaced are left out and listed. After a Delete the items return from the Trash / Recycle Bin to their old folder, with the tags and notes they had. If something changed so that going back isn't safe, the app says why and changes nothing. After files were added from outside, Undo puts the added copies in the Trash / Recycle Bin, unless one of them was changed since. After a notes edit the old text comes back exactly; if the notes were changed again since, for example on another computer, Undo refuses instead of replacing them. While notes of that item are being typed, save or cancel them first. After a backup import each item gets the tags, notes and unknown fields back that it had before, and entries the import added are removed again; an item whose entry was changed since, for example on another computer, is left as it is and listed. The offer ends with the next rename, move, tag edit, tag rename, notes edit, Delete, adding of files or import, when you close the line, switch the library or quit the app. Items moved from several folders at once can't be undone, and neither can a Delete that Finder had to do for the app, as it does for online-only OneDrive files, because Finder doesn't say where in the Trash an item went.

**New folder**, above the list, makes an empty folder inside the one on screen. You can also drag a row or card, or a whole selection, onto a folder in the list, onto a part of the folder path or onto the Up button. Dropping opens the Move dialog with that folder chosen, and nothing moves until you confirm. Escape cancels a drag.

**Dragging out of the app (macOS only for now):** keep dragging until the pointer leaves the window, and the items can be dropped in another program, for example a slicer, a Finder window, or an email. The files are always copied or opened there, never moved, so nothing changes in the library. A copied file has no tags. Once the pointer has left the window, the drag can't end on a folder in the app any more. It doesn't work in macOS full screen, where the pointer can't leave the window, and nothing goes along if one of the items is missing. Items can't be dragged to another library; use **Move to…** for that.

**Copying files out:** select files or folders and press Cmd+C (Ctrl+C on Windows), or choose **Copy** in the row menu, then paste them in Finder, File Explorer or another program. They are always copied, never cut, and a copied file has no tags. In a text field, or with text marked outside the list, the keys copy the text as usual.

**Adding files:** **Add…**, beside **New folder**, opens the system's window for choosing **Files…** or **Folders…**, several at once, and adds them to the open folder. What happens then is the same as after dragging them in, described next. It works on macOS and Windows.

**Pasting files:** copy files or folders in Finder or File Explorer, open the folder in the app and press Cmd+V (Ctrl+V on Windows), or choose **Paste** in the **Add…** menu. They are always copied, also when they were cut. Files that are already in one of your libraries are refused; use **Move to…** for them. In a text field the keys paste text as usual.

**Unpacking ZIP files:** when you add a ZIP file, by any of these ways, **Unpack ZIP files** is ticked and the dialog shows what it becomes: the folder or file in it, or a folder named like the ZIP. Untick it to add the ZIP file itself. Nothing is replaced, and the original stays where it is. A ZIP that is protected with a password, damaged or unsafe to unpack is added as a file, and the dialog says why. RAR and 7z files are added as they are.

Selecting a ZIP file shows the files and folders in it, with sizes, in the details panel and with Space in the preview window. Click a picture, text file or 3D model in the list to see it. Nothing is unpacked for that. A ZIP file that is only in the cloud has to be downloaded first.

For a ZIP file that is already in the library, right-click it, or several in one folder, and choose **Unpack…**. The result goes beside the ZIP file, which stays, and gets its tags and notes unless you turn that off. **Move the ZIP file to Trash / Recycle Bin afterwards** is off at first; **Undo** brings the ZIP file back.

**Tags for new items:** the same dialogs have a box **Tags for the new items**. Every item you add or unpack gets these tags; a folder gets them itself, not each file in it. Leave the box empty to add without tags.

**Dragging into the app (macOS only for now):** drag files or folders from Finder onto the app to add them to the library. They go to the folder under the pointer, or to the open one when you drop them elsewhere in the list. A dialog shows what will be added, and nothing is copied until you confirm. The originals always stay where they are, and nothing in the library is replaced: if a name is taken, the new item gets a number, such as `dragon 2.stl`. A long copy shows its progress and can be stopped, and then nothing is added. Afterwards the new items are selected, ready for tags. Files that are already in a library, are only in the cloud, or are links are refused with a reason. Tag files inside a dropped folder come along.

### Renamed, moved and deleted files outside the app

The app remembers tagged items in its own data folder on this computer. After a scan it can update `.asset-tags.json` files by itself; asset files are never touched and scans themselves write nothing in the library. A file renamed or moved inside the library keeps its tags, also when that happened while the app was closed. Swapped or renumbered names in one folder are followed. A tagged file deleted outside the app loses its entry after at least a minute on drives whose file IDs the app trusts (local APFS or NTFS outside untested sync folders), and after 7 days elsewhere. Removed tags are kept for 30 days on this computer and come back if the file does. When the app is unsure (two possible matches, a changed extension, an unreadable folder, a file this computer never saw), the entry stays Missing and you can use Reconnect metadata or Remove missing entry. The line under the scan summary says what changed. The exact rules are in the [metadata format](docs/metadata-format.md#automatic-cleanup-of-moved-and-deleted-items).

This is implemented and covered by automated tests but has not yet been run in the real app. Changes made on another computer, Windows sync folders, Dropbox and CloudMounter are untested.

Export metadata opens native save picker for one new JSON backup file. Backup contains scanned assets, issues, parsed metadata and exact readable sidecar bytes, including malformed sidecars. Existing destinations refused to protect ordinary files. Backup is recovery record, not a live replacement catalog.

**Import JSON backup** loads the tags and notes of such a file back into the active library. The app matches each entry by its ID, then by its exact path, and first shows what would change; nothing is written until you confirm. **Keep and add** leaves current tags and notes in place and adds what is missing. **Replace** makes them those in the backup. Entries whose file no longer exists, or that can't be matched safely, are skipped and listed. Only the JSON sidecars are written, never your files. **Undo** below the list takes the latest import back until your next action or until the app closes. To be able to go back later, use **Export current metadata first** in the dialog, and note that entries added by an import stay even if you import that export with Replace. To bring back only some items, right-click a file, a folder or a selection in the list and choose **Restore from backup…**: only these items change, a folder with everything in it, and **Replace** is preselected. Chosen items that the backup doesn't have stay as they are and are listed. A backup also holds the library's saved searches and pinned categories, and the import brings them back: missing ones are added, and a saved search with the same name keeps your filters with **Keep and add** and gets those in the backup with **Replace**. None is ever deleted. The same goes for your tag colors, your favorite folders and the groups that allow only one tag per item. Other settings are not part of a backup. A backup contains the names and text of your saved searches, so keep that in mind before you pass one on.

Select multiple rows and use Bulk tags. The dialog lists the tags the items have now, each with **Add to all** and **Remove**, and boxes for others; Cancel writes nothing. Confirm changes invokes native preflight for every target before any write. Changes sharing one sidecar are merged and replaced once. Across directories this is not a transaction: if later replacement fails, earlier completed rows stay saved and error reports applied count. No silent rollback of synced metadata.

**Favorites** in the sidebar holds the folders you use most: right-click a folder and choose **Add to favorites**, or press **+** for the open one. Items can be dragged onto a favorite. A folder renamed or moved in the app stays a favorite.

The search box matches item names and notes, in the open folder and below unless the switch beside it says **This folder only**. Tags that contain what you type are offered above the list; a click filters by one. Filter required tags from the sidebar using All (AND) or Any (OR), exclude tags from a tag's right-click menu, pin a category (the part of a tag before its first colon, such as `category`) to the top of the tag list from its right-click menu or its group header's (also ContextMenu key and Shift+F10), and limit kind to files/folders. Clear filters resets the name text, tags, match mode and kind; the box's X clears only the name text. Save current filters (name text, tags, view, mode, kind) with a name. Saved searches from earlier versions that looked for folder paths (`"Models/Gear"`) can't match a name, so the sidebar offers to update them to the last path segment (`"Gear"`) or leave them for the session. Saved searches scoped per registered library; create, explicitly update/overwrite, rename preserving filters, or confirm deletion. Stored in app-data settings, never library manifests. Restart restores searches; deleting search does not change assets.

### Remove a tag everywhere, or find what has none

To get a single file or folder out of a ZIP file, point at it in the list of contents and choose the unpack button. It goes beside the ZIP file.

A search can also find ZIP files by what is in them: while you search, choose **Look inside** above the list. The app reads only their lists of files, and remembers them until it is closed.

To give other items the same tags, choose **Copy tags** in the right-click menu of an item, select the others and choose **Paste tags**. They keep the tags they have.

Right-click a tag or a tag group in the sidebar to give it a color. The color of a group holds for all of its tags that have none of their own. Colors stay on this computer.

Some groups say one thing about an item, for example `status:to-print` or `status:printed`. Right-click such a group and choose **Only one status tag per item**; adding one of its tags then takes the other off. Items that have two already keep them until you add a tag.

Right-click a tag in the sidebar and choose **Remove tag … from all items…** to take it off every item of the library after a question. The right-click menu of a tag group does the same for all of its tags. **Undo** below the list brings them back. Missing items and items with a metadata problem keep their tags, and saved searches stay as they are.

To tag many files at once whose names already say it, such as `dragon_pla_printed.stl`, select them, right-click and choose **Tags from names…**. It finds tags that the library already uses and shows every match before anything is saved.

**Find similar tags**, the button beside the heading **Tags** in the sidebar, lists tags that may be the same one written in two ways, such as `petg` and `pet-g`. Choose the one to keep, look at what changes, and confirm; you can undo it.

Right-click a group, such as `status`, and choose **List items with no status tag** to find what you have not sorted yet, or **with any**. This can be saved as a search. From 12 tags on, **Find a tag** narrows the list down. While a filter is on, the number beside each tag says how many of the found items have it.

### Rename a tag or prefix group

Right-click a tag in the sidebar TAGS panel, or focus it and press the context-menu key or Shift+F10, and choose **Rename tag** to rename that exact tag. A prefix group (the text before the first `:`) offers **Rename prefix group** from the same menu on any `prefix:value` tag and from the group header; it replaces only the prefix and keeps everything after the first colon, so `status:printed:large` becomes `state:printed:large`. A plain tag spelled like the prefix is not touched. The dialog starts with the current name. Nothing is read or written until you choose **Preview**.

Preview is a fresh, cancellable, read-only scan of the whole active library including subfolders, not only the folder you are viewing, even though the sidebar lists only the tags of the open folder and below. It reports files, folders and sidecar files separately, whether the new name already exists, rows that cannot be renamed and rows whose metadata cannot be read. Missing and metadata-blocked rows are never changed; each is listed with its reason. Preview creates no sidecars or UUIDs and saves no settings. Renaming onto an existing tag merges the rows without duplicate tags.

Confirm rewrites each affected sidecar once, one after another, and changes only tags: asset files and paths, UUIDs, notes, unknown fields and unrelated entries are kept. If a write fails, sidecars already written stay renamed, the failing one and the rest are not attempted, and the result lists the committed, failed and unattempted rows exactly. Saved searches for the library and the active query are rewritten only after every eligible sidecar was written, so after a partial result they keep the old name and filters for the old tag no longer match rows that already moved. Choose **Preview remaining rows** to rename the rest.

Queries are rewritten with the app's own query parser: required and excluded tags change, name text does not. If the new name would change a query's meaning (for example, it starts with a quotation mark or a minus sign), the rename is refused before any preview and the dialog names the saved search or the active query that blocks it. Merging into an existing tag also changes what a migrated search matches: an excluded term such as `-status:printed` that becomes `-state:done` also excludes rows that already had `state:done`, and the dialog says so.

There is no rollback across folders. **Undo** below the list takes the latest rename back, also one that stopped halfway, but only until your next action or until the app closes. To be able to go back later, export a JSON backup before the rename and import it with **Replace**. That restores tags and notes, and saved searches as they were in the backup.

If every sidecar was written but saving the saved-search update failed, the renamed tags stay renamed, saved searches and the active query keep the old name, and the dialog offers a retry of only that update. The retry is held in memory: it ends when the app closes, the library is removed or a later rename replaces it. **Dismiss notice** clears only the notice in the window, not the held retry. There is no persisted retry; after a restart, correct the saved searches by hand.

An unresolved partial or settings-failed rename blocks installing app updates. The notice clears on a complete retry, when you undo the rename, when you change library, or through **Dismiss notice**, which is offered only once a retry preview shows nothing left to migrate or the retry is rejected. If rows keep failing, updates stay blocked until you switch library or restart the app.

Status: shipped in v0.5.0. RENAME-01 to RENAME-15 of the [manual test plan](docs/manual-test-plan.md#tag-and-prefix-group-rename-acceptance) were run in the native app on Apple Silicon macOS on 2026-11-06; RENAME-01 and RENAME-03 only partly. Not run on Windows 11 or Intel macOS.

The app provides twenty named themes in a responsive swatch grid; each swatch previews the theme's frame, sheet and accent: Workshop (default), Coral, Lavender, Ocean, Mint, Sunset, Stone, Midnight, Rose, Peach, Ember, Amber, Meadow, Lagoon, Glacier, Sky, Cobalt, Iris, Plum and Aurora. The original eight preset IDs remain valid with redesigned palettes; twelve presets were added. Fourteen themes use light surfaces and six use dark surfaces. Choice is explicit rather than following OS appearance, and persists in app-local settings across libraries and restarts only after native save commits. Changing theme does not rescan the catalog, clear filters/selection or write sidecars. Failed settings save keeps the previous theme. Browser preview shows the picker disabled because persistence requires desktop.

Unsigned prerelease [v0.2.0](https://github.com/minhtrancmvn/tag-based-asset-manager/releases/tag/v0.2.0) was published from merged PR #4 at exact source commit `f63186fd9db9502266c98320905dd71645c5bd20`; v0.1.0 remains unchanged. Apple Silicon macOS source acceptance committed all 20 themes and verified restart restored final Aurora selection, minimum-window layout, Right Arrow focus-only behavior, Return commit and Escape dismissal/focus restoration. Exact Tab focus destination and Windows native UI remain unverified. Older eight-theme builds cannot load the twelve new IDs; before downgrade, select an original preset or restore a compatible app-data backup while the app is stopped. See [release readiness](docs/release-readiness.md). v0.2.0 is an unsigned prerelease, not stable or signed distribution.

## Opening a downloaded macOS build

Release builds are not signed or notarized, so macOS blocks the downloaded app; it may say the app is damaged or cannot be verified. Download the `.dmg` (or `.app.zip`) and `SHA256SUMS.txt` from [Releases](https://github.com/minhtrancmvn/tag-based-asset-manager/releases) into the same folder and check the download first:

```sh
cd ~/Downloads
shasum -a 256 -c --ignore-missing SHA256SUMS.txt
```

Continue only if your file reports `OK`. Copy the app to Applications, then remove the download quarantine flag from the app and everything inside it:

```sh
xattr -dr com.apple.quarantine "/Applications/Tag-Based Asset Manager.app"
```

Open the app normally afterwards. If you keep it somewhere other than Applications, use that path instead.

## Prerequisites

- Node.js 24.x (milestone development used `v24.19.0`).
- pnpm 12.x (milestone development used `12.4.2`).
- For the desktop shell: Rust stable toolchain (`rustup`, `cargo`, `rustc`) and the platform prerequisites below.

### Windows 11

Install Microsoft C++ Build Tools with the **Desktop development with C++** workload. Install the Microsoft Edge WebView2 Runtime if it is not present. Install Rust using rustup and select the MSVC toolchain. Follow the current [Tauri v2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows).

### macOS (Apple Silicon and Intel)

Install Xcode Command Line Tools with `xcode-select --install`. Install Rust using rustup and ensure `cargo` and `rustc` are on `PATH`. Follow the current [Tauri v2 macOS prerequisites](https://v2.tauri.app/start/prerequisites/#macos).

For Homebrew-managed Rust on macOS, install rustup and expose its keg binaries first:

```sh
brew install rustup
export PATH="$(brew --prefix rustup)/bin:$PATH"
rustup toolchain install stable
rustup default stable
```

The active Homebrew prefix resolves correctly on both Apple Silicon and Intel. Add the `PATH` line to your shell startup file to keep it across terminals. Confirm setup with `rustup --version`, `cargo --version`, and `rustc --version`. Rustup can also be installed from the official rustup installer; follow [Tauri macOS prerequisites](https://v2.tauri.app/start/prerequisites/#macos).

## Install and run

From the repository root, install exactly the dependency versions recorded in `pnpm-lock.yaml`:

```sh
pnpm install --frozen-lockfile
```

Run the frontend preview in a browser:

```sh
pnpm dev
```

Vite serves at `http://localhost:1420`. This is frontend-only; it does not launch the native desktop shell.

Run the desktop shell after installing platform prerequisites:

```sh
pnpm tauri dev
```

Release builds run one copy of the app at a time: opening the app again brings the existing window forward. `pnpm tauri dev` is not limited this way.

## Checks and production build

```sh
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

`pnpm test` runs Vitest. `pnpm build` runs TypeScript checking and creates the Vite production assets in `dist/`. Current verified/deferred platform gates are consolidated in [release readiness](docs/release-readiness.md); chronological verification and failures appear in [progress log](docs/progress-log.md). GitHub [Windows checks](.github/workflows/windows-checks.yml) runs frontend/Rust tests, build, fmt, strict Clippy and unsigned NSIS packaging; CI success does not establish interactive native acceptance or signed distribution.

## Build and package

`pnpm build` produces frontend assets in `dist/`; it does not produce a distributable desktop installer by itself. To build Tauri bundles for the current host platform after installing that platform's prerequisites, run:

```sh
pnpm tauri build
```

Tauri writes release executables under `src-tauri/target/release/` and platform bundles under `src-tauri/target/release/bundle/`. For an executable without installer bundles, use `pnpm tauri build --no-bundle` (verified on Apple Silicon). Windows and macOS packaging must be built and validated on their respective supported host environments; no signed release artifacts or signing configuration are supplied by this milestone. For Intel macOS from Apple Silicon, install `rustup target add x86_64-apple-darwin` and use `pnpm tauri build --target x86_64-apple-darwin`; cross-target output is under `src-tauri/target/x86_64-apple-darwin/release/`. Intel macOS cross-build and Windows CI build/tests/unsigned NSIS packaging have passed; Intel hardware runtime and Windows manual installer/UI acceptance remain unverified. Apple Silicon macOS application bundle verified with `pnpm tauri build --bundles app`; unsigned output at `src-tauri/target/release/bundle/macos/Tag-Based Asset Manager.app`. This is not signed/notarized distribution; manual native integration acceptance still required. DMG installers can be requested via `pnpm tauri build --bundles dmg` on macOS, Windows NSIS via `pnpm tauri build --bundles nsis` on Windows host; local unsigned DMG integrity/copy/launch checks and Windows NSIS CI packaging passed, but signed/quarantined installer acceptance remains open. See [release readiness](docs/release-readiness.md) for exact evidence and deferred gates.

### Automated releases

Every push to `main` that passes [Windows checks](.github/workflows/windows-checks.yml) triggers the [Release](.github/workflows/release.yml) workflow:

1. Picks the next version from commit subjects since the latest `v*` tag: `feat!:` or a `BREAKING CHANGE:` footer bumps major (minor while the version is `0.x`), `feat:` bumps minor, anything else bumps patch. Use conventional PR titles; squash-merge subjects decide the bump.
2. Builds unsigned Apple Silicon `.dmg`/`.app.zip` and Windows x64 NSIS packages from the tested commit with that version applied, and checks both builds used the same source tree.
3. Commits `chore(release): vX.Y.Z` (the four version files) to `main`, fast-forward only, then publishes a GitHub prerelease tagged `vX.Y.Z` with the packages, `SHA256SUMS.txt` and generated notes. Releases are never marked latest.

To choose a version yourself (for example `1.0.0`), raise it in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock` in the PR; a file version above the latest tag is released as-is. If `main` moves while a release is running, that run skips or fails without publishing, and the newer run releases everything. Version script tests: `node --test 'scripts/*.test.mjs'`.

### In-app preview updates

Updater-enabled desktop builds check once per launch without opening a dialog, plus a topbar **Check for updates** action. **Download and install** requires explicit confirmation; **Later** downloads nothing. Preview updates target macOS Apple Silicon and Windows x64. Active operations, scans, unsaved drafts and an unfinished [tag rename](#rename-a-tag-or-prefix-group) must finish or be cancelled before installation; the app closes/restarts after verified installation. Updates do not rescan or rewrite libraries.

Source builds without `TAURI_UPDATER_PUBLIC_KEY` show updates unavailable and make no updater requests. Release automation requires a matching protected updater signing key before publishing the preview feed. These signatures are mandatory and separate from Windows Authenticode and macOS Developer ID/notarization; packages remain unsigned at OS level. Existing v0.4.0 installations need one manual installation of the first updater-enabled build. Packaged upgrades on either OS remain unverified; source tests do not establish upgrade acceptance.

## Architecture and safety boundary

- `src/App.tsx` renders library/table/error states; `src/catalog.ts` remains pure query/filter/sort logic.
- `src/useLibrary.ts` manages native library lifecycle and ignores stale scan results/progress after switching, removal or unmount. `src/native.ts` is the typed invoke/Channel bridge; `src/types.ts` mirrors native DTOs.
- `src-tauri/src/backend.rs` owns native folder picker, approved roots, settings persistence and off-thread scanning. `tauri-plugin-dialog` is used from Rust only; no frontend dialog or filesystem permission granted.
- Webview sends library IDs, never arbitrary scan paths. Rust canonicalizes approved roots and rejects traversal, links/junctions/reparse entries and changed canonical paths. Symlinked directories are not followed. Skipped/unreadable entries surface as issues.
- Scans inspect directory listings, file attributes and JSON sidecars, never asset contents. Explicit single-item tag edits normalize/merge metadata and atomically replace only corresponding sidecar with same-directory temporary file. Existing UUID, notes, unknown fields and stale entries retained. Malformed metadata blocks writes; changed target revisions reject stale edits. Tagging never renames, moves, deletes, uploads or duplicates assets. Only the explicit Rename, Move and Delete commands change where an asset is. Rename and Move never replace an existing item, and Delete, the only removal path, uses the Trash. Bounded preview is the only in-app asset-content read path. Settings writes—including saved-search query/view/mode/kind—remain app-data only. Export alone authorizes one native-selected new backup path outside libraries; no generic path write command exposed. Grouped bulk edits use same validation/write pipeline; every target preflighted before first sidecar replacement.
- `src-tauri/src/tag_rename.rs` owns rename preview and apply. A fresh read-only scan binds a native-held preview; apply accepts only its opaque ID, rechecks the bound revisions and sidecar bytes, and runs under the native operation mutex. Query rewriting for saved searches and the active query exists only in `src/tagRename.ts`, built on the `src/catalog.ts` tokenizer; native code stores query text opaquely.
- `src-tauri/src/manifest.rs` owns strict manifest parsing, normalization, revision and atomic write logic; backend selects approved owners and supplies scanned metadata DTOs.
- Vite/Tailwind build the frontend; Vitest tests DTO bridge, asynchronous lifecycle, catalog and UI; Rust tests cover settings and scanner safety.

**Kind**, above the list, shows only files of one type: 3D models, print files, pictures, documents, videos, or ZIP and other archives. It works together with tags and the search, and a saved search remembers it.

A web address in the notes of an item is a link in the details panel. A click shows the full address and asks before the browser opens it.

For a downloaded file, the details panel says **Downloaded from** with the website, as far as the browser noted it on this computer. **Add to notes** keeps the address with the item's tags, because that note of the browser can get lost when the file is copied or synced. Files unpacked from a downloaded ZIP file name the same website.

For print files (`.gcode`, `.gco`, `.g` and `.bgcode`), the preview shows what the slicer noted in them: print time, filament with weight and length, layers, nozzle, printer and slicer, and its picture of the print, which is on the card too. **Show G-code** shows the beginning of the file itself. PrusaSlicer, OrcaSlicer, Bambu Studio, Cura and Simplify3D write such notes. OpenSCAD files (`.scad`) are shown as text.

For tags you use all the time, right-click the tag in the sidebar and choose a **Key** from 1 to 9. That key then adds the tag to the selected items, or takes it off when all of them have it. It works in the preview window too, which shows the file's tags: open the first untagged file with Space, press a key, go on with the right arrow.

Saved searches in the sidebar show how many items they find right now. The one in use is marked; click it again to turn it off.

3MF files show their title, designer, license and description, and how they were sliced. **Add designer to notes** puts that where search finds it. FreeCAD (`.FCStd`) and uncompressed Blender (`.blend`) files show the picture that was saved with them.

3D scans (`.ply`) and `.glb` models are drawn like STL files, in the details panel and on cards.

Select a folder to see what is in it: how many files of each type, how many without a tag, and the tags used most. Click one to open the folder with that filter. **Edit tags of … files inside…** in the right-click menu tags everything in a folder at once, and **Tags from names…** can also look in the names of the folders.

A tag group such as `status:` or `material:` can have a column of its own in the list: right-click its heading in the sidebar and choose **Show as column**. Click the column heading to sort by it; cards can be sorted by it too.

Undo has several steps for tags and notes. After one is taken back, the line below the list names the edit before it, and **Undo** or Cmd/Ctrl+Z takes that back too, up to 20 edits. A rename, move or Delete can only be undone while it is the latest change.

**Cmd+K** or **Ctrl+K**, or **Go to…** in the sidebar, opens any folder, file, tag or saved search by a part of its name. Words can also be from the folders above, such as `dragon wing`. Before you type, it lists what you opened last. Before you type, it lists your favorite folders and saved searches. It also runs what the app can do: type `duplicates`, `sort`, `cards` or `dark` and press Enter.

With several items selected, the details panel lists all their tags. A tag that only some of them have shows how many; **+** adds it to the others and **×** takes it off. The box below adds a new tag to all of them. Changes are made at once, and **Undo** takes them back.

For a file, the details panel lists what **belongs together** with it: files with the same name and another type, and print files and pictures named after a model, such as `Dragon_0.2mm_PLA.gcode` for `Dragon.stl`, wherever they are in the library. Click one to go to it. **Add its tags to N files** gives them the tags of the selected file.

The list can show a small picture of each file beside its name, the same one as on the cards: turn on **Pictures beside names** in the menu that chooses the columns.

To put loose files of one model into a folder of their own, select them and choose **Move to a new folder…** in the row menu: the folder's name is suggested from what their names share.

The preview window also has the box for tags: press Cmd/Ctrl+T, type a tag and press Enter. Enter in the empty box goes on to the next file, so a whole folder can be tagged without leaving the large picture.

A folder's card shows the first pictures in it, also from its subfolders when it has none itself. Right-click a file and choose **Use as folder picture** to show only that one.

The two magnifier buttons above the cards make them smaller or larger.

Below the tags of a selected item, and in its preview window, dashed tags are suggestions for one click: tags of the library that stand in its name or its folders' names, the filament a sliced file names, and what the files beside it have. The window for adding and unpacking files offers them too.

Multi-color 3MF projects (Bambu Studio, OrcaSlicer, PrusaSlicer) and GLB models are shown in their colors, in the preview and on the cards.

**Folders** in the sidebar unfolds to a tree of all folders. Click one to open it, right-click it for its menu, or drag items onto it.

In the preview window a 3D model can be looked at from the front, the side, above and below, turned when it lies on its back, and measured between two points.

Select two files and choose **Compare…** to see them side by side: 3D models at the same scale and turned together, with what differs in date, size and tags.

A Bambu Studio or OrcaSlicer project with several plates lists them with their picture, name, print time and weight.

**Find empty folders** lists folders without a single file, to move those you no longer need to the Trash.

The preview window shows a file's notes above it.

While nothing is selected, the details panel shows what the open folder contains, and each line filters the list.

Closed 3D models show their volume and what they weigh in solid PLA.

**Sort into folders by tag…** in the row menu of several items moves them into one folder per tag of a group, such as `category:toys` into `toys`. You see and can change the folder names first, and one Undo brings everything back.

**Tag files by folder name…** in the row menu of folders gives all files in `Toys` the tag `category:toys`, and the same for every other chosen folder. You choose the group and can change each name first. Files that already have a tag of that group keep it.

Does a model's card show it from behind, or lying on its face? Turn it in the preview window and press **Use on card**: its card, its picture in the list and the card of its folder then show it from there.

Canonical tags live in per-directory sidecars, never app-local catalog paths or database. Scan row IDs remain path-derived UI identifiers; `metadataId` is persistent manifest UUID. New folder tags use local `.` entry. Legacy parent-owned folder entries honored when no self-entry exists; both-present ownership conflicts block writes. See [`docs/metadata-format.md`](docs/metadata-format.md). Path-based checks protect against stable symlink escapes but are not a sandbox against a hostile process racing filesystem substitution between validation and native operations. Do not scan untrusted folders undergoing hostile concurrent mutation. Strong handle-relative traversal is a later hardening item. Removing registration stops future requests and discards its frontend results, but a scan already running can finish reading its previously approved root; it cannot restore removed registration.

## Search examples

- Type `dragon flexi` in the search box: names holding both words, in any order and any case, such as `Flexi Dragon.3mf`. Folder names in the path don't count.
- Type `dragon petg`: each word may be in the name or in the item's notes. What was found through its notes shows that part of them.
- Check `animal` and `flexi` in the sidebar: require both exact tags `category:animal` and `style:flexi`.
- Right-click `printed` and choose Exclude tag status:printed: hide items with that exact tag.

The search box edits only the text for names and notes; tags come from the sidebar and never appear in the box. Saved searches store both in one query string, where tags are unquoted tokens (`category:animal -status:printed`; a space inside a tag is written `\ `, as in `households:desk\ clamp`) and that text is quoted (`"flexi dragon"`). Required tags default to AND; Any mode matches at least one required tag. Excluded tags and the text remain mandatory in either mode. No required tags means no positive tag restriction. File/folder kind and Untagged/Needs attention views combine with query. Example `category:animal style:flexi -status:printed` matches unprinted flexi animals in loaded sidecar metadata. Clicking a chip adds its exact required tag without changing row selection.

## Known limitations

MVP supports single/bulk sidecar tags, saved filters, native file integration and metadata recovery/export. No replacing or clearing notes of several items at once, and no permanent delete. Watching for outside changes is a hint, not a guarantee: a Windows library folder that is renamed, or deleted and recreated, can stop sending changes without telling the app, and macOS reports no watcher errors after it starts, so the periodic rechecks are what keep the list current in those cases. A check on a volume that stops answering (for example a network share that drops) can wait inside a file system call until the system gives up; until then the list stays as it was, no further background check starts, and installing an update is refused. Theme choice and window layout (list or cards, sort order, panels, columns) persist locally. Cross-platform usability still needs manual Windows/Intel/OneDrive acceptance before release. Backup create-only publication needs hardlink-capable local filesystem (APFS/NTFS); unsupported destination filesystems return visible error, no overwrite fallback. Bulk replacements atomic per directory, not whole library; partial errors intentionally preserve completed writes and require review before retry. Tag rename follows the same rule and keeps its saved-search retry in memory only. Missing entries cannot reliably reveal original file/folder kind; displayed file until later repair. Automatic cleanup never reads file contents and never merges conflict copies. Edits compare metadata snapshots before replacement, but cannot fully exclude external changes during final check/rename gap; OneDrive is synchronization transport, not cross-process transactional lock. Scan results arrive as one final recursive array with intermediate progress; the current-folder table is virtualized, but initial traversal and sidecar loading can still take time on large or synced libraries. Stop requests cooperative cancellation rather than terminating an in-progress OS read. Selection and filters are session-only. Links and Windows reparse points are skipped, including OneDrive Files On-Demand placeholders; make intended assets locally available where provider marks them as reparse entries. No cloud APIs used. Non-Unicode filesystem names are reported/skipped rather than converted to ambiguous paths. Windows 11, Intel macOS, signing and cross-OS OneDrive synchronization require manual verification. Browser smoke does not prove native picker/WKWebView interaction.

## Documentation

- [Metadata format and target design](docs/metadata-format.md)
- [Manual test plan](docs/manual-test-plan.md)
- [Milestone progress log](docs/progress-log.md)
- [Release readiness](docs/release-readiness.md)
- [Release build ledger](REALEASE.md)
- [Product backlog](docs/product-backlog.md)

Metadata document specifies current sidecar schema and future reconciliation limits. Progress log records actual verification rather than assuming all platforms tested.

## Code signing policy

**Status:** SignPath Foundation application rejected on 2026-10-30. No SignPath signing is integrated. Windows installers remain unsigned; macOS packages are not signed or notarized.

Windows release binaries are built from this repository by the [Release workflow](.github/workflows/release.yml) on GitHub-hosted runners. Tauri updater signatures are a separate integrity requirement and do not establish an operating-system publisher identity. See [signing handoff](docs/signpath-handoff.md) for follow-up gates.

Team roles:

- Committers and reviewers: [Minh Tran](https://github.com/minhtrancmvn)
- Approvers: [Minh Tran](https://github.com/minhtrancmvn)

Privacy policy: updater-enabled desktop builds check the public GitHub-hosted preview manifest once per launch and on **Check for updates**. Requests expose ordinary network metadata such as IP address and updater user agent, but never library paths, asset names, tags, notes or settings. Package downloads occur only after **Download and install** confirmation. Builds without an embedded updater public key make no updater requests. Other native library operations remain local. Usage data is off by default. If the user opts in, named interaction events go through a Cloudflare Worker to Google Analytics; file names, paths, tags, notes and search text are never sent.

## License

[MIT](LICENSE) © 2026 Minh Tran. Third-party components: [notices](THIRD-PARTY-NOTICES.md).

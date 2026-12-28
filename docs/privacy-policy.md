# Privacy Policy

Tag-based Asset Manager. Effective December 28, 2026.

Tag-based Asset Manager is a desktop app that catalogs and tags files in folders you choose. It sends no information about how you use it unless you say yes, and even then it never sends your file names, paths, tags, notes or search text. It does not sell personal data.

## What the app stores, all on your device

- App settings: the folders you add as libraries, your saved searches and pinned categories, your theme, the sound and subtitle language you last chose in the video player, your usage data choice and, if you said yes, a random ID, kept in the app's own data folder on your computer.
- A copy of each library's last catalog (the file and folder names, paths, sizes, dates, tags and notes the app shows), kept in the same data folder so the next start can show it before the scan finishes. It never leaves your computer and is deleted when you remove the library from the app.
- Small pictures of your photos, PDFs, videos and 3D models, as shown on the cards, kept in the app's cache folder on your computer so the next start can show them at once. They never leave your computer. They stay there when the app is closed, also for files on a drive you have unplugged. The picture of a file you deleted, moved or changed is removed after the next scan that can read the whole library, and all pictures together take at most about 500 MB.
- Where you stopped a video of 5 minutes or longer, so it can continue there. The app keeps this for the 200 videos watched most recently, in its own data folder on your computer. For each video it holds the app's ID for the library, a code calculated from the library, the file's size and its last-changed time, the place, the video's length, and when you last watched it. It holds no name and no path, but someone who has this data and the video could find out that it was watched and how far. It never leaves your computer and is not part of a backup. **Start from the beginning** under the player deletes the place of that video, and so does watching it to the end.
- Tags and notes: kept in `.asset-tags.json` files inside the folders you tag. The app also keeps copies of them in its own data folder, as described here.
- Details of tagged items, so tags can follow a renamed, moved or returning file. One file per library, in the app's data folder. It never leaves your computer and is never written into your folders. It holds:
  - for the library: a format version number, the app's ID for the library, the library folder's path, an identifier of the drive, and whether the first full scan is done;
  - for each tagged item: its folder and name inside the library, whether it is a file or folder, its size, its last-changed time, the file ID your system gave it (only on drives where the app trusts that ID), everything in its tags entry (its ID, tags, notes and any other fields in the tag file), the tag file's last-edit time, whether the app has seen the item at that place, when it first found the item missing, when it first found another tagged file under its name, where the app was moving its tags if that move was interrupted, and when it first found the tag file gone;
  - for each copy of removed tags: the same details, when the copy was made, and when something was first seen again at the old place;
  - for every file and folder the app has seen, apart from those whose name, or a parent folder's name, starts with a dot: a short code calculated from its path, and when the app first saw it. The name itself is not written in this list, but someone who has this data and guesses a name could check the guess.
- Backups: JSON files written only where you choose when you export. A backup contains the library's name and folder path, the details of its files and folders that the app shows (names, paths, sizes, dates, tags and notes), the content of its tag files, and the names and text of the saved searches and the pinned categories you made for that library. Anyone you give a backup to can read all of this.

## Usage data, only if you say yes

The app asks once. If you say no or close the question, no usage data is sent.

If you say yes, the app sends:

- Actions you take, and when: opening the app; editing tags; renaming tags; saving, using or deleting a saved search; previewing a file; exporting a backup; reconnecting a file or removing a missing one; moving items to Trash or the Recycle Bin; opening a file or folder, showing it in its folder or copying its path; adding, removing or switching libraries; moving between folders; using search; clicking a tag to filter; using filters; sorting; hiding the details panel; and changing theme, including which theme you picked.
- The time between your actions, and when each session started.
- A rounded library size, such as "1,000 to 10,000 items".
- App version, whether you got the app from GitHub or the Microsoft Store, and operating system.
- Your country, worked out from your IP address as described below.
- A random ID created when you say yes.

It never sends file or folder names, paths, tags, notes, search text, file contents, or your name or contact details.

The data is used only to understand which features are used and decide what to improve. It is not used for advertising.

**Who receives it.** The app sends it encrypted over HTTPS to a small service the developer runs on Cloudflare. That service uses your IP address to work out your country, then passes the events and country to Google Analytics without your IP address. Cloudflare and Google handle this data under the [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/) and the [Google Privacy Policy](https://policies.google.com/privacy). It is not shared with anyone else.

**How long it is kept.** Google Analytics keeps event data linked to the random ID for 14 months. Totals in standard aggregated reports, such as how many times a feature was used in a month, are not affected by that limit and can be kept longer.

**Your choices.** You can see or change your choice anytime with **Usage data** at the top of the app. Turning it off stops sending, discards anything not yet sent and deletes the random ID from your device. If the app can't save that choice, it tells you, and stops sending until the app closes; the random ID stays on your device until the choice is saved, and sharing resumes the next time the app opens unless the choice is saved first. If you install both the GitHub and Microsoft Store editions, each keeps its own choice. The app doesn't show the ID and collects no name or contact details, so the developer can't look up your past events; they expire as described above.

## What the app does not do

- No account or sign-in.
- No advertising or crash reporting.
- Apart from usage data you agree to share, nothing is sent to the developer or to third parties.
- With usage data off, the Microsoft Store edition makes no network requests of its own; the Microsoft Store delivers its updates. The edition downloaded from GitHub checks GitHub for updates when it starts and when you ask; that request contains no data about you or your files, and GitHub receives standard connection details such as your IP address under the [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

## Access to your files

The app reads only the folders you add and a backup file you choose to import. It renames a file or folder, or moves it to another folder of the same library, only when you ask. It writes tag files in those folders when you edit, rename, move, delete or import a backup, and it also updates them by itself after a scan: it moves tags to a renamed or moved file, removes the entry of a deleted file, and puts removed tags back when the file returns. It writes a backup file where you choose, copies a file path to the clipboard when you ask, opens files and folders in other apps when you ask, and moves items to the Recycle Bin or Trash only after you confirm. It never changes the contents of your files other than these tag files, and it does not read file contents to recognize a renamed file.

## Microsoft and Windows

The Microsoft Store and Windows components the app relies on, such as Microsoft Edge WebView2, handle downloading, installation and updates under the [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement).

## Removing your data

Removing a library in the app deletes its saved searches from the app's settings, its saved catalog, the small pictures of its files, the places where you stopped its videos, and the details of tagged items described above. Deleting the `.asset-tags.json` files in a folder removes its tags from that folder, but copies in the app's data folder outlive the deleted file.

When the app removes a file's tags, or a tagged file's folder or tag file disappears, the app keeps a copy of the name, tags and notes for 30 days so they can come back. Older copies are deleted the next time the app scans that library, unless the file is back in the same place. Removing the library deletes them at once; if the file that holds them can't be deleted at that moment, for example because another program has it open, the app deletes it the next time it starts.

Some limits apply to those copies. If only the tag file disappears and the file is still there, the app keeps the details for 30 days but does not put the tags back by itself. A copy older than 30 days is also kept while its old folder or tag file can't be read. Nothing is deleted while the app does not scan the library. Tags you remove with **Remove missing entry** are not kept as a copy, and the remembered details are deleted at the same time. If that fails, the app says so. To delete this data, remove the library in the app; do not rely on uninstalling to delete it.

Turning off usage data deletes the random ID once the choice is saved. You can uninstall the app at any time.

## Children

The app does not knowingly collect personal data from children. Usage data is sent only if someone says yes, and it contains no names, contact details or file information.

## Changes

Changes to this policy are published at this page.

## Contact

Open an issue at <https://github.com/minhtrancmvn/tag-based-asset-manager/issues>.

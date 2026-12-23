# Preview extensions and remembered layout

Status: layout and source commit are built; everything under "To build" is a proposal awaiting the owner's approval (2026-12-24).

## Built

- **Remembered layout.** List or cards, sort order, open panels, visible columns and column widths come back at the next start. They live in `layout.json` in the app's data folder, not in `settings.json`, so saving a column width never waits for a scan and never counts as a library change. Filters, the open folder, the selection and collapsed tag groups are not remembered. A damaged file counts as nothing remembered.
- **Source commit.** Release and Store builds show the first seven characters of the source commit beside the version, for example `Version 0.21.0 (3361652)`. Local builds show the version alone. The commit is the one the release was tested and built from; the `chore(release)` commit that carries the tag comes after it.

## What the web views can do

Measured on 2026-12-24 on macOS 27.2.1 with a `WKWebView` reading from a custom address like the app's own, and with desktop Chrome on the same Mac standing in for WebView2. WebView2 itself was not tested.

| Format | macOS web view | Chrome |
|--------|----------------|--------|
| HEIC picture | shown | refused |
| TIFF picture | shown | refused |
| MP4, H.264 and AAC (control) | plays | plays |
| MKV, H.264 and AAC | refused | plays |
| MKV, H.265 and AAC | refused | plays |
| MKV, H.264 and AC-3 | refused | picture only, no sound decoded |
| AVI, Xvid and MP3 | refused | refused |

## To build

### 1. PDF: text, search, links, passwords

All of it is in the pdf.js version already bundled. No new dependency and no change to the security policy.

- A transparent text layer over the page, so text can be selected and copied.
- A search field in the Space window: finds text in the pages the viewer offers (the first 50), shows the number of matches, and moves between them. Scanned pages without text have nothing to find, and the viewer says so.
- Links inside the document go to the page. A web link shows its full address and asks before it opens in the browser. Only `http` and `https` links work; every other kind, including files and scripts, stays inactive. Rust checks the address again before opening it.
- A password field for protected files. The password goes only to pdf.js, is never stored or sent, and is forgotten when the preview closes.

### 2. HEIC and TIFF pictures

- TIFF is decoded in Rust with the `tiff` crate (MIT, already in the lock file) and shown as PNG on both systems, first page only, with a limit on pixels checked before decoding.
- HEIC uses the Mac's own support. Windows shows a message that HEIC can't be shown there. The one permissively licensed Rust decoder found, `heifer`, was first published in October 2026, and HEVC decoding also raises a patent question that a crate license doesn't answer.

### 3. Pictures inside Word and PowerPoint files, and old `.doc` and `.ppt` files

- PNG, JPEG, GIF and WebP pictures from `.docx` and `.pptx` appear at their place in the text or on their slide: up to 20 pictures and 16 MiB in total, inside the existing unpacking limits. Linked pictures are never fetched. Windows metafiles (EMF, WMF), charts and drawings are left out.
- `.doc` and `.ppt` are read as text only, with a small reader of our own on top of the `cfb` crate (MIT, already in the lock file). Files from Word 97 and PowerPoint 97 onward; password-protected and older files get a message. Pictures in these old formats are left out.

### 4. MKV and subtitles

- On Windows, MKV goes to the web view as it is.
- On macOS, the app repackages MKV as MP4 while it streams: the picture and sound data stay unchanged, nothing is converted and no copy is written to disk. This works for H.264 and H.265 with AAC, AC-3 or MP3 sound. Other contents get a message naming what isn't supported. It uses `matroska-demuxer` (Zlib, MIT or Apache-2.0) and an MP4 index writer of our own, and is the largest piece of this plan.
- Subtitles: an `.srt` or `.vtt` file beside the video with the same name (`film.srt`, `film.en.srt`) can be turned on in the player. Subtitles stored inside an MKV are left out of the first version.

### 5. AVI: recommended to leave out

Neither web view opens AVI, and its usual contents (DivX, Xvid) would have to be converted, not repackaged. That means shipping FFmpeg, with a much larger download, its license terms and codec patents to handle, and a large parser for untrusted files to keep patched. The existing message that points to the system player stays.

## Order

PDF, then pictures (TIFF and HEIC), then Office, then subtitles, then MKV. Each is a separate commit with its own tests and rows in the manual test plan.

## Rules that stay

Approved asset IDs only, the size and time check against the scan, no HTML or script from a previewed file, no broader content security policy, nothing written into a library, no new usage events, and limits checked before anything is unpacked or decoded.

# Preview extensions and remembered layout

Status: approved by the owner on 2026-12-24, with HEIC on macOS only and AVI left out. Everything below "Built" is done.

## Built

- **Remembered layout.** List or cards, sort order, open panels, visible columns and column widths come back at the next start. They live in `layout.json` in the app's data folder, not in `settings.json`, so saving a column width never waits for a scan and never counts as a library change. Filters, the open folder, the selection and collapsed tag groups are not remembered. A damaged file counts as nothing remembered.
- **Source commit.** Release and Store builds show the first seven characters of the source commit beside the version, for example `Version 0.21.0 (3361652)`. Local builds show the version alone. The commit is the one the release was tested and built from; the `chore(release)` commit that carries the tag comes after it.
- **PDF text, search, links and passwords** (`src/pdfPages.ts`, `src/pdfSearch.ts`, `web_link.rs`). In the Space window text can be selected and copied, a search field finds text in the first 50 pages and moves between the matches, links inside the document go to the page, and a web link shows its address and asks before it opens in the browser. Only `http` and `https` links work, and Rust checks the address again. A protected file asks for its password, which goes only to pdf.js and is never stored. The details panel shows the page alone.
- **TIFF and HEIC** (`tiff_picture.rs`). Rust decodes the first page of a TIFF with the `image` crate and hands over a PNG, with a limit on pixels checked before decoding. Palette, YCbCr and grey-with-alpha TIFFs are not decoded by the crate: macOS shows those itself, Windows shows a message. HEIC uses the Mac's own support; Windows shows a message.
- **Pictures in `.docx` and `.pptx`** (`document_preview.rs`). PNG, JPEG, GIF and WebP pictures appear at their place: up to 20, and 16 MiB in total. Pictures left out are counted under the preview. Linked pictures are never fetched; Windows metafiles, charts and drawings are left out.
- **`.doc` and `.ppt`** (`legacy_office.rs`, on the `cfb` crate). Text only, from Word 97 and PowerPoint 97 onward. Known limits: headings are not marked, text deleted with tracked changes still shows, and an empty table cell may split a row. The `.doc` reader was checked with a file written by macOS; the `.ppt` reader only with files made by the tests, because no real one was at hand.
- **Subtitles** (`subtitles.rs`). `.srt` and `.vtt` files beside the video with the same name can be turned on in the player. Only files the scan saw are considered, and each is opened with the same checks as any preview. The player adds the text by script, so no address and no policy change is needed. At most 20 files of up to 4 MiB each.
- **MKV** (`mkv_index.rs`). Windows gets the file as it is. On macOS the app writes an MP4 index that points at the frames inside the untouched MKV file and serves the index followed by the file, so nothing is converted or copied. H.264 and H.265 with AAC, AC-3 or MP3 sound play; anything else is named in a message.

Where MKV differs from the approved design:

- It uses a small reader of our own instead of `matroska-demuxer`. That crate copies every frame into memory and does not say where the frame is in the file, which the index needs.
- The index takes one pass over the whole file before the video plays: 1.9 s for a two-hour film of 268 MB in an unoptimised build on this Mac's own disk. On a slow drive or in a cloud folder it takes as long as reading or downloading the file. Above 1 GiB the app therefore asks first, and choosing another video stops the pass.
- MP3 sound is labelled `.mp3` in the index. macOS finds no sound at all in an MP4 with the usual label, including one written by FFmpeg.
- E-AC-3 (Dolby Digital Plus) is not included and is named in the message.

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

## Left out: AVI

Neither web view opens AVI, and its usual contents (DivX, Xvid) would have to be converted, not repackaged. That means shipping FFmpeg, with a much larger download, its license terms and codec patents to handle, and a large parser for untrusted files to keep patched. The existing message that points to the system player stays.

## Order

PDF, then pictures (TIFF and HEIC), then Office, then subtitles, then MKV. Each is a separate commit with its own tests.

## Rules that stay

Approved asset IDs only, the size and time check against the scan, no HTML or script from a previewed file, no broader content security policy, nothing written into a library, no new usage events, and limits checked before anything is unpacked or decoded.

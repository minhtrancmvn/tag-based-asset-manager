# New folder and dragging

Two additions to [rename and move](rename-move.md): make a folder from inside the app, and move items by dragging them onto a folder. Both use the rules that Rename and Move already follow.

## New folder

- A **New folder** button in the catalog toolbar opens a small dialog for the folder on screen. The field starts with "New folder", or "New folder 2" and so on when that name is taken, and the text is selected.
- The name rules are those of Rename (`check_name`, `src/assetName.ts`).
- The native command is `create_folder(library_id, parent_id, name)`. It takes a row ID and one name, never a path, and returns the row ID of the new folder.
- The app refuses a name that is taken in any spelling the drive might treat as the same, and a name whose tags still wait on a Missing entry in that folder: the new folder would silently take them over. The system call itself never replaces anything.
- No sidecar is written. The folder gets metadata when the user tags it, as with any other folder.
- Afterwards the list is read again, filters that would hide the folder are cleared, and the new row is selected, scrolled into view and focused.
- A folder made with the name of a tagged one deleted during the last 30 days can get its old tags back from automatic cleanup, exactly as one made in Finder does.

## Dragging

- Press on a row or card, drag it, and drop it on a folder row or card, a part of the folder path, or the Up button. If the row is part of the selection, the whole selection goes; otherwise only that row, which becomes the selection.
- A drop opens the Move dialog with the folder already chosen and the Move button focused. **Nothing moves before that confirmation.** There is no undo, and a slip of the hand in a long list is easy, so one Enter is a fair price. The dialog also shows the subtitle note, errors and partial results, so dragging needs no second set of messages.
- A label beside the pointer says what is dragged and where it would go, or why the items can't be moved (the same reasons that switch off Move to… in the menu).
- Not a target: the item itself, anything inside it, and the folder it is already in.
- Near the top or bottom edge the list scrolls. Escape, leaving the window with the button released, or losing the window focus cancels.
- Background refresh and cleanup wait while something is dragged, because the rows must not change under the pointer.
- Keyboard users have Move to… in the row menu.

### Why pointer events

HTML drag and drop doesn't reach the page on Windows while Tauri's own file drop handling is on, and turning that off would let a file dropped from outside replace the page. Pointer events work the same on both systems and need no change to the configuration, the CSP or the capabilities.

## Left out

- Opening a folder by hovering over it during a drag.
- Dragging to other libraries or the sidebar. Dragging to other programs and files from other programs was added later, see [drag-out.md](drag-out.md) and [drag-in.md](drag-in.md).
- Moving at once without the dialog, and undo.
- New folder inside the Move dialog. Added later, see [move-new-folder.md](move-new-folder.md).
- A usage event for either action.

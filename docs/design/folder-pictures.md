# Pictures of folders

Status: built on 2027-01-02 on `feature/library-tools`. The owner gave six free hours and left the choice open, so the decisions below were not approved beforehand.

## Problem

A folder's card showed up to four files that lie directly in it. Models from the large sites come as a folder with `files` and `images` in it, so their card showed only a folder icon. And where many parts lie in one folder, four of them said less than the one photo beside them.

## What the user sees

A folder without pictures of its own shows those of its subfolders, one from each in turn, so a photo and a part usually both appear. **Use as folder picture** in the row menu of a file with a picture makes it the only one on its folder's card, and the same entry takes it back. With **Pictures beside names** turned on, the list shows the chosen picture too.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| How deep to look | Three levels below the folder, at most 40 folders on each | Enough for real downloads; a folder that holds the whole library shows its first models without walking through everything |
| Which folder gets the picture | The one the file is in. A folder above it without pictures of its own shows it too | One entry in the menu instead of a question which folder is meant |
| Where it is kept | In the app's data on this computer, as the file's path | It is about how the app looks, like colors and favorites. The tag files in the library stay as they are |
| The file is renamed or its folder moved | The choice follows | As favorites do |
| The file is moved elsewhere | The choice ends | It would otherwise replace the picture of another folder without being asked |
| The file is deleted | The usual pictures are shown, and the choice is back when the file is | Undo of a Delete brings everything back |
| Folders in the list | Only a chosen picture, otherwise the icon | Four pictures in that size say nothing |

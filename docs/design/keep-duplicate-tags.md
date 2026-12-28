# Keeping tags when deleting duplicates

Status: approved by the owner and built on 2026-12-28 on `feature/keep-duplicate-tags`. The app test on one Mac passed; the app was not run on Windows. See DUPLICATES-04 in the [manual test plan](../manual-test-plan.md).

## Problem

Copies of the same file often have different tags, because each was tagged at another time. **Find duplicates** ([design](find-duplicates.md)) warns when a tag exists only on the copies chosen for deleting: "Tags only on copies you delete: project:lamp". To keep that tag, one has to leave the dialog, find the staying copy, type the tag, and search again.

## What the user sees

- In a group, the warning becomes a checkbox: **Add to Models/dragon.stl: project:lamp**. It names the copy that stays and exactly the tags it gets.
- It is checked at the start. Unchecked, the old warning is shown again: "Tags only on copies you delete: project:lamp."
- The line follows the choice. When another copy stays, it names that one, and it goes away when no tag would be lost.
- The Delete dialog says what else will happen, for example: "2 tags are added to dragon.stl, which stays", or "Tags are added to 12 copies that stay".
- The line below the list then says: "Moved 3 items to Trash / Recycle Bin and added 2 tags to dragon.stl". One **Undo** brings the files back and removes the added tags.
- Notes work as today: they are not copied, and the dialog warns when they exist only on a copy that goes.

## Decisions

| Question | Decision | Why |
|---|---|---|
| On or off at the start | On | A lost tag can go unnoticed for long. An extra one is named before the Delete, easily removed, and covered by Undo |
| One checkbox for everything, or one per group | One per group | Some tags describe the place of a copy, such as `project:lamp`, and others the model. That differs from group to group |
| Which tags | Those that no staying copy of the group has, the same as in the warning | What the checkbox adds is then exactly what the warning would say is lost |
| Several copies stay | Only one gets them: the one **Choose all but one** would keep | Adding them to every copy would spread a tag to projects it doesn't belong to |
| Tags that contradict each other, such as `status:todo` and `status:printed` | Both are kept | The app doesn't know that they exclude each other. The line shows what is added, and the checkbox turns it off |
| Notes | Not copied | Two notes would have to be joined into one text. The warning stays |
| Usage event | None besides the one for Delete | It is one action |

## Approaches

1. **Two existing commands, one after the other.** The page first calls `change_tags` for the staying copies and then `delete_assets`. Both already check everything they need, and Undo has both parts too. **Selected.**
2. **One new native command for both.** It could check everything before the first change. But the tags and the entries of deleted files are in different folders' tag files, so a stop halfway would still be possible, and Delete and its undo would get more complicated.
3. **Copy the tags after the Delete.** If that fails, the tags exist only in the app's memory and its saved copies. The other order can't lose anything.

## How it works

**Delete.** Both steps run as one operation, so no refresh, cleanup or other edit comes between them.

1. The tags to add are worked out from the current rows when **Delete** is confirmed, not when the dialog opened. A second try after a failure then doesn't add them again.
2. `change_tags` adds them, with the revision of each staying copy.
3. Only when every tag is written does `delete_assets` run, with the staying copies as today.

| What happens | Result |
|---|---|
| A tag can't be written, or a staying copy's metadata changed | Nothing is deleted. Tags already added to other copies stay, and Undo offers to remove them |
| The tags are written, but no file could be moved | The tags stay, and Undo offers to remove them. The dialog can try again |
| Only some of the files were moved | As today, with the tags kept. Undo takes back what was done |
| The app closes in between | The staying copies have more tags, and nothing is lost |

**Undo.** The files come back first and the added tags are removed after that, so the tags always exist somewhere.

- The tags are removed only when every file is back. If some stay in the Trash, the tags stay too, and Undo keeps offering the rest.
- Only the added tags that are still there are removed. Other tags of the staying copy are not touched.
- If the staying copy is gone, was replaced, or can't be written, the files still come back, and a message says that its added tags were not removed.
- If a file came back without its own tags, the added tags stay on the other copy, and a message says so. Otherwise they would exist nowhere.
- When Delete has no Undo, because the app doesn't know where the system put a file, the tags get none either. Removing them alone would lose them.

## Rules

- Tags are only added to the staying copy, never removed or replaced. Its notes and ID stay, and a copy that had no tags gets its first entry as with any tag edit.
- Tags of a video's subtitle files, when those are deleted too, are not copied. They describe the subtitle file.
- A Delete from the list works as before. This belongs only to **Find duplicates**, because only there are the files known to be the same.
- A staying copy whose contents changed outside the app is found by `delete_assets`, after its tags were written. Nothing is deleted then, and Undo offers to remove the tags.

## Changes

- `src/duplicates.ts`: which tags go to which copy, and the texts. `lostText` keeps the notes and the unchecked case.
- `src/components/DuplicatesDialog.tsx`: the checkbox in each group.
- `src/components/DeleteAssetsDialog.tsx`: the sentence about added tags.
- `src/useLibrary.ts`: `deleteAssets` takes the tags to add and runs both commands in one operation; the undo runs both ways back in one operation.
- `src/deleteUndo.ts`: the remembered Delete also holds the added tags, in the form that the undo of a tag edit uses (`src/tagUndo.ts`).
- `src/App.tsx`: connecting these, and the line below the list.
- README, manual test plan, progress log, backlog, `CLAUDE.md`, and the row "Take over tags from deleted copies" in the design of Find duplicates.
- No native change, no new package, and no change to the tag files, the content security policy or the capabilities.

## Tests

- Pure: which tags are missing; several staying copies; the choice of the copy that gets them; no line when nothing is lost.
- Dialog: checked at the start, unchecking brings the warning back, and the line follows the choice.
- Hook: tags first, then Delete; no Delete after a failed tag edit; a second try adds nothing twice; Undo in the other order; tags stay while a file is still in the Trash; a staying copy that is gone; no Undo without the Delete's own.
- In the real app on macOS and Windows, on a throwaway library: two groups with different tags and one unchecked, Delete and Undo, comparing the tag files; and a tag file that can't be written.

## Risks

- A tag that belongs to a place, such as `project:lamp`, ends up on a copy elsewhere. The line names it before the Delete, and it can be turned off for each group.
- In a result with hundreds of groups, nobody reads every line. The Delete dialog says to how many copies tags are added, and Undo takes everything back at once.

## Left out

- Copying or joining notes.
- One switch for all groups. It can follow if turning off many groups becomes a chore.
- Choosing single tags of a group. The tags can be edited in the list afterwards.
- The same for a Delete from the list.

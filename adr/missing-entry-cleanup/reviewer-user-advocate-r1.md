# User Advocate Review: Automatic missing-entry cleanup

## Verdict: NEEDS_CHANGES

No blocking concern. The rules are cautious and fit the owner's decisions. The gaps are in what the person is told and in a few unspecified states. They can be fixed as wording and state changes in T7, T9 and T11 to T13. U1 to U7 should be settled in the plan before Wave 1, because U1 changes the native result type.

## Reviewed inputs

Reviewer type: `ui-design-engineer`, acting as independent User Advocate. This was a read-only source review. I did not run the app, tests or builds. Native, screen-reader and Windows behavior below is inferred from code.

The hashes of the three documents match the ones you gave:
- `W/adr/missing-entry-cleanup.md` 09477b3245757bf1ecc7884e6c05d5b0cbbcd5942c8e485b03b979f8e79e1edc
- `W/docs/design/missing-entry-cleanup.md` 38a25e85f835ccacf0787485b86efd66ae59a04661c39e7f6debfeeb79c45604
- `W/docs/design/missing-entry-cleanup-plan.md` 285e20c908d6d54bbe8127715e368b421a0b16ee72a880fdfd9c809c672d5185

W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`

Evidence inspected:
- **Read in full:** `docs/privacy-policy.md`, `docs/metadata-format.md`, `DeleteAssetsDialog.tsx`, `RemoveMissingEntryDialog.tsx`, `src/staleMessages.ts`, `src/folderBrowse.ts`.
- **Read in the relevant parts:** `src/App.tsx`, `src/useLibrary.ts`, `src/backgroundRefresh.ts`, `RecoveryDialog.tsx`, `RemoveLibraryDialog.tsx`, focus code in `CardGrid.tsx`, `src/App.css`, `src-tauri/src/milestone5.rs`, `src-tauri/src/asset_operations.rs`, the S1 results in `docs/progress-log.md`.
- **CLAUDE.md:** the project copy supplied in my context.

Missing rows have no component of their own. The two actions are inline in `App.tsx:1340` (context menu) and `App.tsx:1350` (details panel).

## Analysis

**What already works**
- Automatic work waits for dialogs, menus, notes drafts and typed tags (`App.tsx:329-343`, `useLibrary.ts:330`).
- When a row disappears, its ID leaves the selection and its tag draft is dropped (`App.tsx:412-419`). In List view, focus moves to the row now at that index (`App.tsx:648-674`).
- If the current folder disappears, the view goes to the nearest existing parent (`App.tsx:586-594`). That already happens on refresh today.
- An open notes draft is safe in practice. Notes can be edited only on a present item with valid metadata, and cleanup writes only to missing entries or items without metadata.
- An empty status region stays in the accessibility tree (`App.css:294-295`), so its first message should be announced.

**Noticeable, understandable, correctable?**
- *Noticeable:* only partly. The list shows one folder level (`App.tsx:498`), so the status sentence is the only sign of a change elsewhere.
- *Understandable:* no. The sentence has counts and no names.
- *Correctable:* a removal is, by putting the file back. A wrong lookalike move is not. The source entry is gone, moves save no recovery copy, and nothing says which file received the tags.

**While an entry waits**
- The row says only "Missing", for about 15 s, 1 to 5 minutes, or 7 days. The most prominent actions are the manual ones, and one of them deletes the tags for good.

**Second computer**
- Identical-byte writes are invisible to the person, which is right. The recovery promise is per computer, and the dialog does not say so.

## Concerns

### U1 (important): The notice never says which items changed
- **Scenario:** `a.stl` is deleted in one folder and an unrelated new `b.stl` matches its size, extension and time. The app says "Kept tags for 1 renamed item." The person is in another folder. They can't learn that `b.stl` now has the wrong tags, or that `a.stl` had them. "Renamed" also states a guess as fact.
- **Cause:** `reconcile_missing` returns counts only (design "Components", plan T7).
- **Action:**
  - Return a short list of display paths per outcome, for example the first 3, plus the counts. Moves need source and destination.
  - Suggested text: "Moved tags from a.stl to b.stl." "Removed the entry for c.stl." For more items: "Moved tags for 5 items, including a.stl to b.stl."
  - Say "moved", not "renamed". This is not a list of removed entries, which the owner did not request.
  - The owner approved R9's example text, so confirm the new wording with the owner.
- **Verify:** Rust test that the result names source and destination and caps the list. `App.test.tsx` cases for one item, many items, and an item outside the current folder.

### U2 (important): Notice lifetime, priority and repeat announcements are unspecified
- **Lifetime:** T11 clears the notice only on a library switch or manual scan. "Removed 1 entry" could stay for days beside a newer "Last scan" time and read as current.
- **Replacement:** nothing says whether a later pass replaces, adds to or clears it.
- **Priority:** T12 ranks it only below a refresh problem. The region also carries draft-pause text and a permanent "checking every minute" text on polling drives (`App.tsx:349-351`). If polling text wins, people on CloudMounter or network drives never see the notice. If the notice wins without expiring, it hides the polling text.
- **Screen readers:** two passes with the same sentence cause no DOM change, so the second is likely silent. When a higher-priority text goes away, the old notice returns and is likely announced again as new.
- **Order:** the notice can appear before the follow-up refresh. That refresh waits for the 5 s minimum gap (`backgroundRefresh.ts:5`), or longer behind a dialog. The text says "removed" while the Missing row is still listed.
- **Action:** specify all of this in T11 and T12:
  - Show success text only after the follow-up refresh has applied its rows.
  - A later nonzero result replaces the notice. A zero result leaves it alone.
  - Order: refresh problem, draft pause, cleanup notice, polling text.
  - Include the time, for example "At 14:32: …". This makes repeats distinct and old text visibly old.
  - Clear it on library switch, manual scan, or the next committed user edit or Delete.
- **Verify:** hook and App tests for each rule, including two identical results in a row and a polling drive. Manual VoiceOver and NVDA check.

### U3 (important): The Delete dialog's new sentence is not always true
Proposed text: "Their tags and notes are removed too, and come back if you restore the items within 30 days."
- **Other computer:** recovery copies are local. Restoring on another computer brings tags back only after this computer's app sees the file.
- **Library removed:** T8 deletes the sightings file with the library. Delete a file, remove the library, add it again, restore the file: the tags are gone. Today they would survive in the sidecar.
- **Restore location:** on drives without lasting IDs, only the same path works.
- **Folders:** a folder's own sidecar goes to the Trash with it and returns with no 30-day limit.
- **Untagged items:** the sentence describes tags and notes that don't exist.
- **Same-name file:** a new, unrelated file with the old name within 30 days gets the old tags.
- **Subtitle:** "Nothing is permanently deleted" (`DeleteAssetsDialog.tsx:60`) becomes false for tags after 30 days.
- **Action:**
  - Subtitle: "Items move to Trash / Recycle Bin."
  - When a selected item has metadata: "Tags and notes of the selected items are removed from this library. If you put an item back in the same place within 30 days, the app on this computer restores them. Removing this library from the app ends that."
  - When a folder is selected, keep "Folders include all their contents and sidecars" and add that those tags return with the folder.
  - When nothing selected has metadata and there is no folder, leave the tag sentence out.
  - Add to `RemoveLibraryDialog.tsx:44`: "Saved copies of recently removed tags are deleted too." That file is missing from the plan.
- **Verify:** dialog tests for a tagged file, an untagged file, a folder and a mixed selection. Remove-library test for the added sentence.

### U4 (important): "Remove missing entry" can destroy tags the app is about to keep
- **Scenario:** someone renames a tagged file in Finder. For about 15 s the old row says Missing and offers Remove missing entry. They confirm. The dialog says only that the file "is no longer in its folder" (`RemoveMissingEntryDialog.tsx:72`). The tags are lost with no recovery copy, although the app had the file's ID and would have moved them.
- **Why it gets worse:** the open dialog blocks refresh, so the move can't happen while they read it. Automatic removal is recoverable and this manual one is not, which people won't expect.
- **Action:** wording only, keeping the manual rule:
  - Dialog: "If you renamed or moved this file, cancel and wait about a minute: the app may move its tags by itself. Removing the entry here deletes its tags and notes permanently."
  - Details panel, for a missing row: "The app may move or remove this entry by itself once it knows what happened to the file. On some drives that takes 7 days." "May" keeps it true for entries never seen on this computer.
- **Verify:** component tests for both texts. Native check: rename, open Remove, cancel, and see the tags move.

### U5 (important): Opening Reconnect or Remove during a cleanup ends in a misleading error
- **Scenario:** T11 checks the blocked state, then awaits `reconcileMissing`. During the await the person opens Remove or Reconnect on the same row. Blocking cancels only the scan (`useLibrary.ts:316-322, 1251-1255`), not the cleanup write. The write finishes, and the dialog keeps the old row because the follow-up refresh is now blocked. Confirming fails with "Missing metadata changed; rescan before removing it" or a similar text (`milestone5.rs:208-306`).
- **Cause:** these texts are not in `staleMessages.ts:6-14`, and `runNativeOperation` has no stale recovery (`useLibrary.ts:905-923`). The person is told to rescan because of the app's own change.
- **Action:**
  - Give reconnect, reconnect-target and remove failures of this kind one in-operation refresh, as tag edits have, and close the dialog.
  - Message: "This entry changed while the dialog was open. The list is updated."
  - Add the native texts to the pinned stale-message fixture, or return a typed result.
  - After the await, check only that the library is the same. Still record the notice and nudge when a dialog has opened meanwhile.
- **Verify:** hook tests with a deferred `reconcileMissing`, opening each dialog before it resolves, then confirming. Expect refreshed rows, a closed dialog and no "rescan" text.

### U6 (important): Failure messages are unclear, can be lost, and can be wrong
- **Delete with an entry left:**
  - "It shows as Missing" is false at first, because the row is filtered out at once (`useLibrary.ts:994`).
  - "N item(s) … It" is ungrammatical and names nothing.
  - The error panel stays until dismissed or replaced (`App.tsx:1310`), even after cleanup has fixed the entry.
  - T11 does not say what happens when `metadataLeft` and `result.error` arrive together. The partial-delete branch sets its own error (`useLibrary.ts:997-1003`), so one message can overwrite the other.
- **Repeated cleanup failure:** in a read-only folder, "Couldn't update tags for 1 item" can return on every check, with no name and no next step.
- **Rejected command:** T11 does not cover `reconcileMissing` rejecting. Inside `refreshQuietly` it would reach the existing catch (`useLibrary.ts:396-403`) and show "Couldn't check for changes, showing last scan", although the check had just succeeded. It would also report `error`, which marks a refresh due after 60 s (`backgroundRefresh.ts`, `finished`). That is the retry loop T11 wants to avoid.
- **Action:**
  - Delete text: "Moved to Trash / Recycle Bin. The tags entry for a.stl couldn't be removed yet. It may show as Missing until the app can remove it." Combine it with the partial-delete message when both apply.
  - Cleanup failure: name the folder and say what to do: "Couldn't update tags in Figures. Check that the folder can be written to." Show it once per distinct failure, and clear it when a later pass succeeds.
  - Catch a rejected `reconcileMissing` separately. Keep the refresh outcome as `changed` or `unchanged`.
- **Verify:** hook tests for `metadataLeft` alone, with `error`, and cleared later; the same failure twice; and a rejected command that shows no refresh problem and starts no extra refresh.

### U7 (important): The planned privacy text would be incomplete
T13 says to name the file and the 30-day copies, that they stay on the computer, and that library removal deletes them. Missing or inaccurate:
- **"30 days" is not a firm limit.** T4 drops old copies when the file is loaded. If the app stays closed or that library isn't opened, they remain on disk longer.
- **What is stored:** the names, tags and notes of files the person has deleted. Also system file IDs, sizes, times, and the paths of untagged lookalike files.
- **"Removing your data"** (`privacy-policy.md:54`) says deleting `.asset-tags.json` files removes a folder's tags. Copies in app data would now survive that, and could be restored if the file returns.
- **"Access to your files"** says the app writes tag files. It should say the app now also does so by itself, without a confirmation each time.
- **Action:**
  - Suggested text: "For files the app has removed tags for, it keeps a copy of the name, tags and notes for 30 days so they can come back. Older copies are deleted the next time the app opens that library. Removing the library deletes them at once."
  - List the other stored fields and correct the two sections above.
  - Make T4 write the pruned file back on load. Dropping copies only in memory would make even this text false.
- **Verify:** a `sightings_` test that an expired copy is gone from the file on disk after load. Compare the policy with the final file's fields during T14.

### U8 (minor): Tagging the renamed file too early strands the old tags
- **Scenario:** after a rename the new row looks untagged for about 15 s. The person types a tag. The draft pauses cleanup, and saving it gives the file its own metadata, so the move can never happen. Reconnect then refuses that file too (`milestone5.rs`, `eligible_target`). The dialog says only "No eligible existing files found in this folder."
- **Action:** keep the rule. Extend that hint in `RecoveryDialog.tsx`: "Files that already have tags or notes can't be chosen. Copy this entry's tags to the file by hand, then remove the entry." List this case under the design's trade-offs.
- **Verify:** dialog test with no targets. Native check of the sequence.

### U9 (minor): Focus and selection when rows vanish by themselves
- **Cards view:** focus restoration runs only in List (`App.tsx:624`), and `CardGrid.tsx` restores focus only for arrow keys. If a focused Missing card is removed, keyboard focus is likely to fall to the page body.
- **Details panel:** focus on a button there is also lost when its row vanishes, because only table rows are tracked (`App.tsx:688-697`).
- **Selected renamed file:** the panel goes empty, because row IDs come from paths and the new row has a different ID.
- **Why now:** these gaps exist today, but the feature makes tagged rows disappear with no user action.
- **Action:** when focus falls to the body after a refresh, move it to the nearest card in Cards, or to the list for the details panel. Moving the selection to the new name is optional; U1's text covers the need.
- **Verify:** App tests that remove a focused Missing card, and a row whose details button has focus.

### U10 (minor): Long status text can move the Rescan button
- **Scenario:** the text sits before Rescan in a wrapping row (`App.tsx:1299-1302`, `App.css:288`). Four sentences appearing by themselves can push the button to another line as someone clicks.
- **Action:** place Rescan before the status text in the DOM, or give the status its own line. Show at most two outcomes in full.
- **Verify:** T12's narrow-width check with the longest text, at 200% zoom, in light and Midnight themes.

## Recommendation

Revise the design and plan, then proceed. None of this reverses an owner decision.

1. **Before Wave 1:** change the `reconcile_missing` result to carry a few display paths (U1). Define expiry on disk (U7). Specify the notice rules (U2) and failure handling (U5, U6).
2. **In Wave 3:** use the corrected Delete, Remove entry, details panel and Remove library texts (U3, U4). Add `RemoveMissingEntryDialog.tsx`, `RemoveLibraryDialog.tsx`, `RecoveryDialog.tsx`, `staleMessages.ts` and its fixture to the plan's file lists.
3. **In Wave 4:** correct the privacy policy as in U7. Add CLEANUP rows for Remove during the wait, two identical notices with a screen reader, a polling drive, and restoring after the library was removed.

**Needs the owner:** the R9 wording change from counts to names (U1) and the new Delete text (U3), because the owner approved the earlier versions.

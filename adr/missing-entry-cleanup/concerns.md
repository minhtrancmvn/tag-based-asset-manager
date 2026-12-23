# Concern ledger: Automatic missing-entry cleanup

Rounds 1 to 4, 2026-12-23. Round 1 reports: `reviewer-contrarian-r1.md` (X), `reviewer-user-advocate-r1.md` (U), `reviewer-meta-process-r1.md` (M). Later reports have the same names with `-r2` to `-r5`. The versions reviewed are in `r1-inputs/` to `r5-inputs/`.

RESOLVED here means that the design, plan and ADR were changed. It does not mean that code exists or was tested. The tests named are planned. Each following round checks the changes. Round 2 found X1, X3, X7, X11, U3, U6, U7 and M7 only partly resolved. The rest of each is tracked under the new ID named in its row. Round 3 found X14 and U11 partly resolved; the rest is X23 and X24.

| ID | Severity | Status | What changed | Where to check it |
|---|---|---|---|---|
| X1 | blocking | RESOLVED | Rest: X14. An entry is acted on only where its record says it is. A moved entry is followed only if the item there has the recorded ID or the ID is nowhere. Duplicated UUIDs get no action except finishing a move. | Design "Keeping records correct"; T5 two-computer tests |
| X2 | blocking | RESOLVED | No journal. The source entry goes only when the destination is found on disk with equal content. A copy is saved first. | Design "Finishing an interrupted move"; T6a, T7 |
| X3 | blocking | RESOLVED | Rest: X16. Records hold the full entry. When the folder itself is gone they become copies, which restore by ID, lookalike or path. | Design "Keeping records correct"; T5, T6a, T8 restart test |
| X4 | important | RESOLVED | Copies store size and time and can be restored to a single lookalike. | Design "When an entry comes back"; T6a |
| X5 | important | RESOLVED | An ID match needs the same extension. Owner agreed. | Design "Finding a match"; T6a |
| X6 | important | RESOLVED | Swaps and renumbering in one folder follow the IDs as a group or not at all. Owner's choice. Other cases are listed as trade-offs. | Design "Swapped and renumbered names"; T6b |
| X7 | important | RESOLVED | Rest: X17. 60 s wait when a new sidecar is needed. Owner agreed. | Design "When an entry is moved"; T6a, T16 |
| X8 | important | RESOLVED | Seven system folders at the root don't count as unreadable. For any other folder the pause is a listed trade-off, and the folder shows under Needs attention. | Design "Rules"; T3 |
| X9 | important | RESOLVED | Paths with a part that starts with a dot are never targets and count as no match. | Design "Finding a match"; T6a, T6b |
| X10 | important | RESOLVED | Folder entries held by the parent are never removed automatically. Owner agreed. | Design "When an entry may be removed" 5; T6b |
| X11 | important | RESOLVED | Rest: X15. A new untagged file with the same extension in the same folder keeps the entry Missing. Owner agreed. | Design "When an entry may be removed" 4; T6b |
| X12 | important | RESOLVED | A failed unit waits until the sidecar's bytes change or 5 minutes pass. | Design "Locks and runs"; T7, Windows row in T13 |
| X13 | minor | RESOLVED | A copy is dropped when its UUID is live. The wait depends on the record. New sidecars take the latest `updatedAt` of their entries. The generation check is gone. Scans are numbered. Delete calls `note_mutation` after writing. Copies expire by age at any scan (changed for U12). A clock far ahead is a listed trade-off. | Design; T4, T5, T7, T9 |
| U1 | important | RESOLVED | The result carries the first item's paths and the message names it. Owner's choice. | Design "Texts"; T7, T12a |
| U2 | important | RESOLVED | Lifetime, order, replacement and time stamp are defined. | Design "Status rules"; T11b, T12a |
| U3 | important | RESOLVED | Rest: U11. Accurate Delete and Remove library texts. Owner's choice. | Design "Texts"; T12b |
| U4 | important | RESOLVED | Texts for the Remove missing entry dialog and the details panel. | Design "Texts"; T12b |
| U5 | important | RESOLVED | One recovery refresh for Reconnect and Remove. A dialog that opens during a run doesn't lose the result. | T11a, T11b |
| U6 | important | RESOLVED | Rest: U13. New failure texts, shown once. `metadataLeft` and `error` are combined. A rejected run is caught on its own. | Design "Texts"; T11a, T11b |
| U7 | important | RESOLVED | Rest: U12. Privacy text lists the stored fields and says when copies are really deleted. Expiry is written to disk. | T5, T13, T14 |
| U8 | minor | RESOLVED | Hint in the Reconnect dialog, and a listed trade-off. | Design "Texts"; T12b |
| U9 | minor | RESOLVED | Focus moves to the nearest row or card. Selection does not follow the new name, which the reviewer called optional. | T12a |
| U10 | minor | RESOLVED | The status has its own line and shows at most two outcomes in full. | T12a |
| M1 | blocking | RESOLVED | Same change as X2, plus rules for duplicated UUIDs. Losing the sightings between the two writes is a listed trade-off with a test that both entries survive. | Design "Finishing an interrupted move"; T7 |
| M2 | blocking | RESOLVED | Narrow `allow(dead_code)` attributes until T8. The new field is optional and left out when empty, so the fixture and typed test data stay valid. The four Rust test files are named. | Plan "Rules for every task", T8, T10 |
| M3 | important | RESOLVED | Library and root are confirmed under the backend lock before each unit. The changed invariant is in the ADR. | Design "Locks and runs"; T7, T9 |
| M4 | important | RESOLVED | The lock is held per unit. Runs have an ID and can be cancelled between units. | Design "Locks and runs"; T1, T7 |
| M5 | important | RESOLVED | Fresh disk checks replace the generation check. The backend lock is dropped before `observe`. A status is returned, and blocked or cancelled work is armed again. | T7, T8, T11a |
| M6 | important | RESOLVED | Delete calls `note_mutation` after its last sidecar write, also after a partial failure. | T9 |
| M7 | important | RESOLVED | Rest: M14. One short load-change-save under the sightings lock, scan numbers, and the plan kept under the same lock. | Design "Locks and runs"; T4, T7 |
| M8 | important | RESOLVED | Moves check the folder's exact listing. | T7 |
| M9 | important | RESOLVED | Third sidecar state `not_read` makes the scan incomplete. | T3 |
| M10 | important | RESOLVED | T4b runs the Windows checks early, if the owner agrees to a push. T14 names the command. | T4b, T14 |
| M11 | important | RESOLVED | Clock, writer and save are parameters. Existing entry points stay as wrappers. | T7, T8, T9 |
| M12 | minor | RESOLVED | Baseline before T3, repeat at the end of T8 with tagged items, once on Windows when reachable. | T3, T8 |
| M13 | minor | RESOLVED | The four missed statements are named and the search is wider. | T9, T13 |
| X14 | blocking | RESOLVED | Rest: X23. A record that follows its entry to a place where the item is absent is marked "not seen here". It gets no move, regrouping or removal until the item is seen there. | Design "Keeping records correct", removal condition 1; T5, T6a at 61 s and 8 days |
| X15 | blocking | RESOLVED | A path found absent is forgotten, so a file that reappears there is new. Only a file that stays in place while its entry goes away counts as old. | Design "What is remembered"; T5, T6a undone rename, T6b |
| X16 | blocking | RESOLVED | The "no sidecar" mark applies only if the item was present. If the files had already left, the record becomes a copy. | Design "Keeping records correct"; T5 |
| X17 | important | RESOLVED | Restore waits count from both the removal and the first sighting of the target. | Design "When an entry comes back"; T6a |
| X18 | important | RESOLVED | Another extension or a dot path doesn't count as holding the recorded ID. Records move with the app's own writes. Reconnect drops the record so that the next scan makes a new one. | Design "Keeping records correct"; T5, T7 |
| X19 | minor | RESOLVED | Same change as M14. | Design "Locks and runs"; T4, T7 |
| X20 | minor | RESOLVED | The last target must have no metadata of its own. | Design "Swapped and renumbered names"; T6b |
| X21 | minor | RESOLVED | Lasting IDs are judged per folder. | Design "File IDs"; T2 |
| X22 | minor | RESOLVED | Sidecars in dot paths don't stop a copy from being made. A restore still waits until no sidecar holds the UUID, because restoring earlier would show both entries as duplicates. That delay is a listed trade-off. | Design "Keeping records correct", "When an entry comes back"; T5, T6a |
| U11 | important | RESOLVED | Rest: X24. A restore at the same path works after an incomplete scan if the item's own folder and sidecar were read. | Design "When an entry comes back"; T6a, T9 |
| U12 | important | RESOLVED | Any scan deletes copies older than 30 days from disk. The privacy text also names tags kept because a folder or tag file disappeared. | Design "When an entry comes back"; T5, T13 |
| U13 | minor | RESOLVED | Separate text for a failed copy save. Only real write or save failures count. Waiting failures stay reported. | Design "Texts", "Status rules"; T7, T11b |
| U14 | minor | RESOLVED | New Reconnect hint, with notes and only for a file that was already tagged. | Design "Texts"; T12b |
| U15 | minor | RESOLVED | The text points to Remove missing entry and counts several items. | Design "Texts"; T11b |
| U16 | minor | RESOLVED | The changed-entry text fits all three cases and needs a successful refresh. A finished move counts as a move. The status line's height is reserved. The folder sentence is shown once. | Design "Texts", "Status rules"; T7, T11b, T12a, T12b |
| M14 | important | RESOLVED | Copy saves skip the sequence rule and count only when on disk. Scans are ignored while a write is under way or if they started before it finished. The record stays until the removal is written, so a failed removal is retried. | Design "Locks and runs", "Keeping records correct"; T4, T7 tests with the real store |
| M15 | minor | RESOLVED | T11c gives the Rust test to the main session. A separate fixture file leaves existing tests alone. | T11b, T11c |
| M16 | minor | RESOLVED | All five details are in T1, T2, T3, T7 and T9. | Plan |
| M17 | minor | RESOLVED | ADR says three modules. The search names the two rows that stay. | ADR; T13 |
| X23 | blocking | RESOLVED | Two cases are split. If the removal was never written, the record still exists and stays. If the entry had gone and came back, the new record is "not seen here" and has no first-missing time, so nothing happens until the file is seen. | Design "Keeping records correct"; T4, T5, T6a at 61 s and 8 days |
| X24 | important | RESOLVED | A plan must come from the newest applied scan. A plan from an incomplete scan holds only same-path restores. | Design "Locks and runs"; T7, T9 |
| X25 | minor | ACCEPTED | The sentence now names only cleanup and Reconnect. Other edits reach the record with the next scan. The gap needs an edit, then an emptied and deleted folder, with no scan in between. It is a listed trade-off. | Design "Keeping records correct", "Trade-offs Accepted" |
| X26 | minor | RESOLVED | The three "gone" rows apply only if no other sidecar holds the UUID. | Design "Keeping records correct"; T5 |
| U17 | minor | RESOLVED | Same change as X24. | Design "Locks and runs"; T7, T9 |
| U18 | minor | RESOLVED | Any scan also drops marked records after 30 days. | Design "When an entry comes back"; T5 |
| U19 | minor | RESOLVED | A scan restores an item found at the old path instead of expiring its copy. Same-path restore also works inside dot paths. | Design "When an entry comes back"; T6a |
| U20 | minor | RESOLVED | The text says "those tags were not changed". A refresh with nothing waiting clears a failure. | Design "Texts", "Status rules"; T7, T11b |
| U21 | minor | RESOLVED | Long text is cut off visually, with the full text for screen readers and in a tooltip. | Design "Status rules"; T12a |
| M18 | minor | RESOLVED | Same change as X24. | Design "Locks and runs"; T7, T9 |
| X27 | important | RESOLVED | No scan expires a copy while an item at its old path can take the entry. | Design "When an entry comes back"; T5, T8 `reconcile_late_return_on_day_31_is_restored` |
| X28 | minor | RESOLVED | Marked records are only deleted, never restored. The record stores when it was marked. | Design "What is remembered", "When an entry comes back"; T5 |
| X29 | minor | ACCEPTED | Needs the app to stop in the moment after a sidecar write, and sync to return the entry before the next scan. Restarting the wait would make a failed removal wait another 7 days each time on drives without lasting IDs. A copy is kept. It is a listed trade-off. | Design "Trade-offs Accepted" |
| X30 | minor | RESOLVED | R1 now says R3 cleans up if its conditions hold. The Delete message already names the manual action. | Design R1, "Texts" |
| U22 | minor | RESOLVED | Failure messages wrap, so they can be read without a mouse. | Design "Status rules"; T12a |
| U23 | minor | RESOLVED | Same change as X27 and X28. The privacy sentence names the exception. | T5, T13 |
| M19 | minor | RESOLVED | The dot-path rule names the same-path restore as its exception. | Design "Finding a match"; T6a |
| M20 | minor | RESOLVED | Native test for the time reported while a failed unit waits. | T8 `reconcile_refresh_reports_a_waiting_failure` |
| X31 | minor | DEFERRED | T5 also keeps an expired copy while its old folder or sidecar could not be read, with a day-31 case and a blocked sidecar. | T5 |
| U24 | minor | DEFERRED | T12a reserves one line. Only a failure message, alone or together with a success, may wrap and move the list. | T12a |
| U25 | minor | DEFERRED | T13 gets its own privacy sentence for a tag file that disappears while its files stay. | T13, T14 |
| M21 | minor | DEFERRED | Same as U24. | T12a |

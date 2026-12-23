# User Advocate Review: Automatic missing-entry cleanup (round 4)

## Verdict: PROCEED

## Reviewed inputs

W = `/Users/coffeemug/Programming/tag-based-asset-manager/.feature/worktrees/missing-entry-cleanup`

Reviewer type: `ui-design-engineer`, acting as independent User Advocate. Read-only. I modified no file, ran no build or test, and spawned no agents. There is no feature code yet, so behavior is judged from the documents.

Hashes verified and matching:
- `W/adr/missing-entry-cleanup.md` d7288581c40948906aaf92ed7eaf4075592b9a7d8eb81fb71833a9e6286af739
- `W/docs/design/missing-entry-cleanup.md` 1c1e41bcb13a45b1ccf0a13df3ff07f3cb72baf369523589f768bd8d37be1d09
- `W/docs/design/missing-entry-cleanup-plan.md` 74c2b2e7ea048610134d85c993639793278ae8734cacdfae52e7ba2c902244b3

**Read again:** every changed passage against `r3-inputs/` for all three documents; the design sections from "Rules" through "Components"; plan tasks T5, T6a, T6b, T8, T11a, T12a and T13; the rows for U17 to U21, X23 to X26 and M18 in `concerns.md`.

**Carried over from round 3:** the check of claims about existing code in `W/src` and `W/src-tauri` (not reread), and the U12 to U16 results. U11 changes from partly to resolved.

## Analysis

| Round 3 | Result | Line and notes |
|---|---|---|
| U17 line 161 stops the promised restore | Resolved | Design line 162 now says "newest applied scan", and a plan from an incomplete scan holds only same-path restores. Plan line 192, the T7 test at line 205, and T9 run through `reconcile_with` (line 243). |
| U18 marked records outlive 30 days | Resolved | Design line 146; T5 (plan lines 153-154) has the 31-day incomplete-scan case. |
| U19 restore promise exceptions | Resolved | Design line 146 (restore instead of expire) and line 142 (same path inside dot folders); T6a at plan line 169. A small test gap is in U23. |
| U20 "nothing was changed" and stale failures | Resolved | Design lines 175 and 193; T11b tests at plan line 286. |
| U21 one reserved line may not hold | Partly | Design line 194 and plan line 304 stop the layout shift and keep the full text in the DOM. Sighted keyboard users still cannot read the cut-off part. See U22. |

The other changes read well for the person using the app. A record that sync brings back is now "not seen here", so the app does not act on it early, and both new limits are listed as trade-offs (design lines 252-253). `reconcile_in_ms` is never 0 while a failed unit waits, so the new "a refresh has nothing waiting" rule does not clear a failure that still exists.

## Concerns

No blocking or important concern. Two minor ones.

### U22 (minor): Cut-off status text can only be read with a mouse
- **Scenario:** at the narrowest width or 200% zoom, a sighted keyboard user sees "Couldn't update tags in Figures. Check that th…". A `title` tooltip on a non-focusable span does not open from the keyboard, and the text appears nowhere else.
- **Action:** in T12a, either wrap failure texts instead of cutting them, or let the status text take focus and show in full when focused. Success messages may stay cut off.
- **Verify:** the 200% check in T12a records that both failure texts can be read without a mouse.

### U23 (minor): Three small wording and test gaps around expiry
- **Scenario 1:** design line 146 restores an item found at the old path instead of expiring its copy, but the T5 line says old copies expire with no exception. If `observe` drops the copy, the pure T6a case "day 31 yes" still passes on hand-built sightings, and the person who put the file back gets no tags.
- **Scenario 2:** "Marked records without a sidecar are deleted by the same rule" can be read as including "restored instead". That would bring back tags the person removed on purpose by deleting the tag file. Row "keep the record for 30 days, marked, with no action" suggests it must not. The record field list (design line 71) also does not name the time the 30 days count from.
- **Scenario 3:** the planned privacy sentence (plan line 328) says older copies are deleted at the next scan. When a file is at the old place again, the copy is written back instead.
- **Action:** add "except when an eligible item is at the old path" to T5 with one `reconcile_observe_` case. Say marked records are only deleted, never restored, and name their timestamp. Add "unless the file is back in the same place" to the privacy sentence.
- **Verify:** the T5 case above, a marked-record case that checks no sidecar is written after 31 days, and the T14 privacy review.

## Recommendation

PROCEED. U22 belongs in T12a, and U23 in T5 and T13. None reopens an owner decision or needs a design change before Wave 1.

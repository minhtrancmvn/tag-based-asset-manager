# Consultation Synthesis: missing-entry-cleanup

## Verdict: PROCEED

## Reviewed inputs and provenance

2026-12-23, after five rounds. Current hashes, also in `input-manifest-r5.txt`:

- ADR 952e7fa8db1476c77083c7f97f83d52de4bb502c6f2845233423d5438a649208
- Design ae0e62e87945f633f36495abc3814aa5162d8665e678f3a879e14e839a0792ae
- Plan c6e9acc792785316c3b5ee52b514af8a5d80f7893015997bf2cbb1cc23dbb4f9

The preferred reviewer types were not available, so the listed fallbacks were used:

- Contrarian: `reviewer-skeptical-senior`, task a192b78ff23a63ccc. A new agent for each of rounds 1 to 4. Round 5 was a check of the changes by the round 4 agent.
- User advocate: `ui-design-engineer`, task ab950d8e62c0dcc20. A new agent for each of rounds 1 to 3. Rounds 4 and 5 were checks of the changes by the round 3 agent.
- Meta-process: `reviewer-adr-compliance`, task aae11de6c7ebe4c11. The same pattern as the user advocate.

The main session saved the reports from the agents' final messages.

## Agent verdicts

| Round | Contrarian | User advocate | Meta-process |
|---|---|---|---|
| 1 | BLOCK | NEEDS_CHANGES | NEEDS_CHANGES |
| 2 | BLOCK | NEEDS_CHANGES | NEEDS_CHANGES |
| 3 | BLOCK | PROCEED | PROCEED |
| 4 | NEEDS_CHANGES | PROCEED | PROCEED |
| 5 | PROCEED | PROCEED | PROCEED |

## Agreement and disagreement

All three agree with the approach: file IDs in app data, read-only scans, and a separate step that checks the disk again before each write. None asked for a redesign.

In round 3 the contrarian blocked while the other two said PROCEED. The block was right. A copy that turned back into a record could be removed again before its files arrived (X23). It was fixed, not outvoted. The contrarian also rated X24 important where the others called the same contradiction minor. No disagreement is open.

## Concerns and disposition

`concerns.md` lists all 77. No blocking or important concern is open.

- 71 RESOLVED in the documents.
- 2 ACCEPTED, both minor and listed as trade-offs: X25 (tags edited just before a folder is emptied and deleted) and X29 (a stop right after writing a removal).
- 4 DEFERRED, all minor, each to a named task: X31 to T5, U24 and M21 to T12a, U25 to T13.

## Rationale and execution constraints

The direction holds because every sequence the reviewers found that loses or misplaces tags now has a rule and a named test, or is a listed limit. The rules for records and copies changed in every round, so T5 to T7 carry the most risk. Their tests must include the sequences from all five rounds.

This verdict covers the design only. No code exists and no planned test has run. These stay separate:

- S1 is open for Windows, Dropbox, CloudMounter and changes from another computer. S2 is open. Until then those drives count as having no lasting IDs.
- Sync behavior was reasoned about, not observed.
- S3 can still stop the work at the end of T8.
- A push for the early Windows check (T4b), a pull request, a merge and a release each need the owner's word.

# 0004. Check runs pinned to the App as review gates

- Status: Accepted
- Date: 2026-11-13

## Context

Two AI reviewers act through the same GitHub identity. GitHub tracks one review state per user, so submitting both verdicts as PR reviews would let one overwrite the other. The first draft used commit statuses (`greenwright/review/<name>`) instead. Commit statuses can be posted by any actor with write access, including CI jobs running in the repo, so a required status could be satisfied by something other than Greenwright.

## Decision

- Each reviewer reports a **Check Run** on the PR head: `greenwright / review: <reviewer-name>`. The verifier reports `greenwright / tdd`. Configuration errors on the default branch report `greenwright / config`.
- Check runs carry the verdict (conclusion), a summary and findings as annotations.
- The recommended ruleset requires these checks **with the Greenwright App as the expected source**. `doctor` verifies this.
- The orchestrator additionally posts one combined "comment"-type review with all inline findings, each labelled with its reviewer. The App never submits an "approve" review.
- `check_run.rerequested` (the GitHub "Re-run" button) triggers a re-review when requested by a user with write access.

## Consequences

- Positive: gates cannot be forged by other actors when the ruleset is configured as recommended.
- Positive: richer UI (summaries, annotations, re-run) at no extra cost.
- Negative: depends on the App identity (ADR-0001); the Checks API is not available to user accounts.
- Negative: repos that do not configure the ruleset get no enforcement; `doctor` and the onboarding PR flag this prominently.

## Alternatives considered

- **Commit statuses** (previous draft): forgeable by other writers.
- **Two separate Apps, one per reviewer, submitting real reviews**: doubles setup and key management for little gain; Greenwright authored the PR and still could not approve it.

# 0005. Spec approval bound to a hash; frozen builder inputs

- Status: Accepted
- Date: 2026-11-13

## Context

Spec approval is the main human checkpoint before code is written, and on public repositories it is the main defense against prompt injection through issues. Two gaps remained in the first draft:

- `/wright approve` approved "the current spec". If the spec changed between a maintainer reading it and the approval being processed (or after approval), the build would follow text no human approved.
- The builder could read the live issue thread, so a comment posted after approval by anyone could inject instructions into the build.

## Decision

- The **spec hash** is the SHA-256 of the canonicalized `SPEC.md` and `PLAN.md`. The approval request shows its 12-character prefix, and the command is `/wright approve <spec-hash>`.
- An approval whose hash does not match the current spec is rejected. Any revision invalidates earlier approvals.
- At approval, the orchestrator freezes the builder's inputs: the approved spec and plan, the base SHA, and the default-branch SHA used for config, skills and `AGENTS.md`. The builder receives only these; it never reads issue comments.
- The spec gate is forced on when the issue author lacks write access, or when the run bootstraps a test framework, regardless of configuration.

## Consequences

- Positive: what the maintainer approved is exactly what the builder works from; later comments cannot steer the build.
- Positive: runs are reproducible from their frozen inputs.
- Negative: slightly more friction (the hash must be included); the approval comment template includes the full command for copy-paste.
- Negative: useful information posted in the issue after approval is ignored until a maintainer runs `/wright revise`.

## Alternatives considered

- **Approve by reacting with 👍**: friendlier, but reactions carry no content binding and are harder to audit.
- **Snapshot the spec at approval time without a hash**: closes the post-approval gap but not the read-then-changed race.

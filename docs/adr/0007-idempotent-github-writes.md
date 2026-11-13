# 0007. GitHub as source of truth with idempotent, marked writes

- Status: Accepted
- Date: 2026-11-13

## Context

Greenwright is a long-running local process on a machine that may sleep, crash or be restarted mid-run. The design promises that the SQLite store can be deleted and runs resumed from GitHub. Without a way to recognize its own earlier writes, a retried step would post duplicate comments, open duplicate PRs or create duplicate commits.

## Decision

- Every GitHub write carries a **marker** identifying run, issue and step:
  - comments and PR bodies: a hidden HTML comment such as `<!-- greenwright:v1 run=7f3a issue=42 step=spec.r2 -->`;
  - commits: a `Greenwright-Run: 7f3a step=cycle3.green` trailer;
  - check runs: an `external_id` with the same information.
- Before each write, the orchestrator looks for an existing artifact with that marker and updates it instead of creating a new one.
- Each issue has one **sticky status comment**, edited in place; new comments are posted only when a human must act.
- On startup, and for any run missing from the store, the orchestrator **reconciles** state from markers, Greenwright labels, branches and check runs.
- Issue processing uses **leases with heartbeats** rather than plain locks, so a crashed worker's lease expires.
- Only markers on artifacts authored by the App are trusted; markers copied into comments by other users are ignored.

## Consequences

- Positive: crash-safe, retry-safe behavior; the store really is a rebuildable cache.
- Positive: issues stay readable with one evolving status comment.
- Negative: an extra read before many writes; mitigated by caching within a run and by conditional requests.
- Positive for later: leases prepare the move to a Postgres store with multiple workers.

## Alternatives considered

- **Store-only state with GitHub as a projection**: simpler code, but deleting or corrupting the store would orphan runs and break the auditability goal.
- **One comment per agent step** (previous draft): very noisy on busy issues.

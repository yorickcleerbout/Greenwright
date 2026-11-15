# 0008. TDD verification with a baseline check and JUnit reports

- Status: Accepted, amended by [ADR-0011](0011-red-commits-may-add-declaration-stubs.md)
- Date: 2026-11-13

## Context

Greenwright promises strict red-green-refactor, verified mechanically in a sandbox the builder cannot influence. The first draft had three weaknesses:

- If the existing suite was already failing, "all pre-existing tests pass" could never hold, and runs would fail for reasons unrelated to the change.
- It could not tell a red test failing on a missing behavior from one failing on a typo or a missing import, and relied only on a skill and reviewers.
- Flaky tests could make a red test pass or a green suite fail at random.

## Decision

- **Baseline check**: before spec writing, the verifier runs the existing suite on the base SHA. A red baseline moves the issue to `wright:blocked`. Known-bad tests can be listed in `tdd.quarantine`, which the PR reports.
- **JUnit XML reports** are the default (`tdd.report: junit`). The red check requires a `<failure>` (assertion) on the new test, not an `<error>`. The planner provides an expected failure signature per test-list item, which the verifier compares where the framework's message allows.
- **Flake handling**: a red test that passes on any run is not red; a failing green suite is re-run once, and a test that flips fails the cycle and is reported as flaky.
- Verification runs in a fresh sandbox with no network for every phase.
- Repos that cannot produce JUnit XML can use `tdd.report: exit-code`; the PR then states that the red reason was not mechanically verified.

## Consequences

- Positive: most "red for the wrong reason" cases are caught mechanically across ecosystems.
- Positive: Greenwright refuses to start on a broken baseline instead of producing confusing failures.
- Negative: repos must configure JUnit output; detection and the bootstrap skill handle the common frameworks, and the onboarding PR proposes the setting.
- Negative: extra test runs (baseline and flake re-runs) cost time; acceptable for correctness.

## Alternatives considered

- **Exit codes only**: universal but cannot distinguish failure kinds.
- **Framework-specific adapters**: more precise but much more code; JUnit XML gives most of the benefit through one parser.
- **Mutation testing to judge test quality**: valuable but slow; left to reviewers for v1.

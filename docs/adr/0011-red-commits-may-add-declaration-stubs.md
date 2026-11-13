# 0011. Red commits may add declaration stubs

- Status: Accepted (amends ADR-0008)
- Date: 2026-11-13

## Context

ADR-0008 requires a red commit to change only test files, and every new test in it to fail with an assertion failure (a JUnit `<failure>`), not an error. Building Greenwright's own policy package showed that the two rules conflict for the first test of a new function, class or module:

- Without production changes, the test imports something that does not exist. It fails with a missing-export or "is not a function" error and, in typed languages, a compile error. That is an `<error>`, so the red check rejects it.
- Throwing `new Error("not implemented")` from a placeholder has the same problem.
- The only way to get an assertion failure is to add a type-correct stub, which changes a production file.

## Decision

A red commit may change production files **only to add declarations**: new functions, methods, classes, types or modules whose bodies are type-correct stubs with the safest possible behavior (for example "return the current value", "return no-command", "return an empty list"). The verifier enforces this mechanically:

1. Changes outside `tdd.test_paths` must be **additions only**: no existing production line is modified or deleted.
2. The added production lines are capped by `tdd.max_stub_lines` (default 30 per red commit).
3. All pre-existing tests still pass, and every new test fails with an assertion failure, as before.

The green commit then replaces the stub bodies. Reviewers check, as part of the TDD rubric, that stubs contain no real logic; the `red-green-refactor` skill tells the builder to write stubs that do nothing useful and to name them as stubs in their doc comment.

## Consequences

- Positive: the first test of any new unit can be red for the right reason in every typed language.
- Positive: the rule stays mechanically checkable without language-specific analysis.
- Negative: an addition-only stub could in theory contain real logic within the line cap; the assertion-failure requirement makes that self-defeating (logic that works would make the test pass), and reviewers are the backstop.

## Alternatives considered

- **Allow `<error>` for brand-new symbols**: weakens the "failing for the right reason" guarantee exactly where typos and wrong imports are most likely.
- **A separate "scaffold" commit before red**: an extra phase in every cycle that adds history noise and still needs the same mechanical limits.
- **Language-aware stub detection** (AST analysis per ecosystem): precise but large and fragile; may be added later as an optional check.

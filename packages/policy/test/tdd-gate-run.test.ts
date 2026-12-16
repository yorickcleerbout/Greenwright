import { describe, expect, it } from "vitest";
import { checkPhaseRun, type TddTest } from "../src/index.js";

const BEFORE: TddTest[] = [
  { name: "cart › adds an item", outcome: "passed" },
  { name: "cart › totals the prices", outcome: "passed" },
];
const NEW_FAILING: TddTest = { name: "discount › SAVE10 takes 10% off", outcome: "failed", message: "AssertionError: expected 50 to be 45" };
const EXPECTED = "assertion: total equals 45 but was 50";

describe("checkPhaseRun: red", () => {
  it("accepts a run where only the new test fails, on an assertion that looks like the expected failure", () => {
    expect(checkPhaseRun("red", { passed: false, tests: [...BEFORE, NEW_FAILING] }, { before: BEFORE, expectedFailure: EXPECTED })).toEqual({
      problems: [],
      notes: [],
      failing: ["discount › SAVE10 takes 10% off"],
    });
  });

  it("refuses a run where nothing fails, and says why it might be: the new test passes, it did not run, or a test file did not load", () => {
    expect(checkPhaseRun("red", { passed: true, tests: [...BEFORE, { ...NEW_FAILING, outcome: "passed" }] }, { before: BEFORE }).problems).toEqual([
      "no test fails: the new test passes already, and this commit changes production code too; a red commit's stubs may not make its test pass (when the behaviour is already there, change only tests)",
    ]);
    expect(checkPhaseRun("red", { passed: true, tests: BEFORE }, { before: BEFORE }).problems).toEqual([
      "no new test ran: the test runner did not find the cycle's test, or could not load its file (is it where this repository's test runner looks for tests?); the test output says more",
    ]);
    expect(checkPhaseRun("red", { passed: false, tests: [...BEFORE, { ...NEW_FAILING, outcome: "passed" }] }, { before: BEFORE }).problems).toEqual([
      "no test fails on an assertion, but the run failed: a test file probably did not load (an import, syntax or type error); the test output says why",
    ]);
  });

  it("accepts a commit that changes only tests, whose new test passes already: the behaviour is there, and the cycle needs no green commit", () => {
    const covered: TddTest = { name: NEW_FAILING.name, outcome: "passed" };
    expect(checkPhaseRun("red", { passed: true, tests: [...BEFORE, covered] }, { before: BEFORE, testOnly: true, expectedFailure: EXPECTED })).toEqual({
      problems: [],
      notes: [
        "the new test discount › SAVE10 takes 10% off passes without a change to production code: the behaviour is already there, so this cycle needs no green commit",
      ],
      failing: [],
      covered: ["discount › SAVE10 takes 10% off"],
    });
  });

  it("accepts a commit that changes only tests and leaves every test passing, with no new one: it removed or rewrote old tests, and the cycle needs no green commit", () => {
    // An old test removed, as a spec that replaces it asks.
    expect(checkPhaseRun("red", { passed: true, tests: [BEFORE[0] as TddTest] }, { before: BEFORE, testOnly: true })).toEqual({
      problems: [],
      notes: [
        "cart › totals the prices passed before this commit and is not in the run any more: the commit changes only tests, so it renamed or removed that test, which the approved spec must call for",
        "the commit changes only tests and every test passes: this cycle needs no green commit",
      ],
      failing: [],
      covered: [],
    });
    // An old test rewritten under its own name, still passing.
    expect(checkPhaseRun("red", { passed: true, tests: BEFORE }, { before: BEFORE, testOnly: true })).toEqual({
      problems: [],
      notes: ["the commit changes only tests and every test passes: this cycle needs no green commit"],
      failing: [],
      covered: [],
    });
  });

  it("refuses a test that ends in an error, such as a missing function, instead of an assertion failure", () => {
    const errored: TddTest = { name: "discount › SAVE10 takes 10% off", outcome: "errored", message: "TypeError: discount is not a function" };
    expect(checkPhaseRun("red", { passed: false, tests: [...BEFORE, errored] }, { before: BEFORE }).problems).toEqual([
      'discount › SAVE10 takes 10% off ends in an error, not an assertion failure ("TypeError: discount is not a function"): add a declaration-only stub so it fails on its assertion',
    ]);
  });

  it("refuses a red commit that breaks a test that passed before", () => {
    const broken: TddTest = { name: "cart › totals the prices", outcome: "failed", message: "expected 50 to be 49" };
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, broken, NEW_FAILING] }, { before: BEFORE }).problems).toEqual([
      "cart › totals the prices passed before this commit and fails now: a red commit may not break existing tests (when the approved spec changes what that test expects, change it in a commit that changes only tests)",
    ]);
  });

  it("accepts a commit that changes only tests and makes a test that passed before fail: the spec changed what it expects, and the reviewers are told", () => {
    const changed: TddTest = { name: "cart › totals the prices", outcome: "failed", message: "expected 50 to be 40" };
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, changed, NEW_FAILING] }, { before: BEFORE, testOnly: true })).toEqual({
      problems: [],
      notes: [
        "cart › totals the prices passed before this commit and fails now: the commit changes only tests, so what that test expects changed, which the approved spec must call for",
      ],
      failing: ["cart › totals the prices", "discount › SAVE10 takes 10% off"],
    });
  });

  it("accepts a test-only commit that renames or removes a test that passed before, and tells the reviewers; still refuses one that skips it, or any other commit that drops it", () => {
    const renamed: TddTest = { name: "cart › totals the prices with SAVE20", outcome: "failed", message: "expected 50 to be 40" };
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, renamed] }, { before: BEFORE, testOnly: true })).toEqual({
      problems: [],
      notes: [
        "cart › totals the prices passed before this commit and is not in the run any more: the commit changes only tests, so it renamed or removed that test, which the approved spec must call for",
      ],
      failing: ["cart › totals the prices with SAVE20"],
    });
    expect(
      checkPhaseRun(
        "red",
        { passed: false, tests: [BEFORE[0] as TddTest, { ...(BEFORE[1] as TddTest), outcome: "skipped" }, NEW_FAILING] },
        { before: BEFORE, testOnly: true },
      ).problems,
    ).toEqual(["cart › totals the prices passed before this commit and is skipped now: a commit may not stop a test from running"]);
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, NEW_FAILING] }, { before: BEFORE }).problems).toEqual([
      "cart › totals the prices passed before this commit and is not in the run any more: a commit may not stop a test from running",
    ]);
  });

  it("refuses a test-only commit that makes, or lets, a test it must keep failing pass, skip, or stop running", () => {
    const changed: TddTest = { name: "cart › totals the prices", outcome: "failed", message: "expected 50 to be 40" };
    const context = { before: [...BEFORE, NEW_FAILING], testOnly: true, keepFailing: [NEW_FAILING.name] };
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, changed, { ...NEW_FAILING, outcome: "passed" }] }, context).problems).toEqual([
      "the cycle's test discount › SAVE10 takes 10% off passes after this commit, which changes only tests: a test is made to pass by production code, not by changing it",
    ]);
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, changed, { ...NEW_FAILING, outcome: "skipped" }] }, context).problems).toEqual([
      "the cycle's test discount › SAVE10 takes 10% off is skipped after this commit, which changes only tests: a test is made to pass by production code, not by changing it",
    ]);
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, changed] }, context).problems).toEqual([
      "the cycle's test discount › SAVE10 takes 10% off is not in the run after this commit, which changes only tests: a test is made to pass by production code, not by changing it",
    ]);
    // Still failing: accepted, with both as the tests green must make pass.
    expect(checkPhaseRun("red", { passed: false, tests: [BEFORE[0] as TddTest, changed, NEW_FAILING] }, context)).toMatchObject({
      problems: [],
      failing: ["cart › totals the prices", "discount › SAVE10 takes 10% off"],
    });
  });

  it("notes a failure that does not look like the expected one, without refusing it", () => {
    const other = { ...NEW_FAILING, message: "AssertionError: expected 50 to be 40" };
    expect(checkPhaseRun("red", { passed: false, tests: [...BEFORE, other] }, { before: BEFORE, expectedFailure: EXPECTED })).toEqual({
      problems: [],
      notes: [
        'the new test fails with "AssertionError: expected 50 to be 40", which does not look like the expected failure "assertion: total equals 45 but was 50"',
      ],
      failing: ["discount › SAVE10 takes 10% off"],
    });
  });

  it("can only check that something fails when the repository reads results from the exit code", () => {
    expect(checkPhaseRun("red", { passed: false }, {})).toEqual({
      problems: [],
      notes: ["with tdd.report: exit-code, the verifier cannot tell which test failed, or an assertion failure from an error"],
      failing: [],
    });
    expect(checkPhaseRun("red", { passed: true }, {}).problems).toEqual(["the tests pass: the cycle's test must fail before the change is made"]);
  });
});

describe("checkPhaseRun: green and refactor", () => {
  it("accepts a passing run in which the cycle's test passes", () => {
    const green = [...BEFORE, { ...NEW_FAILING, outcome: "passed" as const }];
    const verdict = checkPhaseRun("green", { passed: true, tests: green }, { before: BEFORE, cycleTests: [NEW_FAILING.name] });
    expect(verdict).toEqual({ problems: [], notes: [], failing: [] });
    expect(checkPhaseRun("refactor", { passed: false, tests: green }, { before: green }).problems).toEqual(["the tests do not pass"]);
  });

  it("refuses a run with failing tests, naming them", () => {
    const tests = [{ ...BEFORE[0], outcome: "errored" as const, message: "boom" } as TddTest, NEW_FAILING];
    expect(checkPhaseRun("green", { passed: false, tests }, { cycleTests: [NEW_FAILING.name] }).problems).toEqual([
      'cart › adds an item fails: "boom"',
      'discount › SAVE10 takes 10% off fails: "AssertionError: expected 50 to be 45"',
    ]);
  });

  it("refuses a green run in which the cycle's test is gone", () => {
    expect(checkPhaseRun("green", { passed: true, tests: BEFORE }, { cycleTests: [NEW_FAILING.name] }).problems).toEqual([
      "the cycle's test discount › SAVE10 takes 10% off is not in the run any more",
    ]);
  });

  it("refuses, in every phase, a run in which a test that passed before is gone or skipped: a production change (a test config, the test script) may not stop tests from running", () => {
    const [kept, dropped] = BEFORE as [TddTest, TddTest];
    const green = { ...NEW_FAILING, outcome: "passed" as const };
    // Gone from the run: the refactor's config no longer finds the cart's second test.
    expect(checkPhaseRun("refactor", { passed: true, tests: [kept, green] }, { before: [...BEFORE, green] }).problems).toEqual([
      "cart › totals the prices passed before this commit and is not in the run any more: a commit may not stop a test from running",
    ]);
    // Skipped: no proof either.
    expect(
      checkPhaseRun("green", { passed: true, tests: [kept, { ...dropped, outcome: "skipped" }, green] }, { before: BEFORE, cycleTests: [NEW_FAILING.name] })
        .problems,
    ).toEqual(["cart › totals the prices passed before this commit and is skipped now: a commit may not stop a test from running"]);
    // And in a red commit, next to its new failing test.
    expect(checkPhaseRun("red", { passed: false, tests: [kept, NEW_FAILING] }, { before: BEFORE }).problems).toEqual([
      "cart › totals the prices passed before this commit and is not in the run any more: a commit may not stop a test from running",
    ]);
  });
});

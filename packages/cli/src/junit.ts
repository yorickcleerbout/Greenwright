// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.

export const MAX_JUNIT_LENGTH = 16 * 1024 * 1024;

export type TestOutcome = "passed" | "failed" | "errored" | "skipped";

export interface JUnitTest {
  readonly name: string;
  readonly outcome: TestOutcome;
}

export interface JUnitReport {
  readonly tests: readonly JUnitTest[];
}

export function parseJUnit(_xml: string): { readonly ok: true; readonly value: JUnitReport } | { readonly ok: false; readonly error: string } {
  return { ok: true, value: { tests: [] } };
}
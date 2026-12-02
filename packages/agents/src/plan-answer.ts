// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.

export interface PlannedTest {
  readonly name: string;
  readonly criterion: string;
  readonly failure: string;
}

export interface Plan {
  readonly tests: readonly PlannedTest[];
  readonly files: readonly string[];
  readonly risks: readonly string[];
  readonly dependencies: readonly { readonly name: string; readonly reason: string }[];
  readonly exempt: readonly { readonly task: string; readonly reason: string }[];
  readonly bootstrap?: { readonly framework: string; readonly reason: string };
  readonly estimate: { readonly tokens: number; readonly minutes: number };
}

export type PlanAnswer = { readonly ok: true; readonly value: Plan } | { readonly ok: false; readonly error: string };

export function parsePlanAnswer(_response: unknown, _criteria: number): PlanAnswer {
  return { ok: false, error: "not yet" };
}
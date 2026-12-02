// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.

export interface AcceptanceCriterion {
  readonly given: string;
  readonly when: string;
  readonly then: string;
}

export interface Spec {
  readonly title: string;
  readonly problem: string;
  readonly acceptanceCriteria: readonly AcceptanceCriterion[];
  readonly nonGoals: readonly string[];
  readonly constraints: readonly string[];
}

export type SpecAnswer = { readonly ok: true; readonly value: Spec } | { readonly ok: false; readonly error: string };

export function parseSpecAnswer(_response: unknown): SpecAnswer {
  return { ok: false, error: "not yet" };
}
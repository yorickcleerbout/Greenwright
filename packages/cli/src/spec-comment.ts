// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.

export function specText(_spec: string, _plan: string): { readonly spec: string; readonly plan: string; readonly text: string } {
  return { spec: "", plan: "", text: "" };
}

export function renderSpecComment(_spec: string, _plan: string, _specHash: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string } {
  return { ok: false, error: "not yet" };
}

export function readSpecComment(_body: string): { readonly spec: string; readonly plan: string } | undefined {
  return { spec: "", plan: "" };
}
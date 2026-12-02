// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { Result } from "./result.js";
import type { StatusTarget } from "./status-comment.js";

export async function findMarkedComment(
  _target: StatusTarget,
  _step: string,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly id: number; readonly body: string } | undefined>> {
  return { ok: false, error: "not yet" };
}

export async function upsertMarkedComment(
  _target: StatusTarget,
  _run: string,
  _step: string,
  _text: string,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly id: number; readonly created: boolean }>> {
  return { ok: false, error: "not yet" };
}
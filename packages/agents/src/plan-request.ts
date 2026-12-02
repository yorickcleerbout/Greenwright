// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { MessagesRequest } from "./intake-request.js";

export const PLAN_MAX_TOKENS = 0;
export const PLAN_SYSTEM = "";

export function planRequest(_spec: string, model: string): MessagesRequest {
  return { model, max_tokens: 0, system: "", messages: [{ role: "user", content: "" }] };
}
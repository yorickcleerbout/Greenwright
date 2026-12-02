// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { IntakeIssue, MessagesRequest } from "./intake-request.js";

export const SPEC_MAX_TOKENS = 0;
export const SPEC_SYSTEM = "";

export function specRequest(_issue: IntakeIssue, model: string): MessagesRequest {
  return { model, max_tokens: 0, system: "", messages: [{ role: "user", content: "" }] };
}
// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { Agents } from "@greenwright/core";
import type { RunProcess, Runtime } from "@greenwright/sandbox";

export interface BaselineAgentDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  readonly home: string;
  readonly image: string;
  readonly egressEnv: Readonly<Record<string, string>>;
  readonly readToken: () => Promise<{ readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string }>;
  readonly print?: (line: string) => void;
}

export function createBaselineAgent(_deps: BaselineAgentDeps): Agents["baseline"] {
  return async () => ({ green: false, reason: "not yet" });
}
// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { IntakeIssue } from "@greenwright/agents";
import type { Agents } from "@greenwright/core";
import type { RunProcess, Runtime } from "@greenwright/sandbox";
import type { WorkspaceDeps } from "./workspace.js";

type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

export interface SpecAgentDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  readonly home: string;
  readonly image: string;
  readonly models: { readonly specWriter: string; readonly planner: string };
  readonly readToken: () => Promise<Result<string>>;
  readonly readIssue: (number: number) => Promise<Result<IntakeIssue>>;
  readonly authorCanWrite: (login: string) => Promise<Result<boolean>>;
  readonly readSpecComment: (number: number) => Promise<Result<string | undefined>>;
  readonly writeSpecComment: (number: number, text: string) => Promise<Result<undefined>>;
  readonly print?: (line: string) => void;
  readonly workspace?: Pick<WorkspaceDeps, "remoteUrl" | "protocols" | "randomId">;
}

export function createSpecAgent(_deps: SpecAgentDeps): Agents["specAndPlan"] {
  return async () => ({ text: "", forceApproval: false });
}
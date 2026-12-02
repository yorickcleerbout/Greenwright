// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { RunProcess, Runtime } from "@greenwright/sandbox";
import type { NodeProject } from "./node-project.js";

export interface TestRunDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  readonly image: string;
  readonly randomId?: () => string;
}

export interface TestPlan {
  readonly command: readonly string[];
  readonly report: "junit" | "exit-code";
}

export interface TestSettings {
  readonly commands?: { readonly test?: readonly string[] | undefined } | undefined;
  readonly tdd?: { readonly report?: "junit" | "exit-code" | undefined } | undefined;
}

export interface TestResults {
  readonly passed: boolean;
  readonly exitCode: number;
  readonly tests?: { readonly total: number; readonly failingCount: number; readonly failing: readonly string[] };
}

export function testPlan(_project: NodeProject, _settings: TestSettings | undefined): { readonly ok: true; readonly value: TestPlan } | { readonly ok: false; readonly error: string } {
  return { ok: false, error: "not yet" };
}

export async function runTests(
  _deps: TestRunDeps,
  _folders: { readonly workspace: string; readonly dependencies: string; readonly outputs: string },
  _plan: TestPlan,
): Promise<{ readonly ok: true; readonly value: TestResults } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not yet" };
}
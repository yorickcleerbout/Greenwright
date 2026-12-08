// The TDD gate (Section 6.1, ADR-0008, ADR-0011): what each phase of a
// red-green-refactor cycle may change, and what its test run must show. The
// verifier applies these to every commit manifest before it is pushed. Pure:
// no I/O, never throws.
import type { Manifest } from "./manifest.js";

/** A phase of a cycle. */
export type TddPhase = "red" | "green" | "refactor";

/** Which files are tests, and how many production lines a red commit may add as stubs. */
export interface TddRules {
  readonly testPaths: readonly string[];
  readonly maxStubLines: number;
}

export const DEFAULT_TEST_PATHS: readonly string[] = [];
export const DEFAULT_MAX_STUB_LINES = 0;

export function isTestPath(path: string, testPaths: readonly string[]): boolean {
  return false;
}

export function checkPhaseChanges(phase: TddPhase, manifest: Manifest, before: (path: string) => string | undefined, rules: TddRules): readonly string[] {
  return [];
}

// Running a program (the container runtime's command line) and collecting
// what it prints. No shell is involved: arguments go to the program exactly
// as given, so nothing in them can be read as shell syntax.
import { spawn } from "node:child_process";

/** How a program ended. */
export interface ProcessResult {
  /** The exit code, or null when the program was killed (for example, on timeout). */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** True when the time limit ran out and the program was killed. */
  readonly timedOut: boolean;
  /** True when the program printed more than the limit; the rest was dropped. */
  readonly truncated: boolean;
}

/** Limits for one run. */
export interface ProcessOptions {
  readonly timeoutMs: number;
  /** The most output kept, per stream. */
  readonly maxOutputBytes?: number;
}

/** A program run, or why it could not be started. */
export type ProcessOutcome = { readonly ok: true; readonly value: ProcessResult } | { readonly ok: false; readonly error: string };

/** Runs programs; tests pass a fake one. */
export type RunProcess = (command: string, args: readonly string[], options: ProcessOptions) => Promise<ProcessOutcome>;

/**
 * Runs `command` with `args`.
 *
 * Stub: starts nothing.
 */
export const runProcess: RunProcess = async () => ({ ok: false, error: "not implemented yet" });
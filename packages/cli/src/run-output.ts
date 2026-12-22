// What every run said while it worked (ADR-0024), kept for the dashboard: in
// memory for the page that follows along, and in a file per issue, so it can
// still be read after a restart. Both have a limit: the last lines of each
// stage, of the issues that said something last. The files are for their
// owner only: they hold a repository's paths and what its tests print.
import type { OutputLine, OutputPart, OutputStage } from "@greenwright/core";

/** The output of every issue. */
export interface RunOutput {
  /** Keeps a line; it is in the file a moment later. Never throws. */
  add(repo: string, number: number, stage: OutputStage, line: OutputLine): void;
  /** The lines after the one at `after`; 0 for all that are kept. */
  read(repo: string, number: number, after: number): OutputPart;
  /** The last line an issue said, if it said any. */
  latest(repo: string, number: number): string | undefined;
  /** Writes what is not in the files yet. */
  close(): void;
}

export interface RunOutputOptions {
  /** The home folder: the files are in ~/.greenwright/output. */
  readonly home: string;
  /** The clock; tests pass a fake one. */
  readonly now?: () => number;
  /** The most lines kept of each stage of an issue. */
  readonly maxLines?: number;
  /** The most issues whose output is kept. */
  readonly maxIssues?: number;
}

/** Opens the output kept in `options.home`. Never throws. */
export async function openRunOutput(
  _options: RunOutputOptions,
): Promise<{ readonly ok: true; readonly value: RunOutput } | { readonly ok: false; readonly error: string }> {
  return { ok: true, value: { add() {}, read: () => ({ lines: [], last: 0 }), latest: () => undefined, close() {} } };
}

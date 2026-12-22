// What a stage of a run says while it works (ADR-0024), one line at a time:
// Greenwright's own progress, what an agent does with its tools, and what the
// tests and the install print. The dashboard shows it next to the stage. Only
// the progress goes to the terminal and the log: the rest is too much there.

/** The stages that have output, by the word their progress lines start with. */
export type OutputStage = "intake" | "baseline" | "spec" | "build" | "review";

/**
 * What a line is: Greenwright's progress ("note"), something the model said,
 * a file or search it read, a file it wrote, a tool call that was refused, or
 * something a program in the sandbox printed.
 */
export type OutputKind = "note" | "say" | "read" | "write" | "refused" | "print";

/** One line, clean enough to show: no control characters, and not long. */
export interface OutputLine {
  readonly kind: OutputKind;
  readonly text: string;
}

/** Takes the lines of an issue's stages. */
export type OutputSink = (issue: number, stage: OutputStage, line: OutputLine) => void;

/** Reads a line the agent loop reported in its sandbox; undefined for anything that is not such a line. */
export function agentStep(_line: string): OutputLine | undefined {
  return undefined;
}

/** A line a program in a sandbox printed, made harmless; undefined when there is nothing in it. */
export function printedLine(_line: string): OutputLine | undefined {
  return undefined;
}

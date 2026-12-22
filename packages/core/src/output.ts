// What the stages of a run say while they work (ADR-0024), as the agents
// give it and the dashboard shows it: one line at a time, cleaned.

/** The stages that have output, by the word their progress lines start with. */
export const OUTPUT_STAGES = ["intake", "baseline", "spec", "build", "review"] as const;
export type OutputStage = (typeof OUTPUT_STAGES)[number];

/**
 * What a line is: Greenwright's progress ("note"), something the model said,
 * a file or search it read, a file it wrote, a tool call that was refused, or
 * something a program in the sandbox printed.
 */
export const OUTPUT_KINDS = ["note", "say", "read", "write", "refused", "print"] as const;
export type OutputKind = (typeof OUTPUT_KINDS)[number];

/** One line, clean enough to show: no control characters, and not long. */
export interface OutputLine {
  readonly kind: OutputKind;
  readonly text: string;
}

/** A line as it was kept: its place in the issue's output, which only grows, and when it came. */
export interface KeptOutputLine extends OutputLine {
  readonly seq: number;
  readonly atMs: number;
  readonly stage: OutputStage;
}

/** A spec and its plan as they were posted for approval, proved by their hash (ADR-0005). */
export interface SpecText {
  readonly specHash: string;
  /** SPEC.md and PLAN.md, as Markdown. */
  readonly spec: string;
  readonly plan: string;
}

/** An issue's output from some line on, and the place of its last line (0 when there is none). */
export interface OutputPart {
  readonly lines: readonly KeptOutputLine[];
  readonly last: number;
}

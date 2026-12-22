// What a stage of a run says while it works (ADR-0024), one line at a time:
// Greenwright's own progress, what an agent does with its tools, and what the
// tests and the install print. The dashboard shows it next to the stage. Only
// the progress goes to the terminal and the log: the rest is too much there.
import { printable } from "./terminal.js";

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

/** Where a stage's agent says what it does. */
export interface StageDeps {
  /** Where progress goes; watch prints it. */
  readonly print?: ((line: string) => void) | undefined;
  /** Told what the stage says while it works: the progress, and the rest. */
  readonly output?: OutputSink | undefined;
}

/** What the agent of `stage` says its progress with, and gives its sandboxes to tell their lines to. */
export function stageOutput(deps: StageDeps, issue: number, stage: OutputStage): { say(line: string): void; onOutput(line: OutputLine): void } {
  return {
    say(line) {
      deps.print?.(`    #${issue} ${stage}: ${line}`);
      deps.output?.(issue, stage, { kind: "note", text: line });
    },
    onOutput: (line) => deps.output?.(issue, stage, line),
  };
}

/** The longest line shown. */
const MAX_LENGTH = 300;

/** What each of the loop's tools did, or tried to do, in words. */
const TOOLS: ReadonlyMap<string, { readonly kind: OutputKind; readonly did: string; readonly tried: string }> = new Map([
  ["list_files", { kind: "read", did: "listed", tried: "list" }],
  ["read_file", { kind: "read", did: "read", tried: "read" }],
  ["search", { kind: "read", did: "searched for", tried: "search for" }],
  ["write_file", { kind: "write", did: "wrote", tried: "write" }],
  ["edit_file", { kind: "write", did: "changed", tried: "change" }],
  ["delete_file", { kind: "write", did: "deleted", tried: "delete" }],
]);

/** A program's colours, cursor movements and titles, as terminals read them. */
const TERMINAL_COMMANDS = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\^_])/g;

/** Reads a line the agent loop reported in its sandbox; undefined for anything that is not such a line. */
export function agentStep(line: string): OutputLine | undefined {
  let reported: unknown;
  try {
    reported = JSON.parse(line);
  } catch {
    // Node.js prints its warnings on stderr too.
    return undefined;
  }
  if (typeof reported !== "object" || reported === null) return undefined;
  const { tool, text, refused } = reported as Record<string, unknown>;
  if (typeof tool !== "string" || typeof text !== "string") return undefined;
  // The model's own words can have line breaks.
  if (tool === "say") return { kind: "say", text: clean(text.replace(/\s+/g, " ").trim()) };
  const known = TOOLS.get(tool);
  if (known === undefined) {
    return refused === true ? { kind: "refused", text: "asked for a tool there is not" } : undefined;
  }
  const about = text === "" && tool === "list_files" ? "the files" : text;
  return refused === true
    ? { kind: "refused", text: `${clean(`tried to ${known.tried} ${about}`)}: refused` }
    : { kind: known.kind, text: clean(`${known.did} ${about}`) };
}

/** A line a program in a sandbox printed, made harmless; undefined when there is nothing in it. */
export function printedLine(line: string): OutputLine | undefined {
  const text = clean(line);
  return text.trim() === "" ? undefined : { kind: "print", text };
}

/** The option that has a sandbox tell `tell` every line its program prints; none when nobody listens. */
export function lineTeller(tell: ((line: OutputLine) => void) | undefined): { readonly onLine?: (line: string) => void } {
  if (tell === undefined) return {};
  return {
    onLine(line) {
      const printed = printedLine(line);
      if (printed !== undefined) tell(printed);
    },
  };
}

function clean(text: string): string {
  return printable(text.replace(TERMINAL_COMMANDS, "").replaceAll("\t", "  ").trimEnd(), MAX_LENGTH);
}

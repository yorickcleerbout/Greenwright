import type { Command, CommandName, ParseError, ParseResult } from "./types.js";

/**
 * A command line starts with "/wright" (after at most 3 spaces) and the word
 * must end there: "(?=[ \t]|$)" is a lookahead that requires a space, a tab
 * or the end of the line next, so "/wrighter" is not a command.
 */
const COMMAND_LINE = /^ {0,3}\/wright(?=[ \t]|$)/;

/** GitHub's own limit for a comment body. Anything longer did not come from GitHub. */
const MAX_BODY_LENGTH = 65_536;

/** A spec hash: 12 to 64 lowercase hex characters (a prefix of a SHA-256, or all of it). */
const SPEC_HASH = /^[0-9a-f]{12,64}$/;

/** Longest revise notes accepted, in characters. Keeps prompts and comments bounded. */
const MAX_NOTES_LENGTH = 4_000;

/** Opening code fence: at most 3 spaces, then 3+ backticks or 3+ tildes (a language tag may follow). */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

/** Closing code fence: the same, but with nothing except whitespace after it. */
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/**
 * Parses a GitHub comment body and returns the /wright command it contains.
 * Never throws: every outcome is a ParseResult.
 */
export function parseCommand(body: string): ParseResult {
   // Check the size before doing any work on the text.
  if (body.length > MAX_BODY_LENGTH) {
    return fail({ reason: "too-long" });
  }
  
  // Normalise Windows (\r\n) and old Mac (\r) line endings to \n first.
  const lines = body.replace(/\r\n?/g, "\n").split("\n");

  const [first, ...others] = findCommandLines(lines);
  if (first === undefined) {
    return fail({ reason: "no-command" });
  }
  if (others.length > 0) {
    return fail({ reason: "multiple-commands" });
  }

  const { name, args } = splitCommandLine(first.text);
  return buildCommand(name, args, lines.slice(first.index + 1));
}

/** A line that holds a /wright command, and where it is in the comment. */
interface CommandLine {
  readonly index: number;
  readonly text: string;
}

/**
 * Finds every /wright command line, skipping fenced code blocks (``` or ~~~).
 * Like GitHub's Markdown renderer, a fence that is never closed runs to the
 * end of the comment, so everything after it is treated as code.
 */
function findCommandLines(lines: readonly string[]): CommandLine[] {
  const found: CommandLine[] = [];
  let openFence: string | undefined;

  lines.forEach((text, index) => {
    if (openFence !== undefined) {
      if (closesFence(text, openFence)) {
        openFence = undefined;
      }
      return;
    }

    const fence = FENCE_OPEN.exec(text)?.[1];
    if (fence !== undefined) {
      openFence = fence;
      return;
    }

    if (COMMAND_LINE.test(text)) {
      found.push({ index, text });
    }
  });

  return found;
}

/**
 * A fence is closed by the same character (` or ~), repeated at least as
 * often as in the opening fence, with nothing else on the line.
 */
function closesFence(line: string, openFence: string): boolean {
  const fence = FENCE_CLOSE.exec(line)?.[1];
  return (
    fence !== undefined &&
    fence.charAt(0) === openFence.charAt(0) &&
    fence.length >= openFence.length
  );
}

/**
 * Turns a command name and its arguments into a Command, validating the
 * arguments each command needs. One case per command keeps the rules for
 * every command in one place.
 */
function buildCommand(name: string, args: string, followingLines: readonly string[]): ParseResult {
  switch (name) {
    case "retry":
    case "cancel":
    case "status":
      return args === "" ? ok({ name }) : invalid(name, `/wright ${name} takes no arguments`);

    case "approve":
      return SPEC_HASH.test(args)
        ? ok({ name, specHash: args })
        : invalid(name, "expected the spec hash from the approval request (12 to 64 lowercase hex characters)");

    case "revise": {
      // Notes are the rest of the command line plus every line after it.
      const notes = [args, ...followingLines].join("\n").trim();
      if (notes === "") {
        return invalid(name, "tell Greenwright what to change");
      }
      if (notes.length > MAX_NOTES_LENGTH) {
        return invalid(name, `notes are limited to ${MAX_NOTES_LENGTH} characters`);
      }
      return ok({ name, notes });
    }

    default:
      return fail({ reason: "unknown-command", name });
  }
}

/** Splits "/wright approve abc123" into { name: "approve", args: "abc123" }. */
function splitCommandLine(line: string): { name: string; args: string } {
  const rest = line.replace(COMMAND_LINE, "").trim();
  const match = /^(\S*)\s*(.*)$/.exec(rest);
  return { name: match?.[1] ?? "", args: match?.[2] ?? "" };
}

function ok(command: Command): ParseResult {
  return { ok: true, command };
}

function invalid(name: CommandName, detail: string): ParseResult {
  return fail({ reason: "invalid-arguments", name, detail });
}

function fail(error: ParseError): ParseResult {
  return { ok: false, error };
}
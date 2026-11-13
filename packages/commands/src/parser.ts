import type { Command, CommandName, ParseError, ParseResult } from "./types.js";

/**
 * A command line starts with "/wright" (after at most 3 spaces) and the word
 * must end there: "(?=[ \t]|$)" is a lookahead that requires a space, a tab
 * or the end of the line next, so "/wrighter" is not a command.
 */
const COMMAND_LINE = /^ {0,3}\/wright(?=[ \t]|$)/;

/** A spec hash: 12 to 64 lowercase hex characters (a prefix of a SHA-256, or all of it). */
const SPEC_HASH = /^[0-9a-f]{12,64}$/;

/** Longest revise notes accepted, in characters. Keeps prompts and comments bounded. */
const MAX_NOTES_LENGTH = 4_000;

/**
 * Parses a GitHub comment body and returns the /wright command it contains.
 * Never throws: every outcome is a ParseResult.
 */
export function parseCommand(body: string): ParseResult {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const index = lines.findIndex((candidate) => COMMAND_LINE.test(candidate));
  // findIndex returns -1 when nothing matches, and lines[-1] is undefined.
  const line = lines[index];
  if (line === undefined) {
    return fail({ reason: "no-command" });
  }

  const { name, args } = splitCommandLine(line);
  return buildCommand(name, args, lines.slice(index + 1));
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
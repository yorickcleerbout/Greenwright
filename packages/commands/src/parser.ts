import type { Command, ParseError, ParseResult } from "./types.js";

/**
 * A command line starts with "/wright" (after at most 3 spaces) and the word
 * must end there: "(?=[ \t]|$)" is a lookahead that requires a space, a tab
 * or the end of the line next, so "/wrighter" is not a command.
 */
const COMMAND_LINE = /^ {0,3}\/wright(?=[ \t]|$)/;

/**
 * Parses a GitHub comment body and returns the /wright command it contains.
 * Never throws: every outcome is a ParseResult.
 */
export function parseCommand(body: string): ParseResult {
    const line = body.split("\n").find((candidate) => COMMAND_LINE.test(candidate));
    if (line === undefined) {
        return fail({ reason: "no-command" });
    }

    const { name, args } = splitCommandLine(line);
    if (name === "retry" || name === "cancel" || name === "status") {
        if (args !== "") {
        return fail({ reason: "invalid-arguments", name, detail: `/wright ${name} takes no arguments` });
        }
        return ok({ name });
    } 

    if (name === "approve") {
      return ok({ name, specHash: args });
    }
    
    return fail({ reason: "unknown-command", name });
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

function fail(error: ParseError): ParseResult {
  return { ok: false, error };
}
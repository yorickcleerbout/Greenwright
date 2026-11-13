import type { ParseError, ParseResult } from "./types.js";

/**
 * Parses a GitHub comment body and returns the /wright command it contains.
 *
 * Stub: always says "no command". Doing nothing is the safest possible
 * default for a component that turns untrusted text into actions.
 */
export function parseCommand(_body: string): ParseResult {
  return fail({ reason: "no-command" });
}

function fail(error: ParseError): ParseResult {
  return { ok: false, error };
}
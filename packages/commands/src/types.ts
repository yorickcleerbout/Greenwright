// The contract of @greenwright/commands.
// These types describe every possible outcome of parsing a comment, so the
// compiler forces every caller to handle each one explicitly.

/** A command a maintainer can give Greenwright, with exactly the data it needs. */
export type Command =
  | { readonly name: "approve"; readonly specHash: string }
  | { readonly name: "revise"; readonly notes: string }
  | { readonly name: "retry" }
  | { readonly name: "cancel" }
  | { readonly name: "status" };

/** "approve" | "revise" | "retry" | "cancel" | "status", derived from Command. */
export type CommandName = Command["name"];

/** Why a comment did not produce a command. */
export type ParseError =
  | { readonly reason: "no-command" }
  | { readonly reason: "multiple-commands" }
  | { readonly reason: "unknown-command"; readonly name: string }
  | { readonly reason: "invalid-arguments"; readonly name: CommandName; readonly detail: string }
  | { readonly reason: "too-long" };

/** The parser never throws: it always returns one of these two shapes. */
export type ParseResult =
  | { readonly ok: true; readonly command: Command }
  | { readonly ok: false; readonly error: ParseError };
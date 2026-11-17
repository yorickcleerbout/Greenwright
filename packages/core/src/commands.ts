// What a /wright command asks for (Section 4.2): which permission the person
// who wrote it needs, and which event it becomes. The parser (Step 2) decides
// whether a comment holds a command at all; this decides what it means.
import type { Command } from "@greenwright/commands";
import type { IssueEvent } from "./state-machine.js";

/** The permission a command needs, and the event it becomes (none for status). */
export interface CommandAction {
  readonly requires: "write" | "triage";
  readonly event?: IssueEvent;
}

/**
 * What `command` asks for.
 *
 * Stub: needs write access, and does nothing.
 */
export function commandAction(_command: Command): CommandAction {
  return { requires: "write" };
}
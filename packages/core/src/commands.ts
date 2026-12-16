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
 * What `command` asks for. Everything that changes a run needs write
 * permission; asking for the status only needs triage. The state machine
 * still decides whether the event fits the issue's current state.
 */
export function commandAction(command: Command): CommandAction {
  switch (command.name) {
    case "approve":
      return { requires: "write", event: { type: "command.approve", specHash: command.specHash } };
    case "revise":
      return { requires: "write", event: { type: "command.revise", notes: command.notes } };
    case "retry":
      return { requires: "write", event: { type: "command.retry" } };
    case "cancel":
      return { requires: "write", event: { type: "command.cancel" } };
    case "status":
      return { requires: "triage" };
    default:
      return assertNever(command);
  }
}

function assertNever(value: never): never {
  throw new Error(`unexpected command ${JSON.stringify(value)}`);
}

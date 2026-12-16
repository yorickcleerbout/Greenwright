import { describe, expect, it } from "vitest";
import { commandAction } from "../src/index.js";

const HASH = "3f9c2e1a7b4d";

describe("commandAction", () => {
  it.each([
    ["approve", { name: "approve", specHash: HASH }, { requires: "write", event: { type: "command.approve", specHash: HASH } }],
    ["revise", { name: "revise", notes: "Split the second test." }, { requires: "write", event: { type: "command.revise", notes: "Split the second test." } }],
    ["retry", { name: "retry" }, { requires: "write", event: { type: "command.retry" } }],
    ["cancel", { name: "cancel" }, { requires: "write", event: { type: "command.cancel" } }],
    ["status", { name: "status" }, { requires: "triage" }],
  ] as const)("maps /wright %s", (_name, command, action) => {
    expect(commandAction(command)).toEqual(action);
  });
});

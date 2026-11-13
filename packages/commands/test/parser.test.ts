import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/index.js";

describe("parseCommand", () => {
  describe("ignores comments that are not commands", () => {
    it.each([
      ["an empty comment", ""],
      ["ordinary text", "Looks good to me, thanks!"],
      ["/wright in the middle of a line", "Could you run /wright status please?"],
      ["a longer word that starts with /wright", "/wrighter status"],
    ])("%s", (_description, body) => {
      expect(parseCommand(body)).toEqual({ ok: false, error: { reason: "no-command" } });
    });
  });
  
  describe("recognises commands without arguments", () => {
      it.each(["retry", "cancel", "status"] as const)("/wright %s", (name) => {
          expect(parseCommand(`/wright ${name}`)).toEqual({ ok: true, command: { name } });
      });

      it("finds the command on any line of a longer comment", () => {
          const body = "Thanks for the update.\n/wright retry\nLet's see if it works now.";
          expect(parseCommand(body)).toEqual({ ok: true, command: { name: "retry" } });
      });
  });

  describe("reports unknown commands", () => {
      it("names the unknown command", () => {
          expect(parseCommand("/wright deploy")).toEqual({
              ok: false,
              error: { reason: "unknown-command", name: "deploy" },
          });
      });

      it("treats a bare /wright as an unknown, empty command", () => {
          expect(parseCommand("/wright")).toEqual({
              ok: false,
              error: { reason: "unknown-command", name: "" },
          });
      });
  });

  describe("rejects arguments on commands that take none", () => {
      it.each(["retry", "cancel", "status"] as const)("/wright %s now", (name) => {
          expect(parseCommand(`/wright ${name} now`)).toMatchObject({
              ok: false,
              error: { reason: "invalid-arguments", name },
          });
      });
  });

  describe("/wright approve", () => {
    it("accepts the 12-character spec hash from the approval request", () => {
      expect(parseCommand("/wright approve 3f9c2e1a7b4d")).toEqual({
        ok: true,
        command: { name: "approve", specHash: "3f9c2e1a7b4d" },
      });
    });

    it("accepts a full 64-character SHA-256", () => {
      const fullHash = "3f9c2e1a7b4d".padEnd(64, "0");
      expect(parseCommand(`/wright approve ${fullHash}`)).toEqual({
        ok: true,
        command: { name: "approve", specHash: fullHash },
      });
    });
  });
});
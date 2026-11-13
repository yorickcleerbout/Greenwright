import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/index.js";

describe("parseCommand", () => {
  describe("ignores comments that are not commands", () => {
    it.each([
      ["an empty comment", ""],
      ["ordinary text", "Looks good to me, thanks!"],
      ["/wright in the middle of a line", "Could you run /wright status please?"],
      ["a longer word that starts with /wright", "/wrighter status"],
      ["a quoted command", "> /wright retry"],
      ["a command indented as a code block", "    /wright retry"],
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

  describe("/wright approve rejects anything that is not a spec hash", () => {
    it.each([
      ["a missing hash", "/wright approve"],
      ["a hash that is too short", "/wright approve 3f9c2e1a7b4"],
      ["a hash that is too long", `/wright approve ${"a".repeat(65)}`],
      ["uppercase hex", "/wright approve 3F9C2E1A7B4D"],
      ["non-hex characters", "/wright approve 3f9c2e1a7b4z"],
      ["extra words after the hash", "/wright approve 3f9c2e1a7b4d please"],
    ])("%s", (_description, body) => {
      expect(parseCommand(body)).toMatchObject({
        ok: false,
        error: { reason: "invalid-arguments", name: "approve" },
      });
    });
  });

  describe("/wright revise", () => {
    it("takes the rest of the line as notes", () => {
      expect(parseCommand("/wright revise Split the second test into two.")).toEqual({
        ok: true,
        command: { name: "revise", notes: "Split the second test into two." },
      });
    });

    it("includes the lines after the command, but not the lines before it", () => {
      const body = [
        "Thanks, nearly there.",
        "/wright revise Two changes:",
        "- split the second test",
        "- rename total to subtotal",
      ].join("\n");
      expect(parseCommand(body)).toEqual({
        ok: true,
        command: {
          name: "revise",
          notes: "Two changes:\n- split the second test\n- rename total to subtotal",
        },
      });
    });

    it("rejects empty notes", () => {
      expect(parseCommand("/wright revise")).toMatchObject({
        ok: false,
        error: { reason: "invalid-arguments", name: "revise" },
      });
    });

    it("rejects notes longer than 4,000 characters", () => {
      expect(parseCommand(`/wright revise ${"x".repeat(4_001)}`)).toMatchObject({
        ok: false,
        error: { reason: "invalid-arguments", name: "revise" },
      });
    });

    it("accepts notes of exactly 4,000 characters", () => {
      const notes = "x".repeat(4_000);
      expect(parseCommand(`/wright revise ${notes}`)).toEqual({
        ok: true,
        command: { name: "revise", notes },
      });
    });
  });

  describe("handles Windows line endings", () => {
    it("normalises CRLF in revise notes", () => {
      const body = "/wright revise Two changes:\r\n- split the second test\r\n- rename total to subtotal";
      expect(parseCommand(body)).toEqual({
        ok: true,
        command: {
          name: "revise",
          notes: "Two changes:\n- split the second test\n- rename total to subtotal",
        },
      });
    });

    it("accepts a spec hash followed by CRLF", () => {
      expect(parseCommand("/wright approve 3f9c2e1a7b4d\r\n")).toEqual({
        ok: true,
        command: { name: "approve", specHash: "3f9c2e1a7b4d" },
      });
    });
  });

  describe("ignores commands inside fenced code blocks", () => {
    it.each([
      ["a backtick fence", "```\n/wright retry\n```"],
      ["a tilde fence", "~~~\n/wright retry\n~~~"],
      ["a fence with a language tag", "```text\n/wright retry\n```"],
      ["a fence that is never closed", "Example:\n```\n/wright retry"],
      ["a longer fence that a shorter one cannot close", "````\n```\n/wright retry\n````"],
    ])("%s", (_description, body) => {
      expect(parseCommand(body)).toEqual({ ok: false, error: { reason: "no-command" } });
    });

    it("still finds a command after a closed fence", () => {
      const body = "```\nexample output\n```\n/wright retry";
      expect(parseCommand(body)).toEqual({ ok: true, command: { name: "retry" } });
    });
  });

  describe("rejects comments with more than one command", () => {
    it("two commands on separate lines", () => {
      expect(parseCommand("/wright retry\n/wright cancel")).toEqual({
        ok: false,
        error: { reason: "multiple-commands" },
      });
    });

    it("a /wright line inside revise notes", () => {
      const body = "/wright revise Please change this:\n/wright approve 3f9c2e1a7b4d";
      expect(parseCommand(body)).toEqual({
        ok: false,
        error: { reason: "multiple-commands" },
      });
    });

    it("but not a second command inside a code block", () => {
      const body = "/wright retry\n```\n/wright cancel\n```";
      expect(parseCommand(body)).toEqual({ ok: true, command: { name: "retry" } });
    });
  });

  describe("limits the size of a comment", () => {
    it("rejects a body longer than 65,536 characters", () => {
      const body = `/wright status\n${"x".repeat(65_536)}`;
      expect(parseCommand(body)).toEqual({ ok: false, error: { reason: "too-long" } });
    });

    it("accepts a body of exactly 65,536 characters", () => {
      const command = "/wright status\n";
      const body = command + "x".repeat(65_536 - command.length);
      expect(parseCommand(body)).toEqual({ ok: true, command: { name: "status" } });
    });
  });

  describe("handles Unicode line separators inside a command line", () => {
    it("keeps them in revise notes", () => {
      expect(parseCommand("/wright revise fix\u2028this")).toEqual({
        ok: true,
        command: { name: "revise", notes: "fix\u2028this" },
      });
    });

    it("reports arguments on retry as invalid, not as an unknown command", () => {
      expect(parseCommand("/wright retry a\u2028a")).toMatchObject({
        ok: false,
        error: { reason: "invalid-arguments", name: "retry" },
      });
    });
  });
});
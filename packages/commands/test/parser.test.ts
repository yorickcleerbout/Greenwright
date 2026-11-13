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
});
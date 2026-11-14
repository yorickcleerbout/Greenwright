import { describe, expect, it } from "vitest";
import { parseInitArgs } from "../src/args.js";

describe("parseInitArgs", () => {
  it("reads a personal App's owner", () => {
    expect(parseInitArgs(["--user", "yorick"])).toEqual({ ok: true, value: { owner: { kind: "user" }, login: "yorick" } });
  });

  it("reads an organization App's owner", () => {
    expect(parseInitArgs(["--org", "acme"])).toEqual({
      ok: true,
      value: { owner: { kind: "organization", name: "acme" }, login: "acme" },
    });
  });

  it.each([
    ["nothing", []],
    ["both owners", ["--user", "yorick", "--org", "acme"]],
    ["a misspelled option", ["--usr", "yorick"]],
    ["a stray word", ["--user", "yorick", "please"]],
    ["an option without a value", ["--user"]],
    ["a name GitHub would not allow", ["--org", "../evil"]],
  ])("refuses %s", (_description, args) => {
    expect(parseInitArgs(args)).toMatchObject({ ok: false });
  });
});
import { describe, expect, it } from "vitest";
import { parseInitArgs, parseWatchArgs } from "../src/args.js";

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
describe("parseWatchArgs", () => {
  it("reads where to keep a log, as an absolute path or one in the home folder", () => {
    expect(parseWatchArgs(["--repo", "acme/shop", "--log", "~/.greenwright/watch-acme-shop.log"])).toMatchObject({
      ok: true,
      value: { repo: { owner: "acme", name: "shop" }, log: "~/.greenwright/watch-acme-shop.log" },
    });
    expect(parseWatchArgs(["--repo", "acme/shop", "--log", "/var/log/greenwright/shop.log"])).toMatchObject({
      ok: true,
      value: { log: "/var/log/greenwright/shop.log" },
    });
    expect(parseWatchArgs(["--repo", "acme/shop", "--log", "C:\\Logs\\shop.log"])).toMatchObject({ ok: true, value: { log: "C:\\Logs\\shop.log" } });
    // Without --log, no log: the terminal or the service manager keeps the output.
    expect(parseWatchArgs(["--repo", "acme/shop"])).toEqual({
      ok: true,
      value: { repo: { owner: "acme", name: "shop" }, label: "wright", intervalMs: 60_000 },
    });
  });

  it("refuses a relative log path: a service starts in a folder nobody chose", () => {
    expect(parseWatchArgs(["--repo", "acme/shop", "--log", "watch.log"])).toEqual({
      ok: false,
      error: "--log takes an absolute path, or one starting with ~/ (a service's working folder is not yours to guess)",
    });
  });
});

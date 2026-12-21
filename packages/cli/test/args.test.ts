import { describe, expect, it } from "vitest";
import { parseInitArgs, parseStartArgs, parseWatchArgs } from "../src/args.js";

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

describe("parseStartArgs", () => {
  it("reads the label, the interval and the log, with watch's defaults, and no repository: start serves every listed one", () => {
    expect(parseStartArgs([])).toEqual({ ok: true, value: { label: "wright", intervalMs: 60_000 } });
    expect(parseStartArgs(["--label", "build-me", "--interval", "30", "--log", "~/.greenwright/logs/greenwright.log"])).toEqual({
      ok: true,
      value: { label: "build-me", intervalMs: 30_000, log: "~/.greenwright/logs/greenwright.log" },
    });
  });

  it("refuses what watch refuses, and --repo, which only watch takes", () => {
    expect(parseStartArgs(["--interval", "5"])).toEqual({ ok: false, error: "--interval must be a whole number of seconds from 10 to 3600" });
    expect(parseStartArgs(["--label", "wright,bug"])).toEqual({
      ok: false,
      error: '"wright,bug" cannot be used as a label (at most 50 characters, no commas)',
    });
    expect(parseStartArgs(["--log", "start.log"])).toEqual({
      ok: false,
      error: "--log takes an absolute path, or one starting with ~/ (a service's working folder is not yours to guess)",
    });
    expect(parseStartArgs(["--repo", "acme/shop"])).toMatchObject({ ok: false, error: expect.stringContaining("--repo") });
  });
});

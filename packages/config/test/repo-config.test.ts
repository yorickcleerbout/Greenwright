import { describe, expect, it } from "vitest";
import { parseRepoConfig } from "../src/index.js";

describe("parseRepoConfig", () => {
  it("rejects an empty file", () => {
    expect(parseRepoConfig("")).toMatchObject({ ok: false });
  });

  it("accepts the smallest valid config", () => {
    expect(parseRepoConfig("version: 1\n")).toEqual({ ok: true, value: { version: 1 } });
  });

  it("accepts every security setting", () => {
    const text = [
      "version: 1",
      "budgets:",
      "  max_tokens_per_issue: 2000000",
      "  max_cost_usd_per_issue: 12.5",
      "  max_runtime_minutes: 60",
      "gates:",
      "  spec_approval: true",
      "tdd:",
      "  enforce: strict",
      "policy:",
      '  protected_paths: ["infra/**", "migrations/**"]',
    ].join("\n");

    expect(parseRepoConfig(text)).toEqual({
      ok: true,
      value: {
        version: 1,
        budgets: { max_tokens_per_issue: 2_000_000, max_cost_usd_per_issue: 12.5, max_runtime_minutes: 60 },
        gates: { spec_approval: true },
        tdd: { enforce: "strict" },
        policy: { protected_paths: ["infra/**", "migrations/**"] },
      },
    });
  });

    it("accepts how the tests are run: a command as an argument list, and how their results are read", () => {
    const text = [
      "version: 1",
      "tdd:",
      "  report: junit",
      "commands:",
      "  test: [npx, vitest, run, --reporter=junit, --outputFile=/outputs/junit.xml]",
    ].join("\n");

    expect(parseRepoConfig(text)).toEqual({
      ok: true,
      value: {
        version: 1,
        tdd: { report: "junit" },
        commands: { test: ["npx", "vitest", "run", "--reporter=junit", "--outputFile=/outputs/junit.xml"] },
      },
    });
    expect(parseRepoConfig("version: 1\ntdd:\n  report: exit-code")).toEqual({ ok: true, value: { version: 1, tdd: { report: "exit-code" } } });
  });

  it("accepts which files are tests, and how many production lines a red commit may add as stubs", () => {
    expect(parseRepoConfig('version: 1\ntdd:\n  test_paths: ["**/*.test.ts", "tests/**"]\n  max_stub_lines: 10')).toEqual({
      ok: true,
      value: { version: 1, tdd: { test_paths: ["**/*.test.ts", "tests/**"], max_stub_lines: 10 } },
    });
  });

  describe("reports each problem with the path of the offending key", () => {
    it.each([
      ["a budget that is not a number", "budgets:\n  max_cost_usd_per_issue: forty", "budgets.max_cost_usd_per_issue"],
      ["an infinite budget", "budgets:\n  max_cost_usd_per_issue: .inf", "budgets.max_cost_usd_per_issue"],
      ["a NaN budget", "budgets:\n  max_cost_usd_per_issue: .nan", "budgets.max_cost_usd_per_issue"],
      ["a negative budget", "budgets:\n  max_runtime_minutes: -5", "budgets.max_runtime_minutes"],
      ["a fractional token budget", "budgets:\n  max_tokens_per_issue: 1.5", "budgets.max_tokens_per_issue"],
      ["an unknown enforcement level", "tdd:\n  enforce: relaxed", "tdd.enforce"],
      ["a gate written as yes", "gates:\n  spec_approval: yes", "gates.spec_approval"],
      ["an empty protected path", 'policy:\n  protected_paths: [""]', "policy.protected_paths.0"],
      ["an unknown way to read test results", "tdd:\n  report: tap", "tdd.report"],
      ["a test command written as one string, which would need a shell", "commands:\n  test: npm test", "commands.test"],
      ["an empty test command", "commands:\n  test: []", "commands.test"],
      ["an empty argument", 'commands:\n  test: [npm, ""]', "commands.test.1"],
      ["an argument with a line break", 'commands:\n  test: [npm, "a\\nb"]', "commands.test.1"],
      ["an argument with a NUL character", 'commands:\n  test: [npm, "a\\0b"]', "commands.test.1"],
      ["no test paths at all", "tdd:\n  test_paths: []", "tdd.test_paths"],
      ["an empty test path", 'tdd:\n  test_paths: [""]', "tdd.test_paths.0"],
      ["a negative number of stub lines", "tdd:\n  max_stub_lines: -1", "tdd.max_stub_lines"],
      ["a fractional number of stub lines", "tdd:\n  max_stub_lines: 2.5", "tdd.max_stub_lines"],
    ])("%s", (_description, settings, path) => {
      expect(parseRepoConfig(`version: 1\n${settings}`)).toMatchObject({ ok: false, errors: [{ path }] });
    });

    it("names a misspelled key, so a typo cannot silently drop a setting", () => {
      expect(parseRepoConfig("version: 1\ngates:\n  spec_aproval: true")).toEqual({
        ok: false,
        errors: [{ path: "gates", message: expect.stringContaining("spec_aproval") }],
      });
    });

    it("rejects any version other than 1", () => {
      expect(parseRepoConfig("version: 2")).toMatchObject({ ok: false, errors: [{ path: "version" }] });
    });
  });

  describe("never acts on a file the YAML parser had to guess about", () => {
    it.each([
      ["an unclosed brace", "version: 1\nbudgets: {max_tokens_per_issue: 3"],
      ["a key written twice", "version: 1\ngates:\n  spec_approval: true\ngates:\n  spec_approval: false"],
      ["a tab used for indentation", "version: 1\ngates:\n\tspec_approval: true"],
    ])("%s", (_description, text) => {
      expect(parseRepoConfig(text)).toMatchObject({
        ok: false,
        errors: [{ path: "", message: expect.stringMatching(/at line \d+, column \d+$/) }],
      });
    });
  });

    describe("refuses YAML that tries to exhaust memory", () => {
    it("rejects a 'billion laughs' alias bomb without throwing", () => {
      // Each line repeats the previous one nine times: about 230 bytes that
      // would expand to over half a million strings (9^6) if resolved.
      const bomb = [
        'a: &a ["lol","lol","lol","lol","lol","lol","lol","lol","lol"]',
        "b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]",
        "c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]",
        "d: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]",
        "e: &e [*d,*d,*d,*d,*d,*d,*d,*d,*d]",
        "f: [*e,*e,*e,*e,*e,*e,*e,*e,*e]",
      ].join("\n");

      expect(() => parseRepoConfig(bomb)).not.toThrow();
      expect(parseRepoConfig(bomb)).toMatchObject({
        ok: false,
        errors: [{ path: "", message: expect.stringContaining("aliases") }],
      });
    });

    it("rejects even a single, harmless-looking alias", () => {
      const text = "version: 1\nbudgets: {max_tokens_per_issue: &n 100, max_runtime_minutes: *n}";
      expect(parseRepoConfig(text)).toMatchObject({
        ok: false,
        errors: [{ path: "", message: expect.stringContaining("aliases") }],
      });
    });
  });

    describe("limits the size of the file", () => {
    it("rejects a file longer than 65,536 characters", () => {
      const text = `version: 1\n#${"x".repeat(65_536)}`;
      expect(parseRepoConfig(text)).toEqual({
        ok: false,
        errors: [{ path: "", message: "the file is larger than 65536 characters" }],
      });
    });

    it("accepts a file of exactly 65,536 characters", () => {
      const start = "version: 1\n#";
      const text = start + "x".repeat(65_536 - start.length);
      expect(parseRepoConfig(text)).toEqual({ ok: true, value: { version: 1 } });
    });
  });
});
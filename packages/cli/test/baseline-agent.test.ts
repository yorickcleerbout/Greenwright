import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { hostPathFrom, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBaselineAgent } from "../src/baseline-agent.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const COMMIT = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
const TOKEN = "ghs_test-only-installation-token";
const ISSUE = { repo: "acme/shop", number: 7 };

/** A Node.js project as it is on the default branch: npm, with a test script. */
const NPM_PROJECT: Record<string, string> = {
  "package.json": '{ "name": "shop", "scripts": { "test": "vitest run" } }',
  "package-lock.json": "{}",
};

/** A JUnit report with one passing test, and whatever `more` adds. */
const junit = (more = "") => `<testsuites><testsuite name="s"><testcase classname="cart.test.ts" name="adds an item"/>${more}</testsuite></testsuites>`;

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-baseline-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

interface Machine {
  /** The files of the default branch. */
  files?: Record<string, string>;
  install?: { exitCode: number; stderr?: string };
  /** What the test run ends with, and the report it writes to /outputs (none if undefined). */
  tests?: { exitCode: number; report?: string };
  clone?: { exitCode: number; stderr?: string };
}

/**
 * A fake machine: git "clones" `files` into the workspace folder it is
 * given, and the container runtime plays the install and the test run, which
 * writes its report into the folder mounted at /outputs. Records every call.
 */
function fakeMachine(machine: Machine = {}) {
  const calls: { command: string; args: readonly string[]; env?: Readonly<Record<string, string>> | undefined; signal?: AbortSignal | undefined }[] = [];
  const reply = (exitCode: number, stdout = "", stderr = ""): ProcessOutcome => ({
    ok: true,
    value: { exitCode, stdout, stderr, timedOut: false, truncated: false },
  });
  const run: RunProcess = async (command, args, options) => {
    calls.push({ command, args, env: options.env, signal: options.signal });
    if (command === "git" && args.includes("clone")) {
      if (machine.clone !== undefined) return reply(machine.clone.exitCode, "", machine.clone.stderr ?? "");
      const workspace = args.at(-1) ?? "";
      for (const [path, content] of Object.entries(machine.files ?? NPM_PROJECT)) {
        await mkdir(dirname(join(workspace, path)), { recursive: true });
        await writeFile(join(workspace, path), content);
      }
      return reply(0);
    }
    if (command === "git") return reply(0, `${COMMIT}\n`);
    const name = args[args.indexOf("--name") + 1] ?? "";
    if (name.startsWith("greenwright-install-")) {
      return reply(machine.install?.exitCode ?? 0, "", machine.install?.stderr ?? "");
    }
    if (name.startsWith("greenwright-baseline-")) {
      const tests = machine.tests ?? { exitCode: 0, report: junit() };
      const outputs = /source=([^,]+),target=\/outputs/.exec(args.join(" "))?.[1];
      if (tests.report !== undefined && outputs !== undefined) {
        await writeFile(join(hostPathFrom(outputs, process.platform), "junit.xml"), tests.report);
      }
      return reply(tests.exitCode);
    }
    return reply(0);
  };
  return { run, calls };
}

/** The baseline agent on `machine`, and what it printed. */
function agentOn(machine: ReturnType<typeof fakeMachine>, token: { ok: true; value: string } | { ok: false; error: string } = { ok: true, value: TOKEN }) {
  const printed: string[] = [];
  const baseline = createBaselineAgent({
    run: machine.run,
    runtime: { command: "podman", platform: process.platform },
    home,
    image: NODE,
    egressEnv: { HTTPS_PROXY: "http://10.89.1.2:3128" },
    readToken: async () => token,
    print: (line) => printed.push(line),
  });
  return { baseline, printed };
}

/** Whatever the outcome, the run's folder is gone. */
async function runFolders(): Promise<string[]> {
  const runs = join(home, ".greenwright", "runs");
  return existsSync(runs) ? await readdir(runs) : [];
}

describe("the baseline agent", () => {
  it("clones the default branch with a token that can read it, installs, runs the tests, and is green when they pass", async () => {
    const machine = fakeMachine();
    const { baseline, printed } = agentOn(machine);

    expect(await baseline(ISSUE)).toEqual({ green: true });
    const clone = machine.calls.find((call) => call.args.includes("clone"));
    expect(clone?.args.at(-2)).toBe("https://github.com/acme/shop.git");
    expect(JSON.stringify(clone?.env)).toContain(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"));
    const names = machine.calls.filter((call) => call.args[0] === "run").map((call) => call.args[call.args.indexOf("--name") + 1] ?? "");
    expect(names.map((name) => name.replace(/-[0-9a-f]{8}$/, ""))).toEqual(["greenwright-install", "greenwright-baseline"]);
    expect(printed).toEqual([
      "    #7 baseline: cloned acme/shop at 0a1b2c3 (npm)",
      "    #7 baseline: installing the dependencies",
      "    #7 baseline: running the tests: npm test",
      "    #7 baseline: green, 1 test(s)",
    ]);
    expect(await runFolders()).toEqual([]);
  });

  it("runs every program so that it can be stopped when the run is cancelled", async () => {
    const machine = fakeMachine();
    const { signal } = new AbortController();
    await agentOn(machine).baseline({ ...ISSUE, signal });
    expect(machine.calls.map((call) => call.signal)).toEqual(machine.calls.map(() => signal));
  });

  it("is red when tests fail, naming them as plain text that pings and links nobody", async () => {
    const more = '<testcase name="totals"><failure/></testcase><testcase name="asks @octocat about #12"><error/></testcase>';
    const machine = fakeMachine({ tests: { exitCode: 1, report: junit(more) } });

    expect(await agentOn(machine).baseline(ISSUE)).toEqual({
      green: false,
      reason: "The existing tests fail on the default branch (commit `0a1b2c3`): 2 of 3 failed.\n\n- totals\n- asks @\u200Boctocat about #\u200B12",
    });
    expect(await runFolders()).toEqual([]);
  });

  it("says how many more failed than it names", async () => {
    const many = Array.from({ length: 23 }, (_value, index) => `<testcase name="t${index}"><failure/></testcase>`).join("");
    const machine = fakeMachine({ tests: { exitCode: 1, report: junit(many) } });
    const result = await agentOn(machine).baseline(ISSUE);
    expect(result.green ? "" : result.reason).toMatch(/: 23 of 24 failed\.\n\n- t0\n[\s\S]*\n- t19\n- and 3 more$/);
  });

  it("is red on the exit code when the report names no failing test", async () => {
    const machine = fakeMachine({ tests: { exitCode: 2, report: junit() } });
    expect(await agentOn(machine).baseline(ISSUE)).toEqual({
      green: false,
      reason:
        "The existing tests fail on the default branch (commit `0a1b2c3`): the test command ended with exit code 2, although its JUnit report names no failing test.",
    });
  });

  it("follows the repository's config on that commit: its test command, and tdd.report: exit-code", async () => {
    const files = { ...NPM_PROJECT, ".greenwright/config.yml": "version: 1\ntdd:\n  report: exit-code\ncommands:\n  test: [npx, jest, --ci]\n" };
    const machine = fakeMachine({ files, tests: { exitCode: 1 } });

    expect(await agentOn(machine).baseline(ISSUE)).toEqual({
      green: false,
      reason:
        "The existing tests fail on the default branch (commit `0a1b2c3`): the test command ended with exit code 1. The failing tests are not named, because this repository sets `tdd.report: exit-code`.",
    });
    const tests = machine.calls.find(
      (call) => call.args[0] === "run" && (call.args[call.args.indexOf("--name") + 1] ?? "").startsWith("greenwright-baseline-"),
    );
    expect(tests?.args.slice(-3)).toEqual(["npx", "jest", "--ci"]);
  });

  describe("blocks, with the reason, when the tests cannot run", () => {
    it.each<[string, Machine, string]>([
      ["a repository without a lockfile", { files: { "package.json": "{}" } }, "there is no lockfile"],
      ["a project without tests", { files: { "package.json": "{}", "package-lock.json": "{}" } }, 'package.json has no "test" script'],
      [
        "a config that is not valid",
        { files: { ...NPM_PROJECT, ".greenwright/config.yml": "version: 1\ncommands:\n  test: npm test\n" } },
        ".greenwright/config.yml is not valid: commands.test",
      ],
      [
        "an install that fails",
        { install: { exitCode: 1, stderr: "npm error 404 Not Found - GET https://registry.npmjs.org/left-pad" } },
        "npm could not install the dependencies \\(exit code 1\\): npm error 404 Not Found - GET https:\u200B//registry.npmjs.org/left-pad",
      ],
      ["tests that write no report", { tests: { exitCode: 0 } }, "the tests wrote no JUnit report to /outputs/junit.xml"],
    ])("%s", async (_description, setup, reason) => {
      const result = await agentOn(fakeMachine(setup)).baseline(ISSUE);
      expect(result.green).toBe(false);
      expect(result.green ? "" : result.reason).toMatch(/^Greenwright cannot run the existing tests on the default branch \(commit `0a1b2c3`\): /);
      expect(result.green ? "" : result.reason).toContain(reason);
      expect(await runFolders()).toEqual([]);
    });
  });

  describe("fails the run, so /wright retry can try again, when GitHub cannot be reached", () => {
    it("no token", async () => {
      const { baseline } = agentOn(fakeMachine(), { ok: false, error: "GitHub answered 502" });
      await expect(baseline(ISSUE)).rejects.toThrow("GitHub answered 502");
    });

    it("no clone", async () => {
      const { baseline } = agentOn(fakeMachine({ clone: { exitCode: 128, stderr: "fatal: unable to access 'https://github.com/acme/shop.git/'" } }));
      await expect(baseline(ISSUE)).rejects.toThrow("could not clone acme/shop");
      expect(await runFolders()).toEqual([]);
    });
  });
});

// The machine for the end-to-end replays: git and the container runtime,
// faked at the command line, as Greenwright drives them (ADR-0014).
//
// - git fetches from the fake GitHub: a clone or a fetch of a commit writes
//   that commit's files into the workspace.
// - The install sandbox succeeds.
// - The test sandboxes (baseline and verifier) run a tiny test runner over
//   the workspace and write a JUnit report to /outputs, so whether a test
//   passes follows from the files, as it would: a line
//   `check("name", "src/file.js", "text")` in a *.test.js file is a test that
//   passes when src/file.js contains the text.
// - The agent sandboxes (intake, spec writer, planner, builder, reviewer)
//   answer as the agent loop prints, from a script of model answers per
//   agent, which a replay writes; each answer can look at what it was asked.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { hostPathFrom, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import type { FakeGitHub } from "./fake-github.js";

/** The agents whose sandboxes answer from a script. */
export type ScriptedAgent = "intake" | "spec-writer" | "planner" | "builder" | "reviewer";

/** What a scripted answer sees: the data line of the request, and the whole input the sandbox got. */
export interface Asked {
  readonly data: Record<string, unknown>;
  readonly messages: readonly { readonly role: string; readonly content: unknown }[];
}

/** One scripted answer: what the agent loop (or the intake program) prints. */
export type Answer = (asked: Asked) => unknown;

/** A model's final message: `text` as its only block. */
export const said = (text: string) => ({ type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] });
/** The agent loop's output for a final answer of `value` as JSON, after `turns` turns. */
export const answers =
  (value: unknown, turns = 3): Answer =>
  () => ({ status: 200, turns, body: said(JSON.stringify(value)) });
/** The intake program's output for `value`. */
export const intakeSays =
  (value: unknown): Answer =>
  () => ({ status: 200, body: said(JSON.stringify(value)) });
/** The builder's output: a commit message and the files it changed. */
export const builds =
  (message: string, changes: readonly { path: string; content: string }[], text?: string): Answer =>
  () => ({ status: 200, turns: 6, body: said(text ?? JSON.stringify({ message })), changes: changes.map((file) => ({ ...file, mode: "100644" })) });

const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } });

export function createFakeMachine(github: FakeGitHub, script: Partial<Record<ScriptedAgent, Answer[]>>) {
  /** Which commit each workspace fetched, by its folder. */
  const fetched = new Map<string, string>();
  /** Every sandbox started, by profile, in order; and what each scripted agent was asked. */
  const sandboxes: string[] = [];
  const asked: { agent: ScriptedAgent; data: Record<string, unknown> }[] = [];
  /** Agents asked for more answers than their script holds. */
  const unscripted: string[] = [];
  /** Everything each container was given: its command line and its stdin, for checks that a secret never got in. */
  const inputs: string[] = [];

  const writeCommit = async (workspace: string, commit: string) => {
    for (const [path, content] of github.filesAt(commit) ?? []) {
      await mkdir(dirname(join(workspace, path)), { recursive: true });
      await writeFile(join(workspace, path), content);
    }
  };

  const run: RunProcess = async (command, args, options) => {
    if (command === "git") {
      const at = args.indexOf("-C");
      const workspace = at === -1 ? (args.at(-1) ?? "") : (args[at + 1] ?? "");
      if (args.includes("clone")) {
        fetched.set(workspace, github.refs.get("main") ?? "");
        await writeCommit(workspace, github.refs.get("main") ?? "");
      } else if (args.includes("fetch")) {
        fetched.set(workspace, args.at(-1) ?? "");
      } else if (args.includes("checkout")) {
        await writeCommit(workspace, fetched.get(workspace) ?? "");
      } else if (args.includes("rev-parse")) {
        return reply(0, `${fetched.get(workspace) ?? ""}\n`);
      }
      return reply(0);
    }

    inputs.push(`${command} ${args.join(" ")}\n${options.input ?? ""}`);
    const name = args[args.indexOf("--name") + 1] ?? "";
    const profile = /^greenwright-([a-z-]+)-[0-9a-f]+$/.exec(name)?.[1] ?? name;
    sandboxes.push(profile);
    const mount = (target: string) => {
      const source = new RegExp(`source=([^,]+),target=${target}(?:,|\\s|$)`).exec(args.join(" "))?.[1];
      return source === undefined ? undefined : hostPathFrom(source, process.platform);
    };

    if (profile === "install") {
      options.onLine?.("added 214 packages in 3s", "stdout");
      return reply(0);
    }
    if (profile === "baseline" || profile === "verifier") {
      const [workspace, outputs] = [mount("/workspace"), mount("/outputs")];
      if (workspace === undefined || outputs === undefined) throw new Error(`the ${profile} sandbox has no workspace or outputs mount: ${args.join(" ")}`);
      const report = await runChecks(workspace);
      await writeFile(join(outputs, "junit.xml"), report.xml);
      for (const line of report.lines) options.onLine?.(line, "stdout");
      return reply(report.failed ? 1 : 0);
    }
    if (["intake", "spec-writer", "planner", "builder", "reviewer"].includes(profile)) {
      const agent = profile as ScriptedAgent;
      const input = JSON.parse(options.input ?? "{}") as { request: { messages: { role: string; content: unknown }[] } };
      const messages = input.request.messages;
      const first = messages[0]?.content;
      const data = typeof first === "string" ? (JSON.parse(first.split("\n").at(-1) ?? "{}") as Record<string, unknown>) : {};
      asked.push({ agent, data });
      const next = script[agent]?.shift();
      if (next === undefined) {
        unscripted.push(agent);
        return reply(0, JSON.stringify({ error: "turns" }));
      }
      // The loop reports its steps while it works; the intake program has none.
      if (agent !== "intake") options.onLine?.(JSON.stringify({ tool: "read_file", text: `src/cart.js for the ${agent}` }), "stderr");
      return reply(0, JSON.stringify(next({ data, messages })));
    }
    return reply(0);
  };

  return { run, sandboxes, asked, unscripted, inputs };
}

/** Runs every `check(...)` line of the workspace's *.test.js files; a JUnit report, what the runner prints, and whether any failed. */
async function runChecks(workspace: string): Promise<{ xml: string; lines: string[]; failed: boolean }> {
  const cases: string[] = [];
  const lines: string[] = [];
  let failed = false;
  for (const file of await testFiles(workspace)) {
    const text = await readFile(join(workspace, file), "utf8");
    for (const [, name, path, needle] of text.matchAll(/check\("([^"]+)", "([^"]+)", "([^"]+)"\)/g)) {
      let content = "";
      try {
        content = await readFile(join(workspace, path ?? ""), "utf8");
      } catch {
        content = "";
      }
      const classname = file.split(sep).join("/");
      const passes = content.includes(needle ?? "");
      lines.push(`\u001b[2m${passes ? "✓" : "✗"}\u001b[22m ${name}`);
      if (passes) {
        cases.push(`<testcase classname="${classname}" name="${name}"/>`);
      } else {
        failed = true;
        cases.push(
          `<testcase classname="${classname}" name="${name}"><failure type="AssertionError" message="expected ${path} to contain ${needle}"/></testcase>`,
        );
      }
    }
  }
  return { xml: `<testsuites><testsuite name="all">${cases.join("")}</testsuite></testsuites>`, lines, failed };
}

async function testFiles(root: string, folder = root): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...(await testFiles(root, path)));
    else if (entry.name.endsWith(".test.js")) found.push(relative(root, path));
  }
  return found.sort();
}

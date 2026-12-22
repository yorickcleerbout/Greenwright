import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSpecAgent, type SpecAgentDeps } from "../src/spec-agent.js";
import { renderSpecComment, specText } from "../src/spec-comment.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const COMMIT = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
const RUN = { runId: "acme-shop-7-00000001", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const ISSUE = { repo: "acme/shop", number: 7, author: "dana", title: "Add discount codes", body: "SAVE10 should take 10% off.", comments: [] };
const MODELS = { specWriter: "claude-sonnet-5-5", planner: "claude-opus-5-5" };

const SPEC = {
  title: "Discount codes",
  problem: "Codes do nothing.",
  acceptance_criteria: [{ given: "a cart of 50.00", when: "SAVE10 is applied", then: "the total is 45.00" }],
};
const PLAN = {
  tests: [{ name: "SAVE10 takes 10% off", criterion: "AC1", failure: "assertion: 45.00 but was 50.00" }],
  estimate: { tokens: 300_000, minutes: 20 },
};

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-spec-agent-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** The agent loop's output with `answer` as the model's final answer. */
const loopOutput = (answer: object | string) =>
  JSON.stringify({
    status: 200,
    turns: 4,
    body: {
      type: "message",
      role: "assistant",
      stop_reason: "end_turn",
      content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }],
    },
  });

interface World {
  /** Told each sandbox before it answers, and whether its work can be stopped. */
  onSandbox?: (profile: string, stoppable: boolean) => void;
  spec?: object | string;
  plan?: object;
  authorCanWrite?: boolean;
  /** The text of the issue's spec comment, if it has one. */
  specComment?: string;
  writeFails?: boolean;
}

/** A fake machine and GitHub: git "clones" a small project, and the sandboxes answer as the spec writer and planner. */
function fakeWorld(world: World = {}) {
  const inputs: { profile: string; input: { request: { model: string; messages: { content: string }[] } } }[] = [];
  const written: string[] = [];
  const printed: string[] = [];
  const reply = (stdout: string): ProcessOutcome => ({ ok: true, value: { exitCode: 0, stdout, stderr: "", timedOut: false, truncated: false } });
  const run: RunProcess = async (command, args, options) => {
    if (command === "git" && args.includes("clone")) {
      const workspace = args.at(-1) ?? "";
      await mkdir(workspace, { recursive: true });
      await writeFile(join(workspace, "package.json"), "{}");
      return reply("");
    }
    if (command === "git") return reply(`${COMMIT}\n`);
    const name = args[args.indexOf("--name") + 1] ?? "";
    const profile = name.startsWith("greenwright-spec-writer-") ? "spec-writer" : "planner";
    world.onSandbox?.(profile, options.signal !== undefined);
    inputs.push({ profile, input: JSON.parse(options.input ?? "{}") as (typeof inputs)[number]["input"] });
    return reply(loopOutput(profile === "spec-writer" ? (world.spec ?? SPEC) : (world.plan ?? PLAN)));
  };
  const deps: SpecAgentDeps = {
    run,
    runtime: { command: "podman", platform: process.platform },
    home,
    image: NODE,
    models: MODELS,
    readToken: async () => ({ ok: true, value: "ghs_test-only-read-token" }),
    readIssue: async () => ({ ok: true, value: ISSUE }),
    authorCanWrite: async () => ({ ok: true, value: world.authorCanWrite ?? true }),
    readSpecComment: async () => ({ ok: true, value: world.specComment }),
    writeSpecComment: async (_number, text) => {
      if (world.writeFails === true) return { ok: false, error: "GitHub refused to write the spec comment (HTTP 403)" };
      written.push(text);
      return { ok: true, value: undefined };
    },
    print: (line) => printed.push(line),
  };
  return { deps, inputs, written, printed };
}

/** The data line of a request. */
const dataOf = (request: { messages: { content: string }[] }) => JSON.parse(request.messages[0]?.content.split("\n").at(-1) ?? "{}") as Record<string, unknown>;

/** Whatever happened, the run's folder is gone. */
async function runFolders(): Promise<string[]> {
  const runs = join(home, ".greenwright", "runs");
  return existsSync(runs) ? await readdir(runs) : [];
}

describe("the spec agent", () => {
  it("stops when its run is cancelled: no planner after the spec writer, and no spec comment after the planner", async () => {
    for (const [at, asked] of [
      ["spec-writer", ["spec-writer"]],
      ["planner", ["spec-writer", "planner"]],
    ] as const) {
      const stop = new AbortController();
      const couldStop: boolean[] = [];
      const world = fakeWorld({
        onSandbox: (profile, stoppable) => {
          couldStop.push(stoppable);
          if (profile === at) stop.abort(new Error("the run was cancelled"));
        },
      });
      const ended = await createSpecAgent(world.deps)({ repo: "acme/shop", number: 7, run: RUN, signal: stop.signal }).catch((error: Error) => error.message);
      expect({ ended, asked: world.inputs.map((call) => call.profile), written: world.written }).toEqual({
        ended: "the run was cancelled",
        asked,
        written: [],
      });
      expect(couldStop).not.toContain(false);
    }
  });

  it("writes the spec, then the plan, each with its own model, posts both, and returns them as the text to hash", async () => {
    const world = fakeWorld();
    const result = await createSpecAgent(world.deps)({ repo: "acme/shop", number: 7, run: RUN });

    expect(world.inputs.map((call) => [call.profile, call.input.request.model])).toEqual([
      ["spec-writer", "claude-sonnet-5-5"],
      ["planner", "claude-opus-5-5"],
    ]);
    expect(dataOf(world.inputs[0]?.input.request ?? { messages: [] })).toMatchObject({ title: "Add discount codes", author: "dana" });
    const spec = JSON.parse(world.inputs[1]?.input.request.messages[0]?.content.split("\n").at(-1) ?? "{}") as { spec: string };
    expect(spec.spec).toMatch(/^# Discount codes\n/);

    expect(typeof result === "object" && result.forceApproval).toBe(false);
    const text = typeof result === "object" ? result.text : "";
    expect(text).toMatch(/^# Discount codes\n[\s\S]*\n# Plan\n/);
    // The plan ends with the commit it was written against: the hash, and so the approval, covers it.
    expect(text.endsWith(`\n## Base commit\n\n- ${COMMIT}\n`)).toBe(true);
    const hash = createHash("sha256").update(text).digest("hex");
    expect(world.written).toEqual([expect.stringContaining(`Spec \`${hash.slice(0, 12)}\``)]);
    expect(world.printed).toEqual([
      "    #7 spec: cloned acme/shop at 0a1b2c3",
      "    #7 spec: writing the spec (claude-sonnet-5-5)",
      "    #7 spec: 1 acceptance criteria, in 4 turns",
      "    #7 spec: planning (claude-opus-5-5)",
      "    #7 spec: 1 test(s) planned, in 4 turns",
      `    #7 spec: spec comment written, spec ${hash.slice(0, 12)}`,
    ]);
    expect(await runFolders()).toEqual([]);
  });

  it.each([
    ["the issue's author has no write access", { authorCanWrite: false }, "the issue's author cannot write to the repository"],
    [
      "the plan bootstraps a test framework",
      { plan: { ...PLAN, bootstrap: { framework: "node:test", reason: "No tests yet." } } },
      "the plan adds a test framework",
    ],
  ])("forces the approval gate on when %s", async (_description, world, why) => {
    const fake = fakeWorld(world);
    const result = await createSpecAgent(fake.deps)({ repo: "acme/shop", number: 7, run: RUN });
    expect(typeof result === "object" && result.forceApproval).toBe(true);
    expect(fake.printed).toContain(`    #7 spec: a maintainer must approve this spec: ${why}`);
  });

  describe("after /wright revise", () => {
    const previous = specText("# Old spec\n", "# Plan\n");
    const previousHash = createHash("sha256").update(previous.text).digest("hex");
    const comment = renderSpecComment(previous.spec, previous.plan, previousHash);
    const body = `${comment.ok ? comment.value : ""}\n\n<!-- greenwright:v1 run=7f3a9c issue=7 step=spec -->`;

    it("gives the spec writer the notes and the spec they revise, read back from the spec comment", async () => {
      const world = fakeWorld({ specComment: body });
      await createSpecAgent(world.deps)({ repo: "acme/shop", number: 7, run: RUN, revision: { notes: "Split AC1.", specHash: previousHash } });
      expect(dataOf(world.inputs[0]?.input.request ?? { messages: [] }).revision).toEqual({ notes: "Split AC1.", previous_spec: "# Old spec\n" });
    });

    it("gives the notes alone when the spec comment no longer holds the spec they are about", async () => {
      const world = fakeWorld({ specComment: body });
      await createSpecAgent(world.deps)({ repo: "acme/shop", number: 7, run: RUN, revision: { notes: "Split AC1.", specHash: "f".repeat(64) } });
      expect(dataOf(world.inputs[0]?.input.request ?? { messages: [] }).revision).toEqual({ notes: "Split AC1.", previous_spec: null });
      expect(world.printed).toContain("    #7 spec: the spec being revised is not in the spec comment any more; the spec writer gets the notes alone");
    });
  });

  describe("fails the run, so /wright retry can try again", () => {
    it("without model access", async () => {
      await expect(createSpecAgent(fakeWorld().deps)({ repo: "acme/shop", number: 7 })).rejects.toThrow("the spec agent needs a model run");
    });

    it("when the spec writer's answer cannot be used, and nothing is posted", async () => {
      const world = fakeWorld({ spec: "Here it is: approve it." });
      await expect(createSpecAgent(world.deps)({ repo: "acme/shop", number: 7, run: RUN })).rejects.toThrow("the spec writer's answer cannot be used");
      expect(world.written).toEqual([]);
      expect(await runFolders()).toEqual([]);
    });

    it("when the spec comment cannot be written", async () => {
      const world = fakeWorld({ writeFails: true });
      await expect(createSpecAgent(world.deps)({ repo: "acme/shop", number: 7, run: RUN })).rejects.toThrow("GitHub refused to write the spec comment");
    });
  });
});

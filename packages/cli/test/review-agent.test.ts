import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { renderPlan } from "@greenwright/agents";
import type { CheckRunText, IssueBranch, PullReviewText } from "@greenwright/github";
import { hostPathFrom, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReviewAgent } from "../src/review-agent.js";
import { renderSpecComment, specText } from "../src/spec-comment.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const BASE = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
const HEAD = "c".repeat(40);
const RUN = { runId: "acme-shop-7-00000007", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const ISSUE = { repo: "acme/shop", number: 7, run: RUN };

/** The project at the base commit. */
const PROJECT: Record<string, string> = {
  "package.json": '{ "name": "shop", "scripts": { "test": "vitest run" } }',
  "src/cart.js": "export const total = (cart) => cart.sum;\n",
};
const GREEN = "export const total = (cart, code) => (code === 'SAVE10' ? cart.sum * 0.9 : cart.sum);\n";

/** The approved spec, as the spec comment holds it, and its hash. */
const PLAN = renderPlan(
  {
    tests: [{ name: "SAVE10 takes 10% off", criterion: "AC1", failure: "x" }],
    files: [],
    risks: [],
    dependencies: [],
    exempt: [],
    estimate: { tokens: 1000, minutes: 5 },
  },
  BASE,
);
const FILES = specText("# Discount codes\n\n## Problem\n\nNo codes.\n", PLAN);
const SPEC_HASH = createHash("sha256").update(FILES.text).digest("hex");
const COMMENT = (() => {
  const rendered = renderSpecComment(FILES.spec, FILES.plan, SPEC_HASH);
  return rendered.ok ? rendered.value : "";
})();

/** The branch a build of this spec left: cycle 1, red and green, changing src/cart.js. */
const BRANCH: IssueBranch = {
  head: HEAD,
  ahead: true,
  complete: true,
  commits: [
    { sha: "1".repeat(40), message: `test(red): x\n\nGreenwright-Run: ${SPEC_HASH.slice(0, 12)} step=cycle1.red\n` },
    { sha: HEAD, message: `feat(green): x\n\nGreenwright-Run: ${SPEC_HASH.slice(0, 12)} step=cycle1.green\n` },
  ],
  changed: [{ path: "src/cart.js", removed: false }],
  diff: [
    {
      path: "src/cart.js",
      status: "modified",
      patch: "@@ -1 +1 @@\n-export const total = (cart) => cart.sum;\n+export const total = (cart, code) => (code === 'SAVE10' ? cart.sum * 0.9 : cart.sum);",
    },
  ],
};

/** What the agent loop prints for a reviewer that answers `review`. */
const reviewerSays = (review: unknown) =>
  JSON.stringify({
    status: 200,
    turns: 5,
    body: { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(review) }] },
  });
const PASS = { verdict: "pass", summary: "Does what the spec asks.", findings: [] };
const CHANGES = {
  verdict: "changes-requested",
  summary: "Unknown codes are ignored.",
  findings: [{ path: "src/cart.js", line: 1, severity: "blocking", title: "SAVE20 is ignored", detail: "The spec says unknown codes throw." }],
};

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-review-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** A fake machine and GitHub, recording what the reviewers were asked and saw, and what was published. */
function fakeWorld(world: { reviewers: string[]; branch?: IssueBranch | undefined; config?: string; pull?: number; onSandbox?: (stoppable: boolean) => void }) {
  const inputs: { request: { messages: { content: string }[] }; tools?: string }[] = [];
  const cartAtReviews: string[] = [];
  const checks: CheckRunText[] = [];
  const reviews: PullReviewText[] = [];
  const reply = (stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode: 0, stdout, stderr: "", timedOut: false, truncated: false } });
  const run: RunProcess = async (command, args, options) => {
    if (command === "git") {
      if (args.includes("checkout")) {
        const workspace = args[args.indexOf("-C") + 1] ?? "";
        const files = { ...PROJECT, ...(world.config === undefined ? {} : { ".greenwright/config.yml": world.config }) };
        for (const [path, content] of Object.entries(files)) {
          await mkdir(dirname(join(workspace, path)), { recursive: true });
          await writeFile(join(workspace, path), content);
        }
      }
      return reply(args.includes("rev-parse") ? `${BASE}\n` : "");
    }
    world.onSandbox?.(options.signal !== undefined);
    inputs.push(JSON.parse(options.input ?? "{}"));
    const mounted = /source=([^,]+),target=\/workspace,readonly/.exec(args.join(" "))?.[1];
    if (mounted !== undefined) cartAtReviews.push(await readFile(join(hostPathFrom(mounted, process.platform), "src", "cart.js"), "utf8"));
    return reply(world.reviewers.shift() ?? JSON.stringify({ error: "turns" }));
  };
  const review = createReviewAgent({
    run,
    runtime: { command: "podman", platform: process.platform },
    home,
    image: NODE,
    model: "claude-opus-5-5",
    readToken: async () => ({ ok: true, value: "ghs_test-only-read-token" }),
    readSpecComment: async () => ({ ok: true, value: COMMENT }),
    readBranch: async () => ({ ok: true, value: "branch" in world ? world.branch : BRANCH }),
    readFiles: async (_commit, paths) => ({ ok: true, value: paths.map((path) => ({ path, mode: "100644" as const, content: GREEN })) }),
    findPull: async () => ({
      ok: true,
      value: world.pull === undefined ? undefined : { number: world.pull, url: `https://github.com/acme/shop/pull/${world.pull}` },
    }),
    publishCheck: async (check) => {
      checks.push(check);
      return { ok: true, value: undefined };
    },
    postReview: async (posted) => {
      reviews.push(posted);
      return { ok: true, value: undefined };
    },
  });
  return { review, inputs, cartAtReviews, checks, reviews };
}

/** The data line of a reviewer's request, and its instructions. */
const partsOf = (input: { request: { messages: { content: string }[] } } | undefined) => {
  const lines = input?.request.messages[0]?.content.split("\n") ?? [];
  return { data: JSON.parse(lines.at(-1) ?? "{}") as Record<string, unknown>, instructions: lines.slice(0, -1).join("\n") };
};

async function runFolders(): Promise<string[]> {
  const runs = join(home, ".greenwright", "runs");
  return existsSync(runs) ? await readdir(runs) : [];
}

describe("the review agent", () => {
  it("reviews the pull request's head through each default lens, publishes a check run for each, and passes when all pass", async () => {
    const world = fakeWorld({ reviewers: [reviewerSays(PASS), reviewerSays(PASS)], pull: 31 });
    expect(await world.review(ISSUE, SPEC_HASH)).toBe("passed");

    expect(world.inputs.map((input) => partsOf(input).instructions.split("\n")[0])).toEqual([
      "You are the correctness reviewer. Look above all at: correctness, security.",
      "You are the tests reviewer. Look above all at: tests, maintainability.",
    ]);
    expect(world.inputs.every((input) => input.tools === undefined)).toBe(true);
    expect(partsOf(world.inputs[0]).data).toMatchObject({ spec: FILES.spec, plan: FILES.plan, files: BRANCH.diff });
    // The reviewers read the head: the base with the branch's files written in.
    expect(world.cartAtReviews).toEqual([GREEN, GREEN]);
    expect(world.checks.map((check) => [check.name, check.headSha, check.conclusion])).toEqual([
      ["greenwright / review: correctness", HEAD, "success"],
      ["greenwright / review: tests", HEAD, "success"],
    ]);
    expect(world.reviews).toEqual([]);
    expect(await runFolders()).toEqual([]);
  });

  it("asks for changes when a reviewer does, and posts the combined review on the pull request", async () => {
    const world = fakeWorld({ reviewers: [reviewerSays(CHANGES), reviewerSays(PASS)], pull: 31 });
    expect(await world.review(ISSUE, SPEC_HASH)).toBe("changes-requested");

    expect(world.checks.map((check) => check.conclusion)).toEqual(["failure", "success"]);
    expect(world.reviews).toHaveLength(1);
    expect(world.reviews[0]).toMatchObject({ pull: 31, commitId: HEAD, comments: [{ path: "src/cart.js", line: 1 }] });
  });

  it("stops when its run is cancelled: no other reviewer, and nothing published", async () => {
    const stop = new AbortController();
    const world = fakeWorld({
      reviewers: [reviewerSays(CHANGES), reviewerSays(PASS)],
      pull: 31,
      onSandbox: (stoppable) => stop.abort(new Error(stoppable ? "the run was cancelled" : "it could not be stopped")),
    });
    const ended = await world.review({ ...ISSUE, signal: stop.signal }, SPEC_HASH).catch((error: Error) => error.message);
    expect({ ended, asked: world.inputs.length, checks: world.checks, reviews: world.reviews }).toEqual({
      ended: "the run was cancelled",
      asked: 1,
      checks: [],
      reviews: [],
    });
  });

  it("uses the reviewers the repository names", async () => {
    const world = fakeWorld({ reviewers: [reviewerSays(PASS)], config: "version: 1\nreview:\n  reviewers:\n    - { name: docs, focus: [documentation] }\n" });
    expect(await world.review(ISSUE, SPEC_HASH)).toBe("passed");
    expect(world.checks.map((check) => check.name)).toEqual(["greenwright / review: docs"]);
  });

  it("fails when there is no build of the approved spec on the issue's branch to review", async () => {
    const world = fakeWorld({ reviewers: [], branch: undefined });
    await expect(world.review(ISSUE, SPEC_HASH)).rejects.toThrow(`there is no build of spec ${SPEC_HASH.slice(0, 12)} on greenwright/issue-7 to review`);
    expect(world.inputs).toEqual([]);
  });
});

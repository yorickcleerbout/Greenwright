import { describe, expect, it } from "vitest";
import { MERGE_PERMISSIONS, mergePull, readBranchRules, readMergeFacts } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const API = "https://api.github.com/repos/acme/shop";
const HEAD = "a".repeat(40);
const LIST = `GET ${API}/pulls?head=acme%3Agreenwright%2Fissue-12&state=open`;
const PULL = `GET ${API}/pulls/31`;
const MERGE = `PUT ${API}/pulls/31/merge`;
const CHECKS = `GET ${API}/commits/${HEAD}/check-runs?filter=latest&per_page=100`;
const RULES = `GET ${API}/rules/branches/main?per_page=100`;

const pull = {
  number: 31,
  state: "open",
  merged: false,
  draft: false,
  head: { sha: HEAD },
  base: { ref: "main" },
  commits: 6,
  changed_files: 4,
  additions: 120,
  deletions: 8,
  mergeable: true,
  mergeable_state: "clean",
};
const check = (name: string, conclusion: string | null, slug = "github-actions") => ({
  name,
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
  app: { slug },
});
const ROUTES: Record<string, Answer | Answer[]> = {
  [LIST]: { status: 200, body: [{ number: 31, html_url: "https://github.com/acme/shop/pull/31" }] },
  [PULL]: { status: 200, body: pull },
  [`GET ${API}`]: { status: 200, body: { default_branch: "main", allow_merge_commit: true, allow_rebase_merge: false, allow_squash_merge: true } },
  [CHECKS]: { status: 200, body: { total_count: 1, check_runs: [check("greenwright / tdd", "success", "greenwright-acme")] } },
  [RULES]: { status: 200, body: [] },
};

interface Answer {
  readonly status: number;
  readonly body?: unknown;
}

/** A fake GitHub that answers "METHOD url" from a table; the last of several answers stays. */
function fakeGitHub(routes: Record<string, Answer | Answer[]>) {
  const asked: { call: string; body: unknown }[] = [];
  const waits: number[] = [];
  const left = new Map(Object.entries({ ...ROUTES, ...routes }).map(([call, answers]) => [call, [answers].flat()]));
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? "GET"} ${String(input)}`;
    asked.push({ call, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const answers = left.get(call) ?? [];
    const answer = (answers.length > 1 ? answers.shift() : answers[0]) ?? { status: 404, body: { message: `Not Found: ${call}` } };
    if (answer.status === 0) throw new TypeError("fetch failed");
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status });
  };
  return { asked, waits, fetchImpl, deps: { fetch: fetchImpl, sleep: async (ms: number) => void waits.push(ms) } };
}
const read = (github: ReturnType<typeof fakeGitHub>) => readMergeFacts("token", SHOP, 12, "greenwright-acme", github.deps);

describe("readMergeFacts (ADR-0025)", () => {
  it("says how the issue's open pull request stands: its head, its size, its checks, and how it may be merged", async () => {
    const names = [
      check("greenwright / tdd", "success", "greenwright-acme"),
      // Of the same name, by whoever can run CI.
      check("greenwright / tdd", "success"),
      check("build", null),
      check("lint", "skipped"),
      check("docs", "neutral"),
      check("e2e", "cancelled"),
      { ...check("old", "action_required"), app: null },
    ];
    const github = fakeGitHub({ [CHECKS]: { status: 200, body: { total_count: 101, check_runs: names } } });
    expect(await read(github)).toEqual({
      ok: true,
      value: {
        pull: 31,
        headSha: HEAD,
        base: "main",
        defaultBranch: "main",
        draft: false,
        commits: 6,
        files: 4,
        additions: 120,
        deletions: 8,
        mergeable: true,
        mergeState: "clean",
        checks: [
          { name: "greenwright / tdd", state: "passed", own: true },
          { name: "greenwright / tdd", state: "passed", own: false },
          { name: "build", state: "running", own: false },
          { name: "lint", state: "passed", own: false },
          { name: "docs", state: "passed", own: false },
          { name: "e2e", state: "failed", own: false },
          { name: "old", state: "failed", own: false },
        ],
        moreChecks: true,
        rules: { requiredChecks: [], requiredApprovals: 0 },
        methods: ["merge", "squash"],
      },
    });
    expect(MERGE_PERMISSIONS).toEqual({ contents: "write", pull_requests: "read", checks: "read" });
  });

  it("waits a moment while GitHub works out whether it conflicts, but not for long", async () => {
    const unknown = { status: 200, body: { ...pull, mergeable: null, mergeable_state: "unknown" } };
    const soon = fakeGitHub({ [PULL]: [unknown, { status: 200, body: pull }] });
    expect(await read(soon)).toMatchObject({ ok: true, value: { mergeable: true, mergeState: "clean" } });
    expect(soon.waits).toHaveLength(1);
    const never = fakeGitHub({ [PULL]: unknown });
    const facts = await read(never);
    expect(facts).toMatchObject({ ok: true, value: { mergeState: "unknown" } });
    expect(facts.ok && facts.value?.mergeable).toBeUndefined();
    expect(never.waits).toHaveLength(2);
  });

  it("keeps to the merge methods the branch's rules leave, and takes a merge commit when GitHub does not say", async () => {
    const rule = (type: string, parameters?: unknown) => ({ type, ...(parameters === undefined ? {} : { parameters }) });
    const methods = async (rules: unknown[], repo: object = {}) => {
      const github = fakeGitHub({ [RULES]: { status: 200, body: rules }, [`GET ${API}`]: { status: 200, body: { default_branch: "main", ...repo } } });
      const facts = await read(github);
      return facts.ok ? facts.value?.methods : facts.error;
    };
    expect(await methods([])).toEqual(["merge"]);
    const all = { allow_merge_commit: true, allow_rebase_merge: true, allow_squash_merge: true };
    expect(await methods([], all)).toEqual(["merge", "rebase", "squash"]);
    expect(await methods([rule("required_linear_history")], all)).toEqual(["rebase", "squash"]);
    const only = (...allowed: string[]) => rule("pull_request", { required_approving_review_count: 0, allowed_merge_methods: allowed });
    expect(await methods([only("squash", "merge"), only("squash", "rebase")], all)).toEqual(["squash"]);
    expect(await methods([only("squash")], { ...all, allow_squash_merge: false })).toEqual([]);
    const queue = fakeGitHub({ [RULES]: { status: 200, body: [rule("merge_queue", {})] } });
    expect(await readBranchRules("token", SHOP, "main", queue.fetchImpl)).toEqual({
      ok: true,
      value: { requiredChecks: [], requiredApprovals: 0, mergeQueue: true },
    });
  });

  it("gives nothing when there is no open pull request, and the reason when something cannot be read", async () => {
    expect(await read(fakeGitHub({ [LIST]: { status: 200, body: [] } }))).toEqual({ ok: true, value: undefined });
    for (const call of [LIST, PULL, `GET ${API}`, CHECKS, RULES]) {
      expect(await read(fakeGitHub({ [call]: { status: 500, body: {} } }))).toEqual({ ok: false, error: expect.stringContaining("HTTP 500") });
    }
  });
});

describe("mergePull (ADR-0025)", () => {
  const merge = (github: ReturnType<typeof fakeGitHub>) => mergePull("token", SHOP, { number: 31, headSha: HEAD, method: "merge" }, github.fetchImpl);

  it("merges the commit it names and no other", async () => {
    const github = fakeGitHub({ [MERGE]: { status: 200, body: { merged: true, sha: "b".repeat(40) } } });
    expect(await merge(github)).toEqual({ ok: true, value: { merged: true } });
    expect(github.asked).toEqual([{ call: MERGE, body: { sha: HEAD, merge_method: "merge" } }]);
  });

  it("says why GitHub refused, in its words, on one line", async () => {
    const refused = fakeGitHub({ [MERGE]: { status: 405, body: { message: "At least 1 approving review\n is required" } } });
    expect(await merge(refused)).toEqual({ ok: false, error: "GitHub refused to merge it (HTTP 405: At least 1 approving review is required)" });
    const changed = fakeGitHub({ [MERGE]: { status: 409, body: { message: "Head branch was modified" } } });
    expect(await merge(changed)).toEqual({ ok: false, error: "the pull request has changed since this page showed it: look at it again first" });
  });

  it("knows a merge that went through although its answer was lost, and says so when that cannot be known", async () => {
    const merged = { status: 200, body: { ...pull, state: "closed", merged: true } };
    // Sent again after a lost answer, GitHub says there is nothing to merge.
    for (const answer of [{ status: 405, body: { message: "Pull Request is not mergeable" } }, { status: 502 }, { status: 0 }]) {
      expect(await merge(fakeGitHub({ [MERGE]: answer, [PULL]: merged }))).toEqual({ ok: true, value: { merged: true } });
    }
    // Another commit was merged: not what was asked.
    const other = { status: 200, body: { ...merged.body, head: { sha: "c".repeat(40) } } };
    expect(await merge(fakeGitHub({ [MERGE]: { status: 409 }, [PULL]: other }))).toMatchObject({ ok: false });
    expect(await merge(fakeGitHub({ [MERGE]: { status: 0 }, [PULL]: { status: 0 } }))).toEqual({
      ok: false,
      error: "it is not known whether GitHub merged it (could not reach GitHub: fetch failed): look at the pull request before you try again",
    });
  });
});

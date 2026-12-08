import { describe, expect, it } from "vitest";
import { DEFAULT_LINE_LIMITS, PUSH_PERMISSIONS, branchFor, pushCommit } from "../src/index.js";

const API = "https://api.github.com/repos/acme/shop";
const BASE = "b".repeat(40);
const BASE_TREE = "c".repeat(40);
const NEW_TREE = "d".repeat(40);
const NEW_COMMIT = "e".repeat(40);
const BLOB = "f".repeat(40);

/** A fake GitHub that answers "METHOD url" from a table, and records each request and its body. */
function fakeGitHub(routes: Record<string, { status: number; body: unknown }>) {
  const requests: { call: string; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? "GET"} ${String(input)}`;
    requests.push({ call, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const route = routes[call] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body), { status: route.status });
  };
  return { fetchImpl, requests };
}

const PUSH = {
  token: "token",
  repo: { owner: "acme", name: "shop" },
  issue: 12,
  run: "7f3a2c",
  step: "cycle1.red",
  base: BASE,
  parent: BASE,
  manifest: {
    message: "test(red): totals round to cents",
    files: [
      { path: "src/total.test.ts", mode: "100644" as const, content: "line 1\nline 2\n" },
      { path: "src/old.ts", deleted: true as const },
    ],
  },
};

/** A compare answer: these files changed, with so many changes each. */
function compare(...changes: number[]) {
  return { status: 200, body: { files: changes.map((n, i) => ({ filename: `f${i}`, changes: n })) } };
}

/** The answers for the first commit of a run: the branch does not exist yet. */
const FIRST = {
  [`GET ${API}/git/ref/heads/greenwright/issue-12`]: { status: 404, body: { message: "Not Found" } },
  [`GET ${API}/git/commits/${BASE}`]: { status: 200, body: { sha: BASE, message: "Initial commit", tree: { sha: BASE_TREE } } },
  [`POST ${API}/git/blobs`]: { status: 201, body: { sha: BLOB } },
  [`POST ${API}/git/trees`]: { status: 201, body: { sha: NEW_TREE } },
  [`POST ${API}/git/commits`]: { status: 201, body: { sha: NEW_COMMIT } },
  [`GET ${API}/compare/${BASE}...${NEW_COMMIT}`]: compare(2, 10),
  [`POST ${API}/git/refs`]: { status: 201, body: { ref: "refs/heads/greenwright/issue-12" } },
};

describe("branchFor", () => {
  it("names the issue's own branch", () => {
    expect(branchFor(12)).toBe("greenwright/issue-12");
  });
});

describe("pushCommit", () => {
  it("asks only for contents: write, and has limits to fall back on", () => {
    expect(PUSH_PERMISSIONS).toEqual({ contents: "write" });
    expect(DEFAULT_LINE_LIMITS.perCommit).toBeGreaterThan(0);
    expect(DEFAULT_LINE_LIMITS.perRun).toBeGreaterThan(DEFAULT_LINE_LIMITS.perCommit);
  });

  it("makes the first commit on a new branch from the base: blobs, a tree, a commit, then the branch", async () => {
    const github = fakeGitHub(FIRST);

    expect(await pushCommit(PUSH, github.fetchImpl)).toEqual({
      ok: true,
      value: { sha: NEW_COMMIT, branch: "greenwright/issue-12", created: true },
    });
    expect(github.requests).toEqual([
      { call: `GET ${API}/git/ref/heads/greenwright/issue-12`, body: undefined },
      { call: `GET ${API}/git/commits/${BASE}`, body: undefined },
      { call: `POST ${API}/git/blobs`, body: { content: "line 1\nline 2\n", encoding: "utf-8" } },
      {
        call: `POST ${API}/git/trees`,
        body: {
          base_tree: BASE_TREE,
          tree: [
            { path: "src/total.test.ts", mode: "100644", type: "blob", sha: BLOB },
            { path: "src/old.ts", mode: "100644", type: "blob", sha: null },
          ],
        },
      },
      {
        call: `POST ${API}/git/commits`,
        body: {
          message: "test(red): totals round to cents\n\nGreenwright-Run: 7f3a2c step=cycle1.red\n",
          tree: NEW_TREE,
          parents: [BASE],
        },
      },
      { call: `GET ${API}/compare/${BASE}...${NEW_COMMIT}`, body: undefined },
      { call: `POST ${API}/git/refs`, body: { ref: "refs/heads/greenwright/issue-12", sha: NEW_COMMIT } },
    ]);
  });

  it("moves an existing branch forward only, never by force", async () => {
    const PARENT = "1".repeat(40);
    const github = fakeGitHub({
      ...FIRST,
      [`GET ${API}/git/ref/heads/greenwright/issue-12`]: { status: 200, body: { object: { sha: PARENT } } },
      [`GET ${API}/git/commits/${PARENT}`]: {
        status: 200,
        body: { sha: PARENT, message: "test(red): x\n\nGreenwright-Run: 7f3a2c step=cycle1.red\n", tree: { sha: BASE_TREE } },
      },
      [`GET ${API}/compare/${PARENT}...${NEW_COMMIT}`]: compare(3),
      [`PATCH ${API}/git/refs/heads/greenwright/issue-12`]: { status: 200, body: { object: { sha: NEW_COMMIT } } },
    });

    const pushed = await pushCommit({ ...PUSH, step: "cycle1.green", parent: PARENT }, github.fetchImpl);

    expect(pushed).toEqual({ ok: true, value: { sha: NEW_COMMIT, branch: "greenwright/issue-12", created: true } });
    expect(github.requests.at(-1)).toEqual({
      call: `PATCH ${API}/git/refs/heads/greenwright/issue-12`,
      body: { sha: NEW_COMMIT, force: false },
    });
    expect(github.requests.find((r) => r.call === `POST ${API}/git/commits`)?.body).toMatchObject({ parents: [PARENT] });
  });

  it("returns the commit an earlier attempt pushed for this step, and writes nothing", async () => {
    const github = fakeGitHub({
      [`GET ${API}/git/ref/heads/greenwright/issue-12`]: { status: 200, body: { object: { sha: NEW_COMMIT } } },
      [`GET ${API}/git/commits/${NEW_COMMIT}`]: {
        status: 200,
        body: { sha: NEW_COMMIT, message: "test(red): x\n\nGreenwright-Run: 7f3a2c step=cycle1.red\n", tree: { sha: NEW_TREE } },
      },
    });

    expect(await pushCommit(PUSH, github.fetchImpl)).toEqual({
      ok: true,
      value: { sha: NEW_COMMIT, branch: "greenwright/issue-12", created: false },
    });
    expect(github.requests.every((r) => r.call.startsWith("GET "))).toBe(true);
  });

  it("refuses to push on a branch that someone else moved", async () => {
    const OTHER = "9".repeat(40);
    const github = fakeGitHub({
      [`GET ${API}/git/ref/heads/greenwright/issue-12`]: { status: 200, body: { object: { sha: OTHER } } },
      [`GET ${API}/git/commits/${OTHER}`]: { status: 200, body: { sha: OTHER, message: "wip", tree: { sha: NEW_TREE } } },
    });

    expect(await pushCommit(PUSH, github.fetchImpl)).toEqual({
      ok: false,
      error: `the branch greenwright/issue-12 has moved: it is at ${OTHER}, not at ${BASE}`,
    });
    expect(github.requests.every((r) => r.call.startsWith("GET "))).toBe(true);
  });

  it("does not start the branch again when it was deleted halfway through a run", async () => {
    const github = fakeGitHub(FIRST);

    expect(await pushCommit({ ...PUSH, parent: "1".repeat(40) }, github.fetchImpl)).toEqual({
      ok: false,
      error: `the branch greenwright/issue-12 is gone: it should be at ${"1".repeat(40)}`,
    });
    expect(github.requests).toHaveLength(1);
  });

  it("refuses a push without an issue number or full commit ids, before calling GitHub", async () => {
    const github = fakeGitHub(FIRST);

    for (const bad of [{ issue: 0 }, { base: "main" }, { parent: "b".repeat(39) }]) {
      expect(await pushCommit({ ...PUSH, ...bad }, github.fetchImpl)).toMatchObject({ ok: false });
    }
    expect(github.requests).toEqual([]);
  });

  it("leaves the branch alone when the commit changes more lines than one commit may", async () => {
    const github = fakeGitHub({ ...FIRST, [`GET ${API}/compare/${BASE}...${NEW_COMMIT}`]: compare(300, 101) });

    expect(await pushCommit(PUSH, github.fetchImpl)).toEqual({
      ok: false,
      error: "the commit changes 401 lines, more than the 400 one commit may change",
    });
    expect(github.requests.some((r) => r.call.includes("/git/refs"))).toBe(false);
  });

  it("leaves the branch alone when the run as a whole would change more lines than one run may", async () => {
    const PARENT = "1".repeat(40);
    const github = fakeGitHub({
      ...FIRST,
      [`GET ${API}/git/ref/heads/greenwright/issue-12`]: { status: 200, body: { object: { sha: PARENT } } },
      [`GET ${API}/git/commits/${PARENT}`]: { status: 200, body: { sha: PARENT, message: "x", tree: { sha: BASE_TREE } } },
      [`GET ${API}/compare/${PARENT}...${NEW_COMMIT}`]: compare(20),
      [`GET ${API}/compare/${BASE}...${NEW_COMMIT}`]: compare(40, 30),
    });

    expect(await pushCommit({ ...PUSH, parent: PARENT, limits: { perCommit: 50, perRun: 60 } }, github.fetchImpl)).toEqual({
      ok: false,
      error: "the run would change 70 lines, more than the 60 one run may change",
    });
    expect(github.requests.some((r) => r.call.includes("/git/refs"))).toBe(false);
  });

  it("does not count on a comparison GitHub cut short", async () => {
    const github = fakeGitHub({
      ...FIRST,
      [`GET ${API}/compare/${BASE}...${NEW_COMMIT}`]: compare(...Array.from({ length: 300 }, () => 0)),
    });

    expect(await pushCommit(PUSH, github.fetchImpl)).toMatchObject({ ok: false, error: expect.stringContaining("cannot count the lines") });
    expect(github.requests.some((r) => r.call.includes("/git/refs"))).toBe(false);
  });
});

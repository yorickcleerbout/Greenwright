import { describe, expect, it } from "vitest";
import { readFilesAt, readIssueBranch } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const API = "https://api.github.com/repos/acme/shop";
const BASE = "b".repeat(40);
const HEAD = "c".repeat(40);
const RED = "1".repeat(40);

/** A fake GitHub that answers "METHOD url" from a table, and records each call. */
function fakeGitHub(routes: Record<string, { status: number; body?: unknown }>) {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? "GET"} ${String(input)}`;
    calls.push(call);
    const route = routes[call] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body ?? null), { status: route.status });
  };
  return { fetchImpl, calls };
}

const REF = `GET ${API}/git/ref/heads/greenwright/issue-12`;
const COMPARE = `GET ${API}/compare/${BASE}...${HEAD}`;
const COMPARED = {
  status: "ahead",
  total_commits: 2,
  commits: [
    { sha: RED, commit: { message: "test(red): x\n\nGreenwright-Run: 7f851d692d4b step=cycle1.red\n" } },
    { sha: HEAD, commit: { message: "feat(green): x\n\nGreenwright-Run: 7f851d692d4b step=cycle1.green\n" } },
  ],
  files: [
    { filename: "src/discount.test.js", status: "added", patch: "@@ -0,0 +1 @@\n+test('SAVE10')" },
    { filename: "src/cart.js", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" },
    { filename: "src/old.js", status: "removed" },
    { filename: "src/money.js", status: "renamed", previous_filename: "src/cents.js" },
  ],
};

describe("readIssueBranch", () => {
  it("reads the branch's commits, oldest first, and the files they change against the base", async () => {
    const github = fakeGitHub({ [REF]: { status: 200, body: { object: { sha: HEAD } } }, [COMPARE]: { status: 200, body: COMPARED } });
    expect(await readIssueBranch("token", SHOP, 12, BASE, github.fetchImpl)).toEqual({
      ok: true,
      value: {
        head: HEAD,
        ahead: true,
        complete: true,
        commits: [
          { sha: RED, message: COMPARED.commits[0]?.commit.message },
          { sha: HEAD, message: COMPARED.commits[1]?.commit.message },
        ],
        changed: [
          { path: "src/discount.test.js", removed: false },
          { path: "src/cart.js", removed: false },
          { path: "src/old.js", removed: true },
          { path: "src/cents.js", removed: true },
          { path: "src/money.js", removed: false },
        ],
        diff: [
          { path: "src/discount.test.js", status: "added", patch: "@@ -0,0 +1 @@\n+test('SAVE10')" },
          { path: "src/cart.js", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" },
          { path: "src/old.js", status: "removed" },
          { path: "src/cents.js", status: "removed" },
          { path: "src/money.js", status: "added" },
        ],
      },
    });
  });

  it("finds no branch when there is none", async () => {
    const github = fakeGitHub({});
    expect(await readIssueBranch("token", SHOP, 12, BASE, github.fetchImpl)).toEqual({ ok: true, value: undefined });
    expect(github.calls).toEqual([REF]);
  });

  it("says when the branch is not just the base with commits on top, or when GitHub did not list it all", async () => {
    const diverged = fakeGitHub({
      [REF]: { status: 200, body: { object: { sha: HEAD } } },
      [COMPARE]: { status: 200, body: { ...COMPARED, status: "diverged" } },
    });
    expect(await readIssueBranch("token", SHOP, 12, BASE, diverged.fetchImpl)).toMatchObject({ ok: true, value: { ahead: false, complete: true } });
    const long = fakeGitHub({ [REF]: { status: 200, body: { object: { sha: HEAD } } }, [COMPARE]: { status: 200, body: { ...COMPARED, total_commits: 251 } } });
    expect(await readIssueBranch("token", SHOP, 12, BASE, long.fetchImpl)).toMatchObject({ ok: true, value: { ahead: true, complete: false } });
  });
});

describe("readFilesAt", () => {
  const TREE = "d".repeat(40);
  const BLOB_A = "e".repeat(40);
  const BLOB_B = "f".repeat(40);
  const routes = {
    [`GET ${API}/git/commits/${HEAD}`]: { status: 200, body: { sha: HEAD, message: "x", tree: { sha: TREE } } },
    [`GET ${API}/git/trees/${TREE}?recursive=1`]: {
      status: 200,
      body: {
        truncated: false,
        tree: [
          { path: "src", mode: "040000", type: "tree", sha: TREE },
          { path: "src/cart.js", mode: "100644", type: "blob", sha: BLOB_A },
          { path: "bin/build.sh", mode: "100755", type: "blob", sha: BLOB_B },
          { path: "src/link.js", mode: "120000", type: "blob", sha: BLOB_B },
        ],
      },
    },
    [`GET ${API}/git/blobs/${BLOB_A}`]: { status: 200, body: { encoding: "base64", content: Buffer.from("export const total = 1;\n").toString("base64") } },
    [`GET ${API}/git/blobs/${BLOB_B}`]: { status: 200, body: { encoding: "base64", content: Buffer.from("#!/bin/sh\n").toString("base64") } },
  };

  it("reads the files at a commit, with their modes, as text", async () => {
    const github = fakeGitHub(routes);
    expect(await readFilesAt("token", SHOP, HEAD, ["src/cart.js", "bin/build.sh"], github.fetchImpl)).toEqual({
      ok: true,
      value: [
        { path: "src/cart.js", mode: "100644", content: "export const total = 1;\n" },
        { path: "bin/build.sh", mode: "100755", content: "#!/bin/sh\n" },
      ],
    });
  });

  it("refuses what a commit manifest could not hold: a link, a file that is not there, text that is not UTF-8", async () => {
    expect(await readFilesAt("token", SHOP, HEAD, ["src/link.js"], fakeGitHub(routes).fetchImpl)).toEqual({
      ok: false,
      error: `src/link.js is not a plain file at ${HEAD.slice(0, 7)}`,
    });
    expect(await readFilesAt("token", SHOP, HEAD, ["src/gone.js"], fakeGitHub(routes).fetchImpl)).toEqual({
      ok: false,
      error: `src/gone.js is not a plain file at ${HEAD.slice(0, 7)}`,
    });
    const binary = {
      ...routes,
      [`GET ${API}/git/blobs/${BLOB_A}`]: { status: 200, body: { encoding: "base64", content: Buffer.from([0xff, 0xfe, 0x00]).toString("base64") } },
    };
    expect(await readFilesAt("token", SHOP, HEAD, ["src/cart.js"], fakeGitHub(binary).fetchImpl)).toEqual({
      ok: false,
      error: `src/cart.js at ${HEAD.slice(0, 7)} is not UTF-8 text`,
    });
  });
});

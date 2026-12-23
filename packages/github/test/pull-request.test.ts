import { describe, expect, it } from "vitest";
import { PULL_REQUEST_PERMISSIONS, deleteIssueBranch, deleteMergedBranch, findIssuePull, openPullRequest, readPullOutcome } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const API = "https://api.github.com/repos/acme/shop";
const OPEN = `GET ${API}/pulls?head=acme%3Agreenwright%2Fissue-12&state=open`;
const ALL = `GET ${API}/pulls?head=acme%3Agreenwright%2Fissue-12&state=all&sort=created&direction=desc`;
const TEXT = { issue: 12, run: "7f3a2c", base: "main", title: "Discount codes", body: "Closes #12.\n\n- SAVE10 takes 10% off" };
const BODY = "Closes #12.\n\n- SAVE10 takes 10% off\n\n<!-- greenwright:v1 run=7f3a2c issue=12 step=pr -->";

/** A fake GitHub that answers "METHOD url" from a table, and records each request and its body. */
function fakeGitHub(routes: Record<string, { status: number; body?: unknown }>) {
  const requests: { call: string; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? "GET"} ${String(input)}`;
    requests.push({ call, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const route = routes[call] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), { status: route.status });
  };
  return { fetchImpl, requests };
}

describe("openPullRequest", () => {
  it('asks for pull_requests: write and contents: read, without which GitHub cannot read the branch ("not all refs are readable")', () => {
    expect(PULL_REQUEST_PERMISSIONS).toEqual({ pull_requests: "write", contents: "read" });
  });

  it("opens the pull request from the issue's branch, with the marker after its body", async () => {
    const github = fakeGitHub({
      [OPEN]: { status: 200, body: [] },
      [`POST ${API}/pulls`]: { status: 201, body: { number: 31, html_url: "https://github.com/acme/shop/pull/31" } },
    });
    expect(await openPullRequest("token", SHOP, TEXT, github.fetchImpl)).toEqual({
      ok: true,
      value: { number: 31, url: "https://github.com/acme/shop/pull/31", created: true },
    });
    expect(github.requests.at(-1)).toEqual({
      call: `POST ${API}/pulls`,
      body: { title: "Discount codes", head: "greenwright/issue-12", base: "main", body: BODY },
    });
  });

  it("updates the one already open from the branch, instead of opening another", async () => {
    const github = fakeGitHub({
      [OPEN]: { status: 200, body: [{ number: 31, html_url: "https://github.com/acme/shop/pull/31" }] },
      [`PATCH ${API}/pulls/31`]: { status: 200, body: { number: 31, html_url: "https://github.com/acme/shop/pull/31" } },
    });
    expect(await openPullRequest("token", SHOP, TEXT, github.fetchImpl)).toEqual({
      ok: true,
      value: { number: 31, url: "https://github.com/acme/shop/pull/31", created: false },
    });
    expect(github.requests.at(-1)).toEqual({ call: `PATCH ${API}/pulls/31`, body: { title: "Discount codes", body: BODY } });
  });

  it("says what GitHub found wrong when it refuses, in GitHub's own words, cleaned and cut", async () => {
    const github = fakeGitHub({
      [OPEN]: { status: 200, body: [] },
      [`POST ${API}/pulls`]: {
        status: 422,
        body: {
          message: "Validation Failed",
          errors: [
            { resource: "PullRequest", code: "custom", message: "No commits between main and greenwright/issue-12\n\u001B[31m" },
            { resource: "PullRequest", field: "base", code: "invalid" },
          ],
        },
      },
    });
    expect(await openPullRequest("token", SHOP, TEXT, github.fetchImpl)).toEqual({
      ok: false,
      error: "GitHub refused to open the pull request (HTTP 422: Validation Failed: No commits between main and greenwright/issue-12; base is invalid)",
    });
  });

  it("refuses a body with HTML comments, which could fake or hide the marker", async () => {
    const github = fakeGitHub({});
    expect(await openPullRequest("token", SHOP, { ...TEXT, body: "x <!-- y -->" }, github.fetchImpl)).toEqual({
      ok: false,
      error: "a pull request Greenwright writes may not contain HTML comments",
    });
    expect(await openPullRequest("token", SHOP, { ...TEXT, body: "x --!> y" }, github.fetchImpl)).toEqual({
      ok: false,
      error: "a pull request Greenwright writes may not contain HTML comments",
    });
    expect(github.requests).toEqual([]);
  });
});

describe("deleteIssueBranch", () => {
  it("deletes the issue's own branch, and only that one", async () => {
    const github = fakeGitHub({ [`DELETE ${API}/git/refs/heads/greenwright/issue-12`]: { status: 204 } });
    expect(await deleteIssueBranch("token", SHOP, 12, github.fetchImpl)).toEqual({ ok: true, value: { deleted: true } });
    expect(github.requests.map((request) => request.call)).toEqual([`DELETE ${API}/git/refs/heads/greenwright/issue-12`]);
  });

  it("is content when there is no such branch", async () => {
    const github = fakeGitHub({ [`DELETE ${API}/git/refs/heads/greenwright/issue-12`]: { status: 422, body: { message: "Reference does not exist" } } });
    expect(await deleteIssueBranch("token", SHOP, 12, github.fetchImpl)).toEqual({ ok: true, value: { deleted: false } });
  });

  it("says when GitHub refuses", async () => {
    const github = fakeGitHub({ [`DELETE ${API}/git/refs/heads/greenwright/issue-12`]: { status: 403, body: { message: "Forbidden" } } });
    expect(await deleteIssueBranch("token", SHOP, 12, github.fetchImpl)).toEqual({
      ok: false,
      error: "GitHub refused to delete the branch greenwright/issue-12 (HTTP 403)",
    });
  });
});

describe("deleteMergedBranch", () => {
  const HEAD = "a".repeat(40);
  const REF = `GET ${API}/git/ref/heads/greenwright/issue-12`;
  const DELETE = `DELETE ${API}/git/refs/heads/greenwright/issue-12`;
  const at = (sha: string) => ({ status: 200, body: { ref: "refs/heads/greenwright/issue-12", object: { sha, type: "commit" } } });

  it("deletes the issue's branch while it is at the commit that was merged", async () => {
    const github = fakeGitHub({ [REF]: at(HEAD), [DELETE]: { status: 204 } });
    expect(await deleteMergedBranch("token", SHOP, 12, HEAD, github.fetchImpl)).toEqual({ ok: true, value: { deleted: true } });
    expect(github.requests.map((request) => request.call)).toEqual([REF, DELETE]);
  });

  it("leaves it when someone pushed after the merge", async () => {
    const github = fakeGitHub({ [REF]: at("b".repeat(40)), [DELETE]: { status: 204 } });
    expect(await deleteMergedBranch("token", SHOP, 12, HEAD, github.fetchImpl)).toEqual({
      ok: false,
      error: "someone pushed to greenwright/issue-12 after it was merged, so it was left there",
    });
    expect(github.requests.map((request) => request.call)).toEqual([REF]);
  });

  it("is content when GitHub deleted it already, and says when it cannot tell or is refused", async () => {
    const gone = fakeGitHub({ [REF]: { status: 404, body: { message: "Not Found" } } });
    expect(await deleteMergedBranch("token", SHOP, 12, HEAD, gone.fetchImpl)).toEqual({ ok: true, value: { deleted: false } });
    expect(gone.requests).toHaveLength(1);
    expect(await deleteMergedBranch("token", SHOP, 12, HEAD, fakeGitHub({ [REF]: { status: 500 } }).fetchImpl)).toEqual({
      ok: false,
      error: "GitHub answered the lookup of greenwright/issue-12 with HTTP 500",
    });
    const refused = fakeGitHub({ [REF]: at(HEAD), [DELETE]: { status: 403 } });
    expect(await deleteMergedBranch("token", SHOP, 12, HEAD, refused.fetchImpl)).toMatchObject({ ok: false, error: expect.stringContaining("HTTP 403") });
  });
});

describe("findIssuePull", () => {
  it("finds the open pull request from the issue's branch, or none", async () => {
    const open = fakeGitHub({ [OPEN]: { status: 200, body: [{ number: 31, html_url: "https://github.com/acme/shop/pull/31" }] } });
    expect(await findIssuePull("token", SHOP, 12, open.fetchImpl)).toEqual({ ok: true, value: { number: 31, url: "https://github.com/acme/shop/pull/31" } });
    const none = fakeGitHub({ [OPEN]: { status: 200, body: [] } });
    expect(await findIssuePull("token", SHOP, 12, none.fetchImpl)).toEqual({ ok: true, value: undefined });
  });
});

describe("readPullOutcome", () => {
  const pull = (number: number, state: "open" | "closed", merged_at: string | null = null) => ({
    number,
    html_url: `https://github.com/acme/shop/pull/${number}`,
    state,
    merged_at,
    // GitHub closes a pull request at the moment it merges it.
    closed_at: state === "open" ? null : (merged_at ?? "2026-12-22T08:00:00Z"),
  });
  const MERGED = Date.UTC(2026, 11, 22, 9);
  const CLOSED = Date.UTC(2026, 11, 22, 8);

  it.each([
    ["one still open", [pull(31, "open")], { number: 31, outcome: "open" }],
    ["one that was merged", [pull(31, "closed", "2026-12-22T09:00:00Z")], { number: 31, outcome: "merged", endedAtMs: MERGED }],
    ["one that was closed without merging", [pull(31, "closed")], { number: 31, outcome: "closed", endedAtMs: CLOSED }],
    [
      "the newest, when an earlier build left another",
      [pull(35, "closed", "2026-12-22T09:00:00Z"), pull(31, "closed")],
      { number: 35, outcome: "merged", endedAtMs: MERGED },
    ],
    ["the open one, whatever was closed after it", [pull(35, "closed"), pull(31, "open")], { number: 31, outcome: "open" }],
    ["none at all", [], undefined],
  ])("tells how the issue's pull request stands: %s", async (_description, body, expected) => {
    const github = fakeGitHub({ [ALL]: { status: 200, body } });
    expect(await readPullOutcome("token", SHOP, 12, github.fetchImpl)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ["GitHub refuses", { status: 403, body: { message: "Forbidden" } }, "GitHub answered the pull request lookup with HTTP 403"],
    [
      "the answer does not say whether it was merged",
      { status: 200, body: [{ number: 31, state: "closed" }] },
      "GitHub answered the pull request lookup with HTTP 200",
    ],
  ])("says so, rather than guess, when %s", async (_description, answer, error) => {
    expect(await readPullOutcome("token", SHOP, 12, fakeGitHub({ [ALL]: answer }).fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining(error),
    });
  });
});

import { describe, expect, it } from "vitest";
import { renderStatusComment, findStatusComment, findStatusRecord, upsertStatusComment } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const PICKED_UP = { headline: "Picked up", detail: "Greenwright is reading the issue." };
const MARKER = "<!-- greenwright:v1 run=7f3a9c issue=7 step=status -->";
const BODY = `### Greenwright: Picked up\n\nGreenwright is reading the issue.\n\n${MARKER}`;
const TARGET = { token: "token", repo: SHOP, issue: 7, appSlug: "greenwright-yorick" };
const COMMENTS = "https://api.github.com/repos/acme/shop/issues/7/comments?per_page=100";

/** A comment as GitHub lists it (much shortened). */
const comment = (id: number, author: string, body: string) => ({ id, body, user: { login: author } });

/** A fake GitHub that answers "METHOD url" from a table, and records each request and its body. */
function fakeGitHub(routes: Record<string, { status: number; body: unknown }>) {
  const requests: { method: string; url: string; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    const url = String(input);
    requests.push({ method, url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const route = routes[`${method} ${url}`] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body), { status: route.status });
  };
  return { fetchImpl, requests };
}

describe("renderStatusComment", () => {
  it("writes a headline, the detail, and the marker last", () => {
    expect(renderStatusComment(PICKED_UP, "7f3a9c", 7)).toEqual({ ok: true, value: BODY });
  });

  it.each([
    ["an empty headline", { ...PICKED_UP, headline: "" }],
    ["a headline of two lines", { ...PICKED_UP, headline: "Picked\nup" }],
    ["a headline that is too long", { ...PICKED_UP, headline: "x".repeat(81) }],
    ["a second marker in the detail", { ...PICKED_UP, detail: MARKER }],
    ["an unclosed HTML comment, which would hide the marker", { ...PICKED_UP, detail: "see <!-- here" }],
  ])("refuses %s", (_description, status) => {
    expect(renderStatusComment(status, "7f3a9c", 7)).toMatchObject({ ok: false });
  });

  it('refuses "--!>", which ends an HTML comment too, as GitHub reads HTML', () => {
    expect(renderStatusComment({ ...PICKED_UP, detail: "a --!> b" }, "7f3a9c", 7)).toMatchObject({ ok: false });
    expect(renderStatusComment({ ...PICKED_UP, headline: "a --!> b" }, "7f3a9c", 7)).toMatchObject({ ok: false });
  });
});

describe("findStatusComment", () => {
  it("finds the App's own status comment for this issue among the others", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: {
        status: 200,
        body: [
          comment(1, "dana", `Copied: ${MARKER}`),
          comment(2, "greenwright-yorick[bot]", MARKER.replace("step=status", "step=spec.r1")),
          comment(3, "greenwright-yorick[bot]", MARKER.replace("issue=7", "issue=8")),
          comment(4, "greenwright-yorick[bot]", BODY),
        ],
      },
    });
    expect(await findStatusComment(TARGET, github.fetchImpl)).toEqual({ ok: true, value: 4 });
  });

  it("finds none on an issue without one", async () => {
    const github = fakeGitHub({ [`GET ${COMMENTS}`]: { status: 200, body: [comment(1, "dana", "Hello")] } });
    expect(await findStatusComment(TARGET, github.fetchImpl)).toEqual({ ok: true, value: undefined });
  });

  it("finds it past the first 100 comments, rather than post a second one", async () => {
    const full = Array.from({ length: 100 }, (_, index) => comment(index + 1, "dana", "Hello"));
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: { status: 200, body: full },
      [`GET ${COMMENTS}&page=2`]: { status: 200, body: [comment(140, "greenwright-yorick[bot]", BODY)] },
    });
    expect(await findStatusComment(TARGET, github.fetchImpl)).toEqual({ ok: true, value: 140 });
  });
});

describe("upsertStatusComment", () => {
  it("creates the status comment when there is none", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: { status: 200, body: [] },
      ["POST https://api.github.com/repos/acme/shop/issues/7/comments"]: { status: 201, body: { id: 99 } },
    });

    expect(await upsertStatusComment(TARGET, "7f3a9c", PICKED_UP, github.fetchImpl)).toEqual({
      ok: true,
      value: { id: 99, created: true },
    });
    expect(github.requests.at(-1)).toEqual({
      method: "POST",
      url: "https://api.github.com/repos/acme/shop/issues/7/comments",
      body: { body: BODY },
    });
  });

  it("updates the existing status comment instead of adding another", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: { status: 200, body: [comment(4, "greenwright-yorick[bot]", BODY)] },
      ["PATCH https://api.github.com/repos/acme/shop/issues/comments/4"]: { status: 200, body: { id: 4 } },
    });
    const later = { headline: "Waiting for spec approval", detail: "A maintainer can approve the spec." };

    expect(await upsertStatusComment(TARGET, "7f3a9c", later, github.fetchImpl)).toEqual({
      ok: true,
      value: { id: 4, created: false },
    });
    expect(github.requests.map((request) => request.method)).toEqual(["GET", "PATCH"]);
  });

  it("writes nothing when the status itself is refused", async () => {
    const github = fakeGitHub({});
    expect(await upsertStatusComment(TARGET, "7f3a9c", { ...PICKED_UP, headline: "" }, github.fetchImpl)).toMatchObject({ ok: false });
    expect(github.requests).toEqual([]);
  });

  it("reports GitHub's refusal to write", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: { status: 200, body: [] },
      ["POST https://api.github.com/repos/acme/shop/issues/7/comments"]: { status: 403, body: { message: "Resource not accessible by integration" } },
    });
    expect(await upsertStatusComment(TARGET, "7f3a9c", PICKED_UP, github.fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("HTTP 403"),
    });
  });
});
describe("the record in the status comment", () => {
  const RECORD = "eyJzdGF0ZSI6eyJraW5kIjoiYnVpbGQifX0";
  const RECORDED = `### Greenwright: Picked up\n\nGreenwright is reading the issue.\n\n<!-- greenwright:record ${RECORD} -->\n${MARKER}`;

  it("writes the record hidden in the status comment, before the marker", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: { status: 200, body: [comment(4, "greenwright-yorick[bot]", BODY)] },
      ["PATCH https://api.github.com/repos/acme/shop/issues/comments/4"]: { status: 200, body: { id: 4 } },
    });
    expect(await upsertStatusComment(TARGET, "7f3a9c", PICKED_UP, github.fetchImpl, RECORD)).toEqual({ ok: true, value: { id: 4, created: false } });
    expect(github.requests.at(-1)?.body).toEqual({ body: RECORDED });
  });

  it.each([
    ["characters outside base64url, which could end the hidden comment", "abc-->def"],
    ["a line break", "abc\ndef"],
    ["nothing", ""],
    ["more than 8 KB", "a".repeat(8193)],
  ])("refuses a record with %s, and writes nothing", async (_case, record) => {
    const github = fakeGitHub({});
    expect(await upsertStatusComment(TARGET, "7f3a9c", PICKED_UP, github.fetchImpl, record)).toMatchObject({ ok: false });
    expect(github.requests).toEqual([]);
  });

  it("reads the record back from the App's own status comment only, and none when it has none or two", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: {
        status: 200,
        body: [
          // Anyone can paste a record and a marker into their own comment.
          comment(1, "mallory", RECORDED.replace(RECORD, "Zm9yZ2Vk")),
          comment(4, "greenwright-yorick[bot]", RECORDED),
        ],
      },
    });
    expect(await findStatusRecord(TARGET, github.fetchImpl)).toEqual({ ok: true, value: RECORD });

    for (const body of [
      // Written before records existed.
      BODY,
      // Two records are ambiguous.
      RECORDED.replace(MARKER, `<!-- greenwright:record Zm9yZ2Vk -->\n${MARKER}`),
    ]) {
      const other = fakeGitHub({ [`GET ${COMMENTS}`]: { status: 200, body: [comment(4, "greenwright-yorick[bot]", body)] } });
      expect(await findStatusRecord(TARGET, other.fetchImpl)).toEqual({ ok: true, value: undefined });
    }
  });
});

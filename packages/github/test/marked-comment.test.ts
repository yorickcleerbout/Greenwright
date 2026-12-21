import { describe, expect, it } from "vitest";
import { findMarkedComment, upsertMarkedComment } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const TARGET = { token: "token", repo: SHOP, issue: 7, appSlug: "greenwright-yorick" };
const COMMENTS = "https://api.github.com/repos/acme/shop/issues/7/comments?per_page=100";
const SPEC_MARKER = "<!-- greenwright:v1 run=7f3a9c issue=7 step=spec -->";
const SPEC_BODY = `### Greenwright: spec and plan\n\nThe spec.\n\n${SPEC_MARKER}`;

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

describe("findMarkedComment", () => {
  it("finds the App's own comment for a step on this issue, with its text", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: {
        status: 200,
        body: [
          comment(1, "dana", `Copied: ${SPEC_MARKER}`),
          comment(2, "greenwright-yorick[bot]", SPEC_MARKER.replace("step=spec", "step=status")),
          comment(3, "greenwright-yorick[bot]", SPEC_BODY),
        ],
      },
    });
    expect(await findMarkedComment(TARGET, "spec", github.fetchImpl)).toEqual({ ok: true, value: { id: 3, body: SPEC_BODY } });
  });

  it("says when the comment last changed, as GitHub says it, so an approval can be bound to the text that was there (ADR-0023)", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: {
        status: 200,
        body: [{ ...comment(3, "greenwright-yorick[bot]", SPEC_BODY), created_at: "2026-12-21T09:00:00Z", updated_at: "2026-12-21T09:30:00Z" }],
      },
    });
    expect(await findMarkedComment(TARGET, "spec", github.fetchImpl)).toEqual({
      ok: true,
      value: { id: 3, body: SPEC_BODY, updatedAt: "2026-12-21T09:30:00Z" },
    });
  });

  it("finds none on an issue without one", async () => {
    const github = fakeGitHub({ [`GET ${COMMENTS}`]: { status: 200, body: [comment(1, "dana", "Hello")] } });
    expect(await findMarkedComment(TARGET, "spec", github.fetchImpl)).toEqual({ ok: true, value: undefined });
  });
});

describe("upsertMarkedComment", () => {
  it("creates the comment for a step, with the marker last", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: { status: 200, body: [] },
      ["POST https://api.github.com/repos/acme/shop/issues/7/comments"]: { status: 201, body: { id: 99 } },
    });
    expect(await upsertMarkedComment(TARGET, "7f3a9c", "spec", "### Greenwright: spec and plan\n\nThe spec.", github.fetchImpl)).toEqual({
      ok: true,
      value: { id: 99, created: true },
    });
    expect(github.requests.at(-1)?.body).toEqual({ body: SPEC_BODY });
  });

  it("updates the comment for that step instead of adding another", async () => {
    const github = fakeGitHub({
      [`GET ${COMMENTS}`]: { status: 200, body: [comment(3, "greenwright-yorick[bot]", SPEC_BODY)] },
      ["PATCH https://api.github.com/repos/acme/shop/issues/comments/3"]: { status: 200, body: { id: 3 } },
    });
    expect(await upsertMarkedComment(TARGET, "7f3a9c", "spec", "The revised spec.", github.fetchImpl)).toEqual({ ok: true, value: { id: 3, created: false } });
  });

  it("refuses text with HTML comment syntax, which could hide or double the marker, and writes nothing", async () => {
    const github = fakeGitHub({});
    expect(await upsertMarkedComment(TARGET, "7f3a9c", "spec", `See ${SPEC_MARKER}`, github.fetchImpl)).toEqual({
      ok: false,
      error: "a comment Greenwright writes may not contain HTML comments",
    });
    // "--!>" ends a comment too, in HTML as GitHub reads it.
    expect(await upsertMarkedComment(TARGET, "7f3a9c", "spec", "a --!> b", github.fetchImpl)).toEqual({
      ok: false,
      error: "a comment Greenwright writes may not contain HTML comments",
    });
    expect(github.requests).toEqual([]);
  });
});

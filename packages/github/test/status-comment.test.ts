import { describe, expect, it } from "vitest";
import { renderStatusComment } from "../src/index.js";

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
});
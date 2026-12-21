import { describe, expect, it } from "vitest";
import { listNewLabelEvents } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const EVENTS = "https://api.github.com/repos/acme/shop/issues/7/events?per_page=100";

/** An event as GitHub lists it (much shortened). */
const labeled = (id: number, label: string, actor: string | null, at: string) => ({
  id,
  event: "labeled",
  actor: actor === null ? null : { login: actor },
  label: { name: label },
  created_at: at,
});

/** A fake GitHub serving the issue's events in `pages` (GitHub's pages of 100: a shorter one is the last), and recording each request. */
function fakeGitHub(pages: unknown[][], status = 200) {
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    const page = Number(new URL(url).searchParams.get("page") ?? "1");
    return new Response(JSON.stringify(pages[page - 1] ?? []), { status });
  };
  return { fetchImpl, requests };
}

/** `count` events that are not labels, from id `from` on: to fill a page. */
const comments = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: from + index, event: "commented", actor: { login: "dana" }, created_at: "2026-12-21T08:10:00Z" }));

describe("listNewLabelEvents", () => {
  it("lists the labels added after the cursor, oldest first, with who added them and when, from every page", async () => {
    const github = fakeGitHub([
      [labeled(100, "wright", "tara", "2026-12-21T08:00:00Z"), labeled(102, "wright:approve", "wanda", "2026-12-21T09:00:00Z"), ...comments(1_000, 98)],
      [
        { id: 1_103, event: "unlabeled", actor: { login: "wanda" }, label: { name: "wright:approve" }, created_at: "2026-12-21T09:01:00Z" },
        labeled(1_104, "wright:retry", null, "2026-12-21T10:00:00Z"),
      ],
    ]);

    expect(await listNewLabelEvents("token", SHOP, 7, { afterId: 100, since: "2026-12-21T07:00:00.000Z" }, github.fetchImpl)).toEqual({
      ok: true,
      value: [
        { id: 102, label: "wright:approve", actor: "wanda", createdAt: "2026-12-21T09:00:00Z" },
        { id: 1_104, label: "wright:retry", actor: "ghost", createdAt: "2026-12-21T10:00:00Z" },
      ],
    });
    expect(github.requests).toEqual([EVENTS, `${EVENTS}&page=2`]);
  });

  it("leaves out labels added before the cursor's time, as before the issue was picked up", async () => {
    const github = fakeGitHub([
      [labeled(102, "wright:approve", "wanda", "2026-12-21T09:00:00Z"), labeled(103, "wright:cancel", "wanda", "2026-12-21T11:00:00Z")],
    ]);
    expect(await listNewLabelEvents("token", SHOP, 7, { afterId: 0, since: "2026-12-21T10:00:00.000Z" }, github.fetchImpl)).toEqual({
      ok: true,
      value: [{ id: 103, label: "wright:cancel", actor: "wanda", createdAt: "2026-12-21T11:00:00Z" }],
    });
  });

  it("reports an answer it cannot use", async () => {
    expect(await listNewLabelEvents("token", SHOP, 7, { afterId: 0, since: "2026-12-21T10:00:00.000Z" }, fakeGitHub([[]], 403).fetchImpl)).toEqual({
      ok: false,
      error: "GitHub answered the event list for acme/shop#7 with HTTP 403",
    });
    expect(await listNewLabelEvents("token", SHOP, 7, { afterId: 0, since: "2026-12-21T10:00:00.000Z" }, fakeGitHub([[{ id: "x" }]]).fetchImpl)).toEqual({
      ok: false,
      error: "GitHub's answer for acme/shop#7 was not a list of events",
    });
  });
});

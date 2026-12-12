import { describe, expect, it } from "vitest";
import { CHECK_PERMISSIONS, publishCheckRun, type CheckAnnotation } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const API = "https://api.github.com/repos/acme/shop";
const HEAD = "c".repeat(40);

/** A fake GitHub that answers "METHOD url" from a table, and records each request and its body. */
function fakeGitHub(routes: Record<string, { status: number; body?: unknown }>) {
  const requests: { call: string; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? "GET"} ${String(input)}`;
    requests.push({ call, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const route = routes[call] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body ?? null), { status: route.status });
  };
  return { fetchImpl, requests };
}

const annotation = (line: number): CheckAnnotation => ({ path: "src/discount.js", line, level: "failure", title: `Bug ${line}`, message: "Rounds down." });
const CHECK = { name: "greenwright / review: correctness", headSha: HEAD, conclusion: "failure" as const, title: "Changes requested", summary: "One bug.", annotations: [annotation(12)] };
const CREATED = { status: 201, body: { id: 77, html_url: "https://github.com/acme/shop/runs/77" } };

describe("publishCheckRun", () => {
  it("publishes a completed check run on the head commit, with its annotations, needing only checks: write", async () => {
    expect(CHECK_PERMISSIONS).toEqual({ checks: "write" });
    const github = fakeGitHub({ [`POST ${API}/check-runs`]: CREATED });
    expect(await publishCheckRun("token", SHOP, CHECK, github.fetchImpl)).toEqual({ ok: true, value: { id: 77, url: "https://github.com/acme/shop/runs/77" } });
    expect(github.requests).toEqual([
      {
        call: `POST ${API}/check-runs`,
        body: {
          name: "greenwright / review: correctness",
          head_sha: HEAD,
          status: "completed",
          conclusion: "failure",
          output: {
            title: "Changes requested",
            summary: "One bug.",
            annotations: [{ path: "src/discount.js", start_line: 12, end_line: 12, annotation_level: "failure", title: "Bug 12", message: "Rounds down." }],
          },
        },
      },
    ]);
  });

  it("sends more than 50 annotations in batches of 50, as GitHub takes them", async () => {
    const github = fakeGitHub({ [`POST ${API}/check-runs`]: CREATED, [`PATCH ${API}/check-runs/77`]: { status: 200, body: { id: 77 } } });
    const many = Array.from({ length: 120 }, (_, index) => annotation(index + 1));
    expect(await publishCheckRun("token", SHOP, { ...CHECK, annotations: many }, github.fetchImpl)).toMatchObject({ ok: true });
    const counts = github.requests.map((request) => [request.call.split(" ")[0], (request.body as { output: { annotations: unknown[] } }).output.annotations.length]);
    expect(counts).toEqual([
      ["POST", 50],
      ["PATCH", 50],
      ["PATCH", 20],
    ]);
  });

  it("says when GitHub refuses", async () => {
    const github = fakeGitHub({ [`POST ${API}/check-runs`]: { status: 403, body: { message: "Resource not accessible by integration" } } });
    expect(await publishCheckRun("token", SHOP, CHECK, github.fetchImpl)).toEqual({
      ok: false,
      error: "GitHub refused the check run greenwright / review: correctness (HTTP 403)",
    });
  });
});

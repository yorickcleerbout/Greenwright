import { describe, expect, it } from "vitest";
import { proposeFile } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const BASE_SHA = "a".repeat(40);
const PROPOSAL = {
  path: ".greenwright/config.yml",
  content: "version: 1\n",
  branch: "greenwright/onboarding",
  base: "main",
  commitMessage: "Add Greenwright configuration",
  title: "Set up Greenwright",
  body: "Please review.",
};
const API = "https://api.github.com/repos/acme/shop";
const OPEN_PULLS = `GET ${API}/pulls?head=acme%3Agreenwright%2Fonboarding&state=open`;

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

/** The answers for a repository where nothing was proposed yet. */
const FRESH = {
  [OPEN_PULLS]: { status: 200, body: [] },
  [`GET ${API}/git/ref/heads/main`]: { status: 200, body: { ref: "refs/heads/main", object: { sha: BASE_SHA } } },
  [`POST ${API}/git/refs`]: { status: 201, body: { ref: "refs/heads/greenwright/onboarding" } },
  [`PUT ${API}/contents/.greenwright/config.yml`]: { status: 201, body: { content: {} } },
  [`POST ${API}/pulls`]: { status: 201, body: { number: 12, html_url: "https://github.com/acme/shop/pull/12" } },
};

describe("proposeFile", () => {
  it("branches from the base, adds the file there, and opens a pull request", async () => {
    const github = fakeGitHub(FRESH);

    expect(await proposeFile("token", SHOP, PROPOSAL, github.fetchImpl)).toEqual({
      ok: true,
      value: { number: 12, url: "https://github.com/acme/shop/pull/12", created: true },
    });
    expect(github.requests).toEqual([
      { call: OPEN_PULLS, body: undefined },
      { call: `GET ${API}/git/ref/heads/main`, body: undefined },
      { call: `POST ${API}/git/refs`, body: { ref: "refs/heads/greenwright/onboarding", sha: BASE_SHA } },
      {
        call: `PUT ${API}/contents/.greenwright/config.yml`,
        body: { message: "Add Greenwright configuration", content: Buffer.from("version: 1\n").toString("base64"), branch: "greenwright/onboarding" },
      },
      {
        call: `POST ${API}/pulls`,
        body: { title: "Set up Greenwright", head: "greenwright/onboarding", base: "main", body: "Please review." },
      },
    ]);
  });

  it("returns the pull request it opened before, instead of opening another", async () => {
    const github = fakeGitHub({
      ...FRESH,
      [OPEN_PULLS]: { status: 200, body: [{ number: 12, html_url: "https://github.com/acme/shop/pull/12" }] },
    });

    expect(await proposeFile("token", SHOP, PROPOSAL, github.fetchImpl)).toEqual({
      ok: true,
      value: { number: 12, url: "https://github.com/acme/shop/pull/12", created: false },
    });
    expect(github.requests).toHaveLength(1);
  });

  it("never overwrites a branch that exists without a pull request", async () => {
    const github = fakeGitHub({ ...FRESH, [`POST ${API}/git/refs`]: { status: 422, body: { message: "Reference already exists" } } });

    expect(await proposeFile("token", SHOP, PROPOSAL, github.fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("already exists"),
    });
    expect(github.requests.map((request) => request.call)).not.toContain(`PUT ${API}/contents/.greenwright/config.yml`);
  });

  it("reports GitHub's refusal to add the file", async () => {
    const github = fakeGitHub({
      ...FRESH,
      [`PUT ${API}/contents/.greenwright/config.yml`]: { status: 403, body: { message: "Resource not accessible by integration" } },
    });
    expect(await proposeFile("token", SHOP, PROPOSAL, github.fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("HTTP 403"),
    });
  });
});

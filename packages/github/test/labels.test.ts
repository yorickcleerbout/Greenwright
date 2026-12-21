import { describe, expect, it } from "vitest";
import { callGitHub, createLabels, setIssueLabel, type LabelSpec } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const FAMILY = ["wright:intake", "wright:build", "wright:review"];

/** A fake GitHub that answers each request from `answer`, and records them. */
function fakeGitHub(answer: (method: string, url: string, body: unknown) => { status: number; body: unknown }) {
  const requests: { method: string; url: string; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    requests.push({ method, url: String(input), body });
    const reply = answer(method, String(input), body);
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  };
  return { fetchImpl, requests };
}

describe("callGitHub", () => {
  it("allows a colon in a path segment, as a label's name has, and nothing else new", async () => {
    const github = fakeGitHub(() => ({ status: 200, body: [] }));
    expect(await callGitHub(github.fetchImpl, { method: "DELETE", path: "/repos/acme/shop/issues/7/labels/wright:build", token: "t" })).toMatchObject({
      ok: true,
    });
    expect(github.requests.map((request) => request.url)).toEqual(["https://api.github.com/repos/acme/shop/issues/7/labels/wright:build"]);
    expect(await callGitHub(github.fetchImpl, { method: "GET", path: "/repos/acme/shop/issues/7/labels/wright build" })).toMatchObject({ ok: false });
  });
});

describe("createLabels", () => {
  const LABELS: LabelSpec[] = [
    { name: "wright:intake", color: "c5def5", description: "Greenwright is reading this issue" },
    { name: "wright:build", color: "1d76db", description: "Greenwright is building the approved spec" },
  ];

  it("creates each label with its colour and description, and takes one that exists already as done", async () => {
    const github = fakeGitHub((_method, _url, body) =>
      (body as LabelSpec).name === "wright:build"
        ? { status: 422, body: { message: "Validation Failed", errors: [{ resource: "Label", code: "already_exists", field: "name" }] } }
        : { status: 201, body: {} },
    );
    expect(await createLabels("token", SHOP, LABELS, github.fetchImpl)).toEqual({ ok: true, value: { created: ["wright:intake"] } });
    expect(github.requests).toEqual(LABELS.map((label) => ({ method: "POST", url: "https://api.github.com/repos/acme/shop/labels", body: label })));
  });

  it("reports any other refusal, naming the label", async () => {
    const github = fakeGitHub(() => ({ status: 403, body: { message: "Resource not accessible by integration" } }));
    expect(await createLabels("token", SHOP, LABELS, github.fetchImpl)).toEqual({
      ok: false,
      error: "GitHub refused to create the label wright:intake in acme/shop (HTTP 403)",
    });
    const invalid = fakeGitHub(() => ({ status: 422, body: { message: "Validation Failed", errors: [{ code: "invalid", field: "color" }] } }));
    expect(await createLabels("token", SHOP, LABELS, invalid.fetchImpl)).toMatchObject({ ok: false, error: expect.stringContaining("HTTP 422") });
  });
});

describe("setIssueLabel", () => {
  /** An issue with `labels`, on a fake GitHub that removes and adds them as GitHub would. */
  function issueWith(labels: string[]) {
    const current = [...labels];
    return fakeGitHub((method, url, body) => {
      if (method === "GET") return { status: 200, body: current.map((name) => ({ name })) };
      if (method === "DELETE") {
        const name = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
        if (!current.includes(name)) return { status: 404, body: { message: "Label does not exist" } };
        current.splice(current.indexOf(name), 1);
        return { status: 200, body: [] };
      }
      current.push(...(body as { labels: string[] }).labels);
      return { status: 200, body: [] };
    });
  }

  it("removes the other labels of its family, adds the one wanted, and leaves every other label alone", async () => {
    const github = issueWith(["wright", "bug", "wright:intake", "wright:build"]);
    expect(await setIssueLabel("token", SHOP, 7, { wanted: "wright:review", family: FAMILY }, github.fetchImpl)).toEqual({
      ok: true,
      value: { added: "wright:review", removed: ["wright:intake", "wright:build"] },
    });
    expect(github.requests.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
      { method: "GET", url: "https://api.github.com/repos/acme/shop/issues/7/labels?per_page=100", body: undefined },
      { method: "DELETE", url: "https://api.github.com/repos/acme/shop/issues/7/labels/wright:intake", body: undefined },
      { method: "DELETE", url: "https://api.github.com/repos/acme/shop/issues/7/labels/wright:build", body: undefined },
      { method: "POST", url: "https://api.github.com/repos/acme/shop/issues/7/labels", body: { labels: ["wright:review"] } },
    ]);
  });

  it("changes nothing when the issue has the wanted label only, and only removes when none is wanted", async () => {
    const right = issueWith(["wright", "wright:review"]);
    expect(await setIssueLabel("token", SHOP, 7, { wanted: "wright:review", family: FAMILY }, right.fetchImpl)).toEqual({
      ok: true,
      value: { added: undefined, removed: [] },
    });
    expect(right.requests.map((request) => request.method)).toEqual(["GET"]);

    const merged = issueWith(["wright", "wright:review"]);
    expect(await setIssueLabel("token", SHOP, 7, { wanted: undefined, family: FAMILY }, merged.fetchImpl)).toEqual({
      ok: true,
      value: { added: undefined, removed: ["wright:review"] },
    });
  });

  it("takes a label someone removed meanwhile as removed, reports GitHub's refusals, and refuses a wanted label outside its family", async () => {
    const outside = issueWith([]);
    expect(await setIssueLabel("token", SHOP, 7, { wanted: "bug", family: FAMILY }, outside.fetchImpl)).toMatchObject({ ok: false });
    expect(outside.requests).toEqual([]);

    let deleted = false;
    const raced = fakeGitHub((method) => {
      if (method === "GET") return { status: 200, body: [{ name: "wright:build" }] };
      if (method === "DELETE") return ((deleted = true), { status: 404, body: { message: "Label does not exist" } });
      return { status: 200, body: [] };
    });
    expect(await setIssueLabel("token", SHOP, 7, { wanted: "wright:review", family: FAMILY }, raced.fetchImpl)).toMatchObject({ ok: true });
    expect(deleted).toBe(true);

    const refused = fakeGitHub((method) =>
      method === "GET" ? { status: 200, body: [] } : { status: 403, body: { message: "Resource not accessible by integration" } },
    );
    expect(await setIssueLabel("token", SHOP, 7, { wanted: "wright:review", family: FAMILY }, refused.fetchImpl)).toEqual({
      ok: false,
      error: "GitHub refused to add the label wright:review to acme/shop#7 (HTTP 403)",
    });
  });
});

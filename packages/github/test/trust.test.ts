import { describe, expect, it } from "vitest";
import { findLabelActor, getRepoAccess, checkLabelTrust } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };

/** A labelled or unlabelled event as GitHub lists it (much shortened). */
const labelEvent = (event: "labeled" | "unlabeled", login: string | null, name = "wright") => ({
  event,
  actor: login === null ? null : { login },
  label: { name },
});

/** What GitHub answers to the permission check (much shortened). */
const access = (roleName: string, permissions: Record<string, boolean>, legacy = "read") => ({
  permission: legacy,
  role_name: roleName,
  user: { login: "someone", permissions },
});

/** A fake GitHub that answers by URL, and records which URLs were asked. */
function fakeGitHub(routes: Record<string, { status: number; body: unknown }>) {
  const asked: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    asked.push(url);
    const route = routes[url] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body), { status: route.status });
  };
  return { fetchImpl, asked };
}

const EVENTS = "https://api.github.com/repos/acme/shop/issues/7/events?per_page=100";
const permissionUrl = (login: string) => `https://api.github.com/repos/acme/shop/collaborators/${login}/permission`;

describe("findLabelActor", () => {
  it("names whoever added the label most recently", async () => {
    const github = fakeGitHub({
      [EVENTS]: {
        status: 200,
        body: [labelEvent("labeled", "dana"), labelEvent("unlabeled", "dana"), labelEvent("labeled", "eli"), labelEvent("labeled", "dana", "bug")],
      },
    });
    expect(await findLabelActor("token", SHOP, 7, "wright", github.fetchImpl)).toEqual({ ok: true, value: "eli" });
    expect(github.asked).toEqual([EVENTS]);
  });

  it("reads every page of events, so the newest label event counts on an issue with more than 100", async () => {
    const github = fakeGitHub({
      [EVENTS]: { status: 200, body: Array.from({ length: 100 }, () => labelEvent("labeled", "dana")) },
      [`${EVENTS}&page=2`]: { status: 200, body: [labelEvent("unlabeled", "dana"), labelEvent("labeled", "eli")] },
    });
    expect(await findLabelActor("token", SHOP, 7, "wright", github.fetchImpl)).toEqual({ ok: true, value: "eli" });
  });

  it("matches the label name in any case, as GitHub does", async () => {
    const github = fakeGitHub({ [EVENTS]: { status: 200, body: [labelEvent("labeled", "dana", "Wright")] } });
    expect(await findLabelActor("token", SHOP, 7, "wright", github.fetchImpl)).toEqual({ ok: true, value: "dana" });
  });

  it.each([
    ["nobody added the label", [labelEvent("labeled", "dana", "bug")]],
    ["the account that added it was deleted", [labelEvent("labeled", null)]],
  ])("refuses to name anyone when %s", async (_description, events) => {
    const github = fakeGitHub({ [EVENTS]: { status: 200, body: events } });
    expect(await findLabelActor("token", SHOP, 7, "wright", github.fetchImpl)).toMatchObject({ ok: false });
  });
});


describe("getRepoAccess", () => {
    it.each([
    ["triage (which GitHub's legacy field reports as read)", access("triage", { pull: true, triage: true }, "read"), true, false],
    ["write", access("write", { pull: true, triage: true, push: true }, "write"), true, true],
    ["maintain", access("maintain", { pull: true, triage: true, push: true, maintain: true }, "write"), true, true],
    ["admin", access("admin", { pull: true, triage: true, push: true, maintain: true, admin: true }, "admin"), true, true],
    ["read", access("read", { pull: true, triage: false }, "read"), false, false],
    ["a custom role without triage", access("security-reviewer", { pull: true }, "read"), false, false],
  ])("decides on %s", async (_description, answer, canTriage, canWrite) => {
    const github = fakeGitHub({ [permissionUrl("dana")]: { status: 200, body: answer } });
    expect(await getRepoAccess("token", SHOP, "dana", github.fetchImpl)).toEqual({
      ok: true,
      value: { canTriage, canWrite, role: answer.role_name },
    });
  });

  it("treats someone who is not a collaborator as having no access", async () => {
    const github = fakeGitHub({});
    expect(await getRepoAccess("token", SHOP, "mallory", github.fetchImpl)).toEqual({
      ok: true,
      value: { canTriage: false, canWrite: false, role: "none" },
    });
  });

  it("never counts an App or bot account, and does not even ask", async () => {
    const github = fakeGitHub({});
    expect(await getRepoAccess("token", SHOP, "github-actions[bot]", github.fetchImpl)).toEqual({
      ok: true,
      value: { canTriage: false, canWrite: false, role: "not a person" },
    });
    expect(github.asked).toEqual([]);
  });
});

describe("checkLabelTrust", () => {
  it("trusts a label added by a triager", async () => {
    const github = fakeGitHub({
      [EVENTS]: { status: 200, body: [labelEvent("labeled", "tara")] },
      [permissionUrl("tara")]: { status: 200, body: access("triage", { pull: true, triage: true }) },
    });
    expect(await checkLabelTrust("token", SHOP, 7, "wright", github.fetchImpl)).toEqual({
      ok: true,
      value: { trusted: true, actor: "tara", role: "triage" },
    });
  });

  it("does not trust a label added by someone who may only read", async () => {
    const github = fakeGitHub({
      [EVENTS]: { status: 200, body: [labelEvent("labeled", "rita")] },
      [permissionUrl("rita")]: { status: 200, body: access("read", { pull: true }) },
    });
    expect(await checkLabelTrust("token", SHOP, 7, "wright", github.fetchImpl)).toEqual({
      ok: true,
      value: { trusted: false, actor: "rita", role: "read" },
    });
  });

  it("passes on why it could not tell", async () => {
    const github = fakeGitHub({ [EVENTS]: { status: 200, body: [] } });
    expect(await checkLabelTrust("token", SHOP, 7, "wright", github.fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("nobody added the label"),
    });
  });
});
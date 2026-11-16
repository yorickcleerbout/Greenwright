import { describe, expect, it } from "vitest";
import { findLabelActor } from "../src/index.js";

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

  it("matches the label name in any case, as GitHub does", async () => {
    const github = fakeGitHub({ [EVENTS]: { status: 200, body: [labelEvent("labeled", "dana", "Wright")] } });
    expect(await findLabelActor("token", SHOP, 7, "wright", github.fetchImpl)).toEqual({ ok: true, value: "dana" });
  });

  it.each([
    ["nobody added the label", [labelEvent("labeled", "dana", "bug")]],
    ["the account that added it was deleted", [labelEvent("labeled", null)]],
    ["a full page of events, so the newest ones may be missing", Array.from({ length: 100 }, () => labelEvent("labeled", "dana"))],
  ])("refuses to name anyone when %s", async (_description, events) => {
    const github = fakeGitHub({ [EVENTS]: { status: 200, body: events } });
    expect(await findLabelActor("token", SHOP, 7, "wright", github.fetchImpl)).toMatchObject({ ok: false });
  });
});
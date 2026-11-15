import { describe, expect, it } from "vitest";
import { createTokenStore, type InstallationToken, type MintToken } from "../src/index.js";

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const SHOP = { owner: "acme", name: "shop" };

/**
 * A fake clock and a fake `mint` that counts its calls. Every token it makes
 * is valid for an hour from the fake "now", and has a new number.
 */
function fakeGitHub() {
  let time = Date.UTC(2026, 10, 14, 12, 0, 0);
  const minted: string[] = [];

  const mint: MintToken = async (repo, permissions) => {
    const token: InstallationToken = {
      token: `token-${minted.length + 1}`,
      expiresAtMs: time + HOUR,
      permissions,
      repository: repo.name,
    };
    minted.push(token.token);
    return { ok: true, value: token };
  };

  return {
    mint,
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
    minted,
  };
}

/** The token string of a successful result. */
async function tokenOf(result: Promise<{ ok: boolean; value?: InstallationToken }>): Promise<string | undefined> {
  return (await result).value?.token;
}

describe("createTokenStore", () => {
  it("reuses a token while it has more than five minutes left", async () => {
    const github = fakeGitHub();
    const store = createTokenStore(github.mint, github.now);

    expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-1");
    github.advance(HOUR - 5 * MINUTE - 1);
    expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-1");
    expect(github.minted).toEqual(["token-1"]);
  });

  it("gets a new token once five minutes or less are left", async () => {
    const github = fakeGitHub();
    const store = createTokenStore(github.mint, github.now);

    await store.get(SHOP, { issues: "write" });
    github.advance(HOUR - 5 * MINUTE);
    expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-2");
  });

  describe("shares a token only for exactly the same request", () => {
    it("keeps different permissions apart, so a read token never serves a write request", async () => {
      const github = fakeGitHub();
      const store = createTokenStore(github.mint, github.now);

      expect(await tokenOf(store.get(SHOP, { issues: "read" }))).toBe("token-1");
      expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-2");
    });

    it("keeps different repositories apart", async () => {
      const github = fakeGitHub();
      const store = createTokenStore(github.mint, github.now);

      await store.get(SHOP, { issues: "write" });
      expect(await tokenOf(store.get({ owner: "acme", name: "billing" }, { issues: "write" }))).toBe("token-2");
    });

    it("treats permissions in any order, and names in any case, as the same request", async () => {
      const github = fakeGitHub();
      const store = createTokenStore(github.mint, github.now);

      await store.get(SHOP, { issues: "write", metadata: "read" });
      expect(await tokenOf(store.get({ owner: "Acme", name: "Shop" }, { metadata: "read", issues: "write" }))).toBe("token-1");
    });
  });

  
  it("asks GitHub once when two callers want the same token at the same moment", async () => {
    const github = fakeGitHub();
    const store = createTokenStore(github.mint, github.now);

    const [first, second] = await Promise.all([store.get(SHOP, { issues: "write" }), store.get(SHOP, { issues: "write" })]);
    expect([first.ok && first.value.token, second.ok && second.value.token]).toEqual(["token-1", "token-1"]);
    expect(github.minted).toEqual(["token-1"]);
  });

  it("does not keep a failure: the next call tries again", async () => {
    const github = fakeGitHub();
    let failNext = true;
    const flaky: MintToken = async (repo, permissions) => {
      if (failNext) {
        failNext = false;
        return { ok: false, error: "GitHub is having a bad day" };
      }
      return github.mint(repo, permissions);
    };
    const store = createTokenStore(flaky, github.now);

    expect(await store.get(SHOP, { issues: "write" })).toEqual({ ok: false, error: "GitHub is having a bad day" });
    expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-1");
  });

  it("turns a mint that throws into an error, and recovers from it", async () => {
    const github = fakeGitHub();
    let throwNext = true;
    const broken: MintToken = async (repo, permissions) => {
      if (throwNext) {
        throwNext = false;
        throw new Error("unexpected");
      }
      return github.mint(repo, permissions);
    };
    const store = createTokenStore(broken, github.now);

    await expect(store.get(SHOP, { issues: "write" })).resolves.toMatchObject({ ok: false });
    expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-1");
  });

  it("forgets every token when cleared", async () => {
    const github = fakeGitHub();
    const store = createTokenStore(github.mint, github.now);

    await store.get(SHOP, { issues: "write" });
    store.clear();
    expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-2");
  });

  it("does not keep a token that arrives after the store was cleared", async () => {
    const github = fakeGitHub();
    const store = createTokenStore(github.mint, github.now);

    const early = store.get(SHOP, { issues: "write" });
    store.clear();
    await early;
    expect(await tokenOf(store.get(SHOP, { issues: "write" }))).toBe("token-2");
  });
});
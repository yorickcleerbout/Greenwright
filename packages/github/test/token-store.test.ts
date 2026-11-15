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
});
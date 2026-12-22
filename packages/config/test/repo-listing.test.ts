import { describe, expect, it } from "vitest";
import { hostLimitsFor, listRepoInHostConfig, parseHostConfig, renderHostConfig, unlistRepoInHostConfig } from "../src/index.js";

const FIRST = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });

describe("listRepoInHostConfig", () => {
  it("adds the repository, and keeps every comment", () => {
    const result = listRepoInHostConfig(FIRST, "acme/shop", ["anthropic"]);
    expect(result).toMatchObject({ ok: true, value: { added: true } });

    const text = result.ok ? result.value.text : "";
    for (const line of FIRST.split("\n").filter((line) => line.startsWith("#"))) {
      expect(text).toContain(line);
    }
    const parsed = parseHostConfig(text);
    expect(parsed.ok && parsed.value.repos).toEqual({ "acme/shop": { allowed_providers: ["anthropic"] } });
  });

  it("adds a second repository next to the first", () => {
    const once = listRepoInHostConfig(FIRST, "acme/shop", ["anthropic"]);
    const twice = once.ok ? listRepoInHostConfig(once.value.text, "acme/billing", ["anthropic"]) : once;

    const parsed = twice.ok ? parseHostConfig(twice.value.text) : twice;
    expect(parsed.ok && Object.keys(parsed.value.repos)).toEqual(["acme/shop", "acme/billing"]);
    expect(parsed.ok && hostLimitsFor(parsed.value, "acme/billing")).toMatchObject({ allowedProviders: ["anthropic"] });
  });

  it("changes nothing for a repository that is listed already, in any case", () => {
    const once = listRepoInHostConfig(FIRST, "acme/shop", ["anthropic"]);
    const text = once.ok ? once.value.text : "";
    expect(listRepoInHostConfig(text, "Acme/Shop", ["openai"])).toEqual({ ok: true, value: { text, added: false } });
  });

  it("takes a bare repos: as no repositories, and lists the first one under it", () => {
    // Emptying the list by hand leaves "repos:" with nothing under it, which YAML reads as null.
    const bare = FIRST.replace("repos: {}", "repos:");
    expect(bare).not.toEqual(FIRST);
    const parsed = parseHostConfig(bare);
    expect(parsed.ok && parsed.value.repos).toEqual({});

    const result = listRepoInHostConfig(bare, "acme/shop", ["anthropic"]);
    const listed = result.ok ? parseHostConfig(result.value.text) : result;
    expect(listed.ok && listed.value.repos).toEqual({ "acme/shop": { allowed_providers: ["anthropic"] } });
  });

  it.each([
    ["a host config that is not valid", "version: 2\n", "acme/shop"],
    ["a name that is not owner/name", FIRST, "not a repo"],
  ])("refuses %s", (_description, text, repo) => {
    expect(listRepoInHostConfig(text, repo, ["anthropic"])).toMatchObject({ ok: false });
  });
});
describe("unlistRepoInHostConfig", () => {
  const listed = (repos: readonly string[]) =>
    repos.reduce((text, repo) => {
      const result = listRepoInHostConfig(text, repo, ["anthropic"]);
      return result.ok ? result.value.text : text;
    }, FIRST);

  it("takes the repository out, in any case, and keeps every comment and the other repositories", () => {
    const text = listed(["acme/shop", "acme/billing"]);
    const result = unlistRepoInHostConfig(text, "Acme/Shop");
    expect(result).toMatchObject({ ok: true, value: { removed: true } });

    const edited = result.ok ? result.value.text : "";
    for (const line of FIRST.split("\n").filter((line) => line.startsWith("#"))) {
      expect(edited).toContain(line);
    }
    const parsed = parseHostConfig(edited);
    expect(parsed.ok && parsed.value.repos).toEqual({ "acme/billing": { allowed_providers: ["anthropic"] } });

    // A repository that is not listed: nothing changes.
    expect(unlistRepoInHostConfig(edited, "acme/shop")).toEqual({ ok: true, value: { text: edited, removed: false } });
  });

  it("leaves a valid config with no repositories when it takes out the last one", () => {
    const result = unlistRepoInHostConfig(listed(["acme/shop"]), "acme/shop");
    const parsed = result.ok ? parseHostConfig(result.value.text) : result;
    expect(parsed.ok && parsed.value.repos).toEqual({});
  });

  it.each([
    ["a host config that is not valid", "version: 2\n", "acme/shop"],
    ["a name that is not owner/name", FIRST, "not a repo"],
  ])("refuses %s", (_description, text, repo) => {
    expect(unlistRepoInHostConfig(text, repo)).toMatchObject({ ok: false });
  });
});

import { describe, expect, it } from "vitest";
import { hostLimitsFor, listRepoInHostConfig, parseHostConfig, renderHostConfig } from "../src/index.js";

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

  it.each([
    ["a host config that is not valid", "version: 2\n", "acme/shop"],
    ["a name that is not owner/name", FIRST, "not a repo"],
  ])("refuses %s", (_description, text, repo) => {
    expect(listRepoInHostConfig(text, repo, ["anthropic"])).toMatchObject({ ok: false });
  });
});
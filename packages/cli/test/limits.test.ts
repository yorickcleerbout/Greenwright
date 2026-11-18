import { listRepoInHostConfig, parseHostConfig, renderHostConfig, type HostConfig } from "@greenwright/config";
import { describe, expect, it } from "vitest";
import { repoLimits } from "../src/limits.js";

/** A host config that lists acme/shop, with spec approval as given. */
function hostWith({ specApproval = true, listed = true } = {}): HostConfig {
  const first = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }).replace(
    "spec_approval: true",
    `spec_approval: ${specApproval}`,
  );
  const listing = listed ? listRepoInHostConfig(first, "acme/shop", ["anthropic"]) : { ok: true as const, value: { text: first } };
  const parsed = listing.ok ? parseHostConfig(listing.value.text) : listing;
  if (!parsed.ok) throw new Error("the test's host config is not valid");
  return parsed.value;
}

describe("repoLimits", () => {
  it("tightens the host's limits with the repository's config", () => {
    const result = repoLimits(hostWith({ specApproval: false }), "acme/shop", "version: 1\ngates:\n  spec_approval: true\n");
    expect(result).toMatchObject({ ok: true, value: { limits: { specApproval: true, tddEnforce: "strict" }, ignored: [] } });
  });

  it("never lets the repository loosen them, and says what it ignored", () => {
    const result = repoLimits(hostWith({ specApproval: true }), "acme/shop", "version: 1\ngates:\n  spec_approval: false\n");
    expect(result).toMatchObject({
      ok: true,
      value: { limits: { specApproval: true }, ignored: [{ layer: "repo config", key: "specApproval" }] },
    });
  });

  it("uses the host's limits as they are for a config that sets nothing", () => {
    expect(repoLimits(hostWith({ specApproval: false }), "acme/shop", "version: 1\n")).toMatchObject({
      ok: true,
      value: { limits: { specApproval: false } },
    });
  });

  it.each([
    ["a repository the host does not list", hostWith({ listed: false }), "version: 1\n", "run greenwright repo add acme/shop"],
    ["a repository without a config", hostWith(), undefined, "merge the pull request"],
    ["a repository with an invalid config", hostWith(), "version: 1\ngates:\n  spec_aproval: true\n", "is not valid"],
  ])("does nothing for %s, and says why", (_description, host, text, reason) => {
    expect(repoLimits(host, "acme/shop", text)).toEqual({ ok: false, error: expect.stringContaining(reason) });
  });
});
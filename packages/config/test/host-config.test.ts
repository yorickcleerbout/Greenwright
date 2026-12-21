import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_CONCURRENT_RUNS, hostLimitsFor, maxConcurrentRuns, parseHostConfig } from "../src/index.js";

/** A complete, valid host config. Tests change one line of it at a time. */
const VALID = [
  "version: 1",
  "github:",
  "  app_id: 123456",
  "  private_key_path: ~/.greenwright/app.pem",
  "limits:",
  "  max_tokens_per_issue: 3000000",
  "  max_cost_usd_per_issue: 40",
  "  max_runtime_minutes: 90",
  "gates:",
  "  spec_approval: true",
  "tdd:",
  "  enforce: strict",
  "policy:",
  '  protected_paths: ["infra/**"]',
  "repos:",
  "  acme/shop:",
  "    allowed_providers: [anthropic, openai]",
].join("\n");

describe("parseHostConfig", () => {
  it("rejects an empty file", () => {
    expect(parseHostConfig("")).toMatchObject({ ok: false });
  });

  it("accepts a complete host config", () => {
    expect(parseHostConfig(VALID)).toEqual({
      ok: true,
      value: {
        version: 1,
        github: { app_id: 123456, private_key_path: "~/.greenwright/app.pem" },
        limits: { max_tokens_per_issue: 3_000_000, max_cost_usd_per_issue: 40, max_runtime_minutes: 90 },
        gates: { spec_approval: true },
        tdd: { enforce: "strict" },
        policy: { protected_paths: ["infra/**"] },
        repos: { "acme/shop": { allowed_providers: ["anthropic", "openai"] } },
      },
    });
  });

  describe("requires every value to be written down", () => {
    it.each([
      ["the cost limit", "  max_cost_usd_per_issue: 40\n", "limits.max_cost_usd_per_issue"],
      ["the gates section", "gates:\n  spec_approval: true\n", "gates"],
      ["the list of repos", "repos:\n  acme/shop:\n    allowed_providers: [anthropic, openai]", "repos"],
    ])("missing %s", (_description, line, path) => {
      expect(parseHostConfig(VALID.replace(line, ""))).toMatchObject({ ok: false, errors: [{ path }] });
    });
  });

  describe("rejects values the host cannot mean", () => {
    it.each([
      ["a repo that is not owner/name", "  acme/shop:", "  shop:", "repos.shop"],
      ["an unknown provider", "[anthropic, openai]", "[anthropic, mistral]", "repos.acme/shop.allowed_providers.1"],
      ["an app id that is not a number", "app_id: 123456", "app_id: my-app", "github.app_id"],
    ])("%s", (_description, find, replace, path) => {
      expect(parseHostConfig(VALID.replace(find, replace))).toMatchObject({ ok: false, errors: [{ path }] });
    });
  });
});

describe("hostLimitsFor", () => {
  const parsed = parseHostConfig(VALID);
  if (!parsed.ok) throw new Error("the VALID host config in this test file must parse");
  const config = parsed.value;

  it("gives the host's limits for a listed repository", () => {
    expect(hostLimitsFor(config, "acme/shop")).toEqual({
      maxTokensPerIssue: 3_000_000,
      maxCostUsdPerIssue: 40,
      maxRuntimeMinutes: 90,
      specApproval: true,
      tddEnforce: "strict",
      allowedProviders: ["anthropic", "openai"],
      protectedPaths: ["infra/**"],
    });
  });

  it.each(["acme/other", "", "constructor", "__proto__", "toString"])("gives nothing for a repository the host does not list: %j", (repo) => {
    expect(hostLimitsFor(config, repo)).toBeUndefined();
  });
});

describe("repository names ignore case, as on GitHub", () => {
  it("finds a listed repository whatever the case", () => {
    const parsed = parseHostConfig(VALID);
    if (!parsed.ok) throw new Error("the VALID host config in this test file must parse");
    expect(hostLimitsFor(parsed.value, "ACME/Shop")).toMatchObject({ allowedProviders: ["anthropic", "openai"] });
  });

  it("rejects a repository listed twice in different case", () => {
    const text = `${VALID}\n  ACME/shop:\n    allowed_providers: [gemini]`;
    expect(parseHostConfig(text)).toEqual({
      ok: false,
      errors: [{ path: "repos.ACME/shop", message: expect.stringContaining("listed twice") }],
    });
  });
});

describe("limits.max_concurrent_runs", () => {
  const withRuns = (value: string) => VALID.replace("  max_runtime_minutes: 90", `  max_runtime_minutes: 90\n  max_concurrent_runs: ${value}`);

  it("caps how many issues' agents run at once on this machine: 2 unless the host config says otherwise", () => {
    expect(DEFAULT_MAX_CONCURRENT_RUNS).toBe(2);
    const three = parseHostConfig(withRuns("3"));
    expect(three.ok && maxConcurrentRuns(three.value)).toBe(3);
    const unset = parseHostConfig(VALID);
    expect(unset.ok && maxConcurrentRuns(unset.value)).toBe(2);
  });

  it.each(["0", "17", "1.5", "many"])("refuses %s: from 1 to 16 at once", (value) => {
    expect(parseHostConfig(withRuns(value))).toMatchObject({ ok: false, errors: [{ path: "limits.max_concurrent_runs" }] });
  });
});

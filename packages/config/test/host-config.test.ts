import { describe, expect, it } from "vitest";
import { parseHostConfig } from "../src/index.js";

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
      ["the list of repos", 'repos:\n  acme/shop:\n    allowed_providers: [anthropic, openai]', "repos"],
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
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
});
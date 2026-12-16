import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HostConfigSchema, RepoConfigSchema } from "../src/index.js";
import { HOST_NOTES, REPO_NOTES } from "../src/config-notes.js";
import { configFields, configReference } from "../src/config-reference.js";

describe("configFields", () => {
  const repo = configFields(RepoConfigSchema);
  const host = configFields(HostConfigSchema);
  const field = (fields: ReturnType<typeof configFields>, key: string) => fields.find((entry) => entry.key === key);

  it("lists each section before its keys, in the order the schema declares them", () => {
    expect(repo.slice(0, 5)).toEqual([
      { key: "version", type: "`1`", required: true },
      { key: "budgets", type: "section", required: false },
      { key: "budgets.max_tokens_per_issue", type: "whole number above 0", required: false },
      { key: "budgets.max_cost_usd_per_issue", type: "number above 0", required: false },
      { key: "budgets.max_runtime_minutes", type: "whole number above 0", required: false },
    ]);
  });

  it("names the values a choice allows, the range of a bounded number and the length of a list", () => {
    expect(field(repo, "tdd.enforce")?.type).toBe("`off`, `advisory` or `strict`");
    expect(field(repo, "tdd.max_stub_lines")?.type).toBe("whole number from 0 to 1000");
    expect(field(repo, "tdd.test_paths")?.type).toBe("list of text (1 to 50)");
    expect(field(repo, "gates.spec_approval")?.type).toBe("true or false");
  });

  it("reaches into lists of entries, and marks what an entry must have", () => {
    expect(field(repo, "review.reviewers")?.type).toBe("list of entries (1 to 4)");
    expect(field(repo, "review.reviewers[].name")).toEqual({ key: "review.reviewers[].name", type: "text", required: true });
    expect(field(repo, "review.reviewers[].focus")?.type).toBe("list of text (1 to 8)");
  });

  it("reaches into maps, naming their keys by what they are", () => {
    expect(field(host, "models")).toEqual({ key: "models", type: "map", required: false });
    expect(field(host, "models.<model>.prices.cache_read")).toEqual({ key: "models.<model>.prices.cache_read", type: "number above 0", required: true });
    expect(field(host, "repos.<owner/name>.allowed_providers")?.type).toBe("list of `anthropic`, `openai`, `gemini` or `openai-compatible`");
    expect(field(host, "agents.builder.model")).toEqual({ key: "agents.builder.model", type: "text", required: true });
    expect(field(host, "github.app_id")?.required).toBe(true);
  });
});

describe("configReference", () => {
  const keys = (schema: Parameters<typeof configFields>[0]) =>
    configFields(schema)
      .map((field) => field.key)
      .sort();

  it("has a note for every key, and none for a key the schema does not have, each fit for one table cell", () => {
    expect(Object.keys(REPO_NOTES).sort()).toEqual(keys(RepoConfigSchema));
    expect(Object.keys(HOST_NOTES).sort()).toEqual(keys(HostConfigSchema));
    for (const note of [...Object.values(REPO_NOTES), ...Object.values(HOST_NOTES)]) {
      expect(note).not.toMatch(/[|\n]/);
    }
  });

  it("says it is generated, and renders one row per key with what it takes and its note", () => {
    const reference = configReference();
    expect(reference).toMatch(/^# Configuration reference\n/);
    expect(reference).toContain("Generated from the schemas by `pnpm docs:config`; do not edit it by hand.");
    expect(reference).toContain(`| \`tdd.enforce\` | \`off\`, \`advisory\` or \`strict\` | ${REPO_NOTES["tdd.enforce"]} |`);
    expect(reference).toContain(`| \`github.app_id\` | whole number above 0 | **Required.** ${HOST_NOTES["github.app_id"]} |`);
    expect(reference.indexOf("## Repository config")).toBeLessThan(reference.indexOf("## Host config"));
  });
});

describe("docs/config-reference.md", () => {
  it("is the reference the schemas give today: run `pnpm docs:config` after changing a schema or a note", async () => {
    const path = fileURLToPath(new URL("../../../docs/config-reference.md", import.meta.url));
    // A missing file reads as empty, so the test fails on the comparison and says what to run.
    const written = await readFile(path, "utf8").catch(() => "");
    expect(written.replace(/\r\n/g, "\n")).toBe(configReference());
  });
});

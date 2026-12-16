import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseRepoConfig } from "../src/index.js";

/** Fragments that matter to a YAML parser, glued together in random order. */
const yamlish = fc
  .array(
    fc.oneof(
      fc.string({ unit: "binary", maxLength: 8 }),
      fc.constantFrom(
        "version: 1",
        "\n",
        "  ",
        "\t",
        ": ",
        "- ",
        "[",
        "]",
        "{",
        "}",
        ",",
        "&a ",
        "*a",
        "<<: ",
        "!!binary ",
        "!!js/function ",
        "---",
        "...",
        "#",
        "? ",
        "|",
        ">",
        '"',
        "'",
        "%YAML 1.1",
        "budgets:",
        "max_tokens_per_issue: ",
        ".nan",
        ".inf",
        "-1",
        "0x10",
        "1e9",
        "~",
        "null",
      ),
    ),
    { maxLength: 40 },
  )
  .map((parts) => parts.join(""));

describe("parseRepoConfig properties", () => {
  it("never throws, whatever the file contains", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary" }), yamlish), (text) => {
        expect(() => parseRepoConfig(text)).not.toThrow();
      }),
    );
  });

  it("only ever accepts a budget that is a positive, finite number", () => {
    // Every way to write a number-like value in YAML, plus random numbers.
    const scalar = fc.oneof(
      fc.double().map(String),
      fc.integer().map(String),
      fc.constantFrom(".nan", ".NaN", ".inf", "-.inf", "1e400", "-0", "0", "0x10", "0o17", "1_000", '"12"', "~", "true", "+3"),
    );
    fc.assert(
      fc.property(scalar, (value) => {
        const result = parseRepoConfig(`version: 1\nbudgets:\n  max_cost_usd_per_issue: ${value}`);
        if (result.ok) {
          const cost = result.value.budgets?.max_cost_usd_per_issue;
          expect(cost !== undefined && Number.isFinite(cost) && cost > 0).toBe(true);
        }
      }),
    );
  });
});

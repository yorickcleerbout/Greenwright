import { describe, expect, it } from "vitest";
import { renderSpec, type Spec } from "../src/index.js";

const SPEC: Spec = {
  title: "Discount codes",
  problem: "Customers cannot use the codes from our newsletter.\n\nSupport refunds them by hand.",
  acceptanceCriteria: [
    { given: "a cart with a total of 50.00", when: "the code SAVE10 is applied", then: "the total is 45.00" },
    { given: "a cart with SAVE10 applied", when: "another code is applied", then: "the second code is refused" },
  ],
  nonGoals: ["Codes that expire."],
  constraints: ["Prices stay decimal.js values, never floats.", "Errors are RangeErrors, as in addItem."],
};

describe("renderSpec", () => {
  it("writes SPEC.md in one fixed format, criteria numbered for the planner to refer to", () => {
    expect(renderSpec(SPEC)).toBe(
      [
        "# Discount codes",
        "",
        "## Problem",
        "",
        "Customers cannot use the codes from our newsletter.",
        "",
        "Support refunds them by hand.",
        "",
        "## Acceptance criteria",
        "",
        "### AC1",
        "",
        "- **Given** a cart with a total of 50.00",
        "- **When** the code SAVE10 is applied",
        "- **Then** the total is 45.00",
        "",
        "### AC2",
        "",
        "- **Given** a cart with SAVE10 applied",
        "- **When** another code is applied",
        "- **Then** the second code is refused",
        "",
        "## Non-goals",
        "",
        "- Codes that expire.",
        "",
        "## Constraints",
        "",
        "- Prices stay decimal.js values, never floats.",
        "- Errors are RangeErrors, as in addItem.",
        "",
      ].join("\n"),
    );
  });

  it("says None for empty lists, so every SPEC.md has the same sections", () => {
    const text = renderSpec({ ...SPEC, nonGoals: [], constraints: [] });
    expect(text).toContain("## Non-goals\n\n- None.\n\n## Constraints\n\n- None.\n");
    expect(text.endsWith("- None.\n")).toBe(true);
  });
});

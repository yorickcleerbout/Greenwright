import { describe, expect, it } from "vitest";
import { readSpecComment, renderSpecComment, specText } from "../src/spec-comment.js";

const SPEC = "# Discount codes\n\n## Problem\n\nCodes do nothing.\n";
const PLAN = "# Plan\n\n## Test list\n\n1. **SAVE10** (AC1)\n";
const HASH = "3f9c2e1a7b4d".padEnd(64, "0");
const MARKER = "<!-- greenwright:v1 run=7f3a9c issue=7 step=spec -->";

describe("specText", () => {
  it("is SPEC.md followed by PLAN.md: the text the spec hash is taken over", () => {
    expect(specText(SPEC, PLAN)).toEqual({ spec: SPEC, plan: PLAN, text: SPEC + PLAN });
  });

  it("breaks HTML comment syntax with an invisible space, so no marker can be faked or hidden", () => {
    const sneaky = specText(`${SPEC}- Close ${MARKER}\n`, "# Plan\n\n- <!-- hidden -->\n- ends --!> too\n");
    expect(sneaky.text).not.toMatch(/<!--|--!?>/);
    expect(sneaky.plan).toContain("--!\u200B>");
    expect(sneaky.spec).toContain("<!\u200B--");
    expect(sneaky.plan).toContain("--\u200B>");
  });
});

describe("renderSpecComment", () => {
  it("shows the spec's hash and both files, each in a code block where nothing renders, pings or links", () => {
    const comment = renderSpecComment(SPEC, PLAN, HASH);
    expect(comment).toEqual({
      ok: true,
      value: [
        "### Greenwright: spec and plan",
        "",
        "Spec `3f9c2e1a7b4d`. The status comment says how to approve it or ask for changes.",
        "",
        "#### SPEC.md",
        "",
        "```markdown",
        `${SPEC}\`\`\``,
        "",
        "#### PLAN.md",
        "",
        "```markdown",
        `${PLAN}\`\`\``,
      ].join("\n"),
    });
  });

  it("makes each code block's fence longer than any run of backticks inside it", () => {
    const comment = renderSpecComment("# Codes\n\nType ```SAVE10``` or ````x````.\n", PLAN, HASH);
    expect(comment.ok && comment.value).toContain("#### SPEC.md\n\n`````markdown\n# Codes");
    expect(comment.ok && comment.value).toContain("#### PLAN.md\n\n```markdown\n# Plan");
  });

  it("refuses a spec and plan too long for one GitHub comment", () => {
    expect(renderSpecComment(`# Long\n\n${"x".repeat(70_000)}\n`, PLAN, HASH)).toEqual({
      ok: false,
      error: "the spec and plan are too long for one GitHub comment",
    });
  });
});

describe("readSpecComment", () => {
  it.each([
    ["a plain spec", SPEC],
    ["a spec with backticks", "# Codes\n\nType ```SAVE10``` here.\n"],
  ])("reads back exactly what was written, marker and all: %s", (_description, spec) => {
    const rendered = renderSpecComment(spec, PLAN, HASH);
    expect(readSpecComment(`${rendered.ok ? rendered.value : ""}\n\n${MARKER}`)).toEqual({ spec, plan: PLAN });
  });

  it("finds nothing in a comment that is not a spec comment", () => {
    expect(readSpecComment("### Greenwright: Picked up\n\nReading the issue.")).toBeUndefined();
  });
});

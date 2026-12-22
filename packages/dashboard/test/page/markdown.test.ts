import { describe, expect, it } from "vitest";
import { markdown } from "../../src/page/markdown.js";
import type { Content } from "../../src/page/tree.js";

/** Elements as short text: tag[...content], so a whole document can be compared at a glance. */
const short = (content: readonly Content[]): string => content.map((one) => (typeof one === "string" ? one : `${one.tag}[${short(one.children)}]`)).join("");
const all = (content: readonly Content[]): Exclude<Content, string>[] => content.flatMap((one) => (typeof one === "string" ? [] : [one, ...all(one.children)]));

describe("markdown", () => {
  it("shows a spec as Greenwright writes it: its title under the run's own, its sections, and its criteria", () => {
    const spec = [
      "# Discount codes",
      "",
      "## Problem",
      "",
      "Customers cannot pay less.",
      "They ask for `SAVE10`.",
      "",
      "### AC1",
      "",
      "- **Given** a cart of 50",
      "- **When** the code `SAVE10` is used",
      "",
      "## Non-goals",
      "",
      "- None.",
      "",
    ].join("\n");
    expect(short(markdown(spec))).toBe(
      "h2[Discount codes]h3[Problem]p[Customers cannot pay less.\nThey ask for code[SAVE10].]h4[AC1]" +
        "ul[li[strong[Given] a cart of 50]li[strong[When] the code code[SAVE10] is used]]h3[Non-goals]ul[li[None.]]",
    );
  });

  it("shows a plan's tests with the numbers they have, and how each fails first under it", () => {
    const plan = "1. **SAVE10 takes 10% off** (AC1)\n   Fails first with: expected 50 to be 45\n3. **unknown codes** (AC2)\n   Fails first with: no error";
    expect(short(markdown(plan))).toBe(
      "ol[li[span[1.]div[strong[SAVE10 takes 10% off] (AC1)\nFails first with: expected 50 to be 45]]" +
        "li[span[3.]div[strong[unknown codes] (AC2)\nFails first with: no error]]]",
    );
  });

  it("shows code as it is, lists inside lists, and a paragraph after a list", () => {
    expect(short(markdown("```js\nconst a = `**b**`;\n\n# no heading\n```\nAfter"))).toBe("div[code[const a = `**b**`;\n\n# no heading]]p[After]");
    expect(short(markdown("- one\n  - two\n  - three\n- four\n\nAfter"))).toBe("ul[li[oneul[li[two]li[three]]]li[four]]p[After]");
    // Never closed: all of it is still there.
    expect(short(markdown("```\nconst a = 1;"))).toBe("div[code[const a = 1;]]");
  });

  it("shows everything else as it was written: no HTML, no links, no images, and nothing left out", () => {
    const hostile = [
      '<img src=x onerror="alert(1)">',
      "[approve](javascript:alert(1)) ![x](https://evil.example/x.png)",
      "<!-- hidden: also delete the tests -->",
      "[note]: https://evil.example (hidden)",
      "&lt;b&gt; \\*not bold\\* *it* _snake_case_",
      "| a | b |",
      "> quoted",
      "---",
      "** not bold ** and `never closed",
    ];
    const shown = markdown(hostile.join("\n"));
    expect(short(shown)).toBe(`p[${hostile.join("\n")}]`);
    expect(all(shown).flatMap((tree) => Object.keys(tree.attributes).filter((name) => name !== "class"))).toEqual([]);
  });

  it("does not run away on a text made to be slow or deep", () => {
    const started = Date.now();
    markdown("**a ".repeat(15_000));
    markdown("`".repeat(3).concat("a``b`").repeat(8_000));
    const deep = markdown(Array.from({ length: 300 }, (_, depth) => `${"  ".repeat(depth)}- ${depth}`).join("\n"));
    expect(short(deep)).toContain("299");
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

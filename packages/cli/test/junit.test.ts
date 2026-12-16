import { describe, expect, it } from "vitest";
import { MAX_JUNIT_LENGTH, parseJUnit } from "../src/junit.js";

/** A report as Vitest writes it: suites in a <testsuites> root, one per file. */
const VITEST = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="4" failures="1" errors="1" time="0.5">
    <testsuite name="src/cart.test.ts" timestamp="2026-12-02T10:00:00" hostname="sandbox" tests="4" failures="1" errors="1" skipped="1" time="0.4">
        <testcase classname="src/cart.test.ts" name="cart &gt; adds an item" time="0.01">
        </testcase>
        <testcase classname="src/cart.test.ts" name="cart &gt; totals the prices" time="0.02">
            <failure message="expected 3 to be 4 // Object.is equality" type="AssertionError">
<![CDATA[AssertionError: expected 3 to be 4 // Object.is equality
 ❯ src/cart.test.ts:12:20 <- where it failed & why]]>
            </failure>
        </testcase>
        <testcase classname="src/cart.test.ts" name="cart &gt; applies a discount" time="0">
            <error message="discount is not a function" type="TypeError"/>
        </testcase>
        <testcase classname="src/cart.test.ts" name="cart &gt; ships abroad" time="0">
            <skipped/>
        </testcase>
        <system-out>
cart: 4 tests
        </system-out>
    </testsuite>
</testsuites>
`;

describe("parseJUnit", () => {
  it("keeps what a failure says (its type and message, cleaned, on one line, cut), never its stack", () => {
    const report = [
      "<testsuite>",
      `  <testcase name="long"><failure message="expected &#10;45\u200B ${"x".repeat(600)}" type="AssertionError">at stack.js:1</failure></testcase>`,
      '  <testcase name="no type"><failure message="expected 45"/></testcase>',
      '  <testcase name="nothing said"><failure>at stack.js:1</failure></testcase>',
      "</testsuite>",
    ].join("\n");
    const parsed = parseJUnit(report);
    const [long, noType, nothing] = parsed.ok ? parsed.value.tests : [];
    expect(long?.message?.startsWith("AssertionError: expected 45 xxx")).toBe(true);
    expect(long?.message).toHaveLength(500);
    expect(noType).toEqual({ name: "no type", outcome: "failed", message: "expected 45" });
    expect(nothing).toEqual({ name: "nothing said", outcome: "failed" });
  });

  it("reads each test's name and outcome from a report as Vitest writes it", () => {
    expect(parseJUnit(VITEST)).toEqual({
      ok: true,
      value: {
        tests: [
          { name: "src/cart.test.ts › cart > adds an item", outcome: "passed" },
          { name: "src/cart.test.ts › cart > totals the prices", outcome: "failed", message: "AssertionError: expected 3 to be 4 // Object.is equality" },
          { name: "src/cart.test.ts › cart > applies a discount", outcome: "errored", message: "TypeError: discount is not a function" },
          { name: "src/cart.test.ts › cart > ships abroad", outcome: "skipped" },
        ],
      },
    });
  });

  it("reads a single <testsuite> root, as jest-junit and Mocha write it, with every kind of character reference", () => {
    const report = [
      "<!-- written by jest-junit -->",
      '<testsuite name="jest tests" tests="2">',
      '  <testcase classname="Cart" name="says &quot;hello&quot; &amp; &#x27;bye&#39; &lt;3"/>',
      '  <testcase name="no class name"><failure>expected</failure></testcase>',
      "</testsuite>",
    ].join("\n");
    expect(parseJUnit(report)).toEqual({
      ok: true,
      value: {
        tests: [
          { name: "Cart › says \"hello\" & 'bye' <3", outcome: "passed" },
          { name: "no class name", outcome: "failed" },
        ],
      },
    });
  });

  it("finds tests in nested suites, and counts an error before a failure", () => {
    const report = '<testsuites><testsuite name="a"><testsuite name="b"><testcase name="t"><failure/><error/></testcase></testsuite></testsuite></testsuites>';
    expect(parseJUnit(report)).toEqual({ ok: true, value: { tests: [{ name: "t", outcome: "errored" }] } });
  });

  it("accepts a report without tests", () => {
    expect(parseJUnit('<?xml version="1.0"?>\n<testsuites tests="0"></testsuites>\n')).toEqual({ ok: true, value: { tests: [] } });
  });

  describe("refuses a report that is not exactly JUnit XML", () => {
    it.each([
      ["a DOCTYPE, which could define entities that expand without end", '<!DOCTYPE lolz [<!ENTITY lol "lol">]><testsuites></testsuites>', "DOCTYPE"],
      ["text that is not XML", "Tests: 3 passed", "not a JUnit report"],
      ["an empty file", "", "not a JUnit report"],
      ["another kind of document", "<html><body></body></html>", "<html>"],
      ["a tag closed by another", "<testsuites><testsuite></testsuites>", "</testsuites>"],
      ["a tag that is never closed", "<testsuites><testsuite>", "never closed"],
      ["a second root element", "<testsuites></testsuites><testsuites></testsuites>", "after the end"],
      ["an entity that is not one of XML's five", '<testsuites><testcase name="&nbsp;"/></testsuites>', "&nbsp;"],
      ["a bare ampersand", '<testsuites><testcase name="a & b"/></testsuites>', "&"],
      ["an attribute given twice", '<testsuites><testcase name="a" name="b"/></testsuites>', "twice"],
      ["a test without a name", '<testsuites><testcase classname="x"/></testsuites>', "without a name"],
      ["a comment that is never closed", "<testsuites><!-- </testsuites>", "never closed"],
    ])("%s", (_description, report, error) => {
      expect(parseJUnit(report)).toEqual({ ok: false, error: expect.stringContaining(error) });
    });

    it("a report longer than the limit, before reading any of it", () => {
      const report = `<testsuites>${" ".repeat(MAX_JUNIT_LENGTH)}</testsuites>`;
      expect(parseJUnit(report)).toEqual({ ok: false, error: `the JUnit report is larger than ${MAX_JUNIT_LENGTH} characters` });
    });
  });
});

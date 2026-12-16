import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseJUnit } from "../src/junit.js";

/** Pieces a report is made of, and pieces that break one: shuffled, they make reports that are almost right. */
const PIECES = [
  "<testsuites>",
  "</testsuites>",
  "<testsuite>",
  "</testsuite>",
  '<testcase name="t">',
  '<testcase classname="c" name="n"/>',
  "</testcase>",
  "<failure/>",
  "<error>",
  "</error>",
  "<skipped/>",
  "<![CDATA[ < & ]]>",
  "<!-- -->",
  "<!DOCTYPE x>",
  '<?xml version="1.0"?>',
  "&amp;",
  "&#0;",
  "&#x110000;",
  "&",
  "<",
  ">",
  " text ",
  '="',
];

describe("parseJUnit properties", () => {
  it("never throws, whatever the file says, and always answers ok or an error", () => {
    const almostReports = fc.array(fc.constantFrom(...PIECES), { maxLength: 30 }).map((pieces) => pieces.join(""));
    fc.assert(
      fc.property(fc.oneof(fc.string(), almostReports), (text) => {
        const result = parseJUnit(text);
        expect(typeof result.ok).toBe("boolean");
        if (result.ok) {
          for (const test of result.value.tests) {
            expect(test.name).not.toBe("");
          }
        }
      }),
      { numRuns: 3000 },
    );
  });
});

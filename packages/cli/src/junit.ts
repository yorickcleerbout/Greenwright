// Reading a JUnit XML report (ADR-0008): the name and outcome of each test.
//
// The report is written inside the sandbox by the repository's own test run,
// so it is untrusted input. This is not a general XML parser but a strict
// reader of the small part of XML that JUnit reports use: elements,
// attributes, text, comments and CDATA. Anything else is refused, above all a
// DOCTYPE, which could define entities that expand without end or point at
// files. Nothing is ever fetched or expanded beyond XML's five named
// entities and numeric character references. Never throws.

import { oneLine } from "@greenwright/agents";

/** The largest report read: far beyond a real one (a test is a few hundred bytes), and a bound on memory. */
export const MAX_JUNIT_LENGTH = 16 * 1024 * 1024;

/** The longest failure message kept, after cleaning: enough for "expected 50.00 to be 45.00", never a stack. */
const MAX_MESSAGE_LENGTH = 500;

/** The most tests read from one report. */
const MAX_TESTS = 100_000;

/** How one test ended: `failed` is an assertion (<failure>), `errored` anything else (<error>). */
export type TestOutcome = "passed" | "failed" | "errored" | "skipped";

/** One test of the report. */
export interface JUnitTest {
  /** "classname › name", or the name alone when the report gives no class name. */
  readonly name: string;
  readonly outcome: TestOutcome;
  /** For a failed or errored test, the message its <failure> or <error> gives, cleaned and on one line. */
  readonly message?: string;
}

/** The tests of a report, in the order the report lists them. */
export interface JUnitReport {
  readonly tests: readonly JUnitTest[];
}

/** The report, or why it cannot be read. */
export type JUnitOutcome = { readonly ok: true; readonly value: JUnitReport } | { readonly ok: false; readonly error: string };

// Sticky (/y) patterns, matched exactly at the reader's position.
const NAME = "[A-Za-z_][A-Za-z0-9_.:-]*";
const START_TAG = new RegExp(`<(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>`, "y");
const END_TAG = new RegExp(`</(${NAME})\\s*>`, "y");
const ATTRIBUTE = new RegExp(`\\s+(${NAME})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`, "y");
const REFERENCE = /&(?:#(\d{1,7})|#x([0-9A-Fa-f]{1,6})|([A-Za-z][A-Za-z0-9]*))?;?/g;
const NAMED: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** The test being read: its name, and what its child elements said. */
interface OpenTest {
  readonly name: string;
  failed: boolean;
  errored: boolean;
  skipped: boolean;
  /** What the first <failure> and the first <error> said, if anything. */
  failure?: string | undefined;
  error?: string | undefined;
}

/** Reads `xml` as a JUnit report. */
export function parseJUnit(xml: string): JUnitOutcome {
  if (xml.length > MAX_JUNIT_LENGTH) {
    return { ok: false, error: `the JUnit report is larger than ${MAX_JUNIT_LENGTH} characters` };
  }
  try {
    return { ok: true, value: { tests: read(xml.replace(/^\uFEFF/, "")) } };
  } catch (error) {
    if (error instanceof ReportError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

/** A problem with the report; caught in parseJUnit and never seen outside. */
class ReportError extends Error {}

function fail(message: string): never {
  throw new ReportError(message);
}

/** The tests in `xml`; throws a ReportError for anything that is not a well-formed JUnit report. */
function read(xml: string): JUnitTest[] {
  const tests: JUnitTest[] = [];
  const open: string[] = [];
  let test: OpenTest | undefined;
  let rootSeen = false;
  let at = 0;

  while (at < xml.length) {
    const next = xml.indexOf("<", at);
    const text = xml.slice(at, next === -1 ? xml.length : next);
    // Text is allowed only inside the root; around it, only white space.
    if (open.length === 0 && text.trim() !== "") {
      fail(rootSeen ? "the JUnit report has text after the end of its root element" : "the file is not a JUnit report (no XML element where one was expected)");
    }
    if (open.length > 0) {
      decode(text);
    }
    if (next === -1) {
      break;
    }
    at = next;

    if (xml.startsWith("<!--", at)) {
      at = skipPast(xml, at, "-->", "a comment");
    } else if (xml.startsWith("<![CDATA[", at)) {
      if (open.length === 0) fail("the JUnit report has a CDATA section outside its root element");
      at = skipPast(xml, at, "]]>", "a CDATA section");
    } else if (xml.startsWith("<!", at)) {
      // <!DOCTYPE and its declarations: the way to entity expansion and external files.
      fail(
        xml.startsWith("<!DOCTYPE", at)
          ? "the JUnit report has a DOCTYPE, which Greenwright does not read"
          : "the JUnit report has a declaration Greenwright does not read",
      );
    } else if (xml.startsWith("<?", at)) {
      // The XML declaration, or a processing instruction: neither says anything about tests.
      at = skipPast(xml, at, "?>", "a processing instruction");
    } else if (xml.startsWith("</", at)) {
      END_TAG.lastIndex = at;
      const end = END_TAG.exec(xml);
      if (end === null) fail("the JUnit report has a malformed end tag");
      const name = end[1] ?? "";
      const expected = open.pop();
      if (expected !== name) {
        fail(expected === undefined ? `the JUnit report has </${name}> without a start tag` : `the JUnit report closes <${expected}> with </${name}>`);
      }
      if (name === "testcase" && test !== undefined) {
        tests.push(finish(test));
        test = undefined;
      }
      at = END_TAG.lastIndex;
    } else {
      START_TAG.lastIndex = at;
      const start = START_TAG.exec(xml);
      if (start === null) {
        fail(rootSeen || open.length > 0 ? "the JUnit report has a malformed tag" : "the file is not a JUnit report (no XML element where one was expected)");
      }
      const [, name = "", attributeText = "", selfClosing] = start;
      const attributes = parseAttributes(attributeText);
      at = START_TAG.lastIndex;

      if (open.length === 0) {
        if (rootSeen) fail("the JUnit report has a second element after the end of its root element");
        if (name !== "testsuites" && name !== "testsuite")
          fail(`the file is not a JUnit report: its root element is <${name}>, not <testsuites> or <testsuite>`);
        rootSeen = true;
      }

      if (name === "testcase") {
        if (test !== undefined) fail("the JUnit report has a <testcase> inside another");
        const testName = attributes.get("name");
        if (testName === undefined || testName === "") fail("the JUnit report has a <testcase> without a name");
        if (tests.length >= MAX_TESTS) fail(`the JUnit report has more than ${MAX_TESTS} tests`);
        const className = attributes.get("classname");
        test = { name: className === undefined || className === "" ? testName : `${className} › ${testName}`, failed: false, errored: false, skipped: false };
      } else if (test !== undefined && open.at(-1) === "testcase") {
        // Only the test's own child elements say how it ended; <system-out> and the like say nothing.
        // The type and message attributes say what went wrong; the element's
        // text is the stack, which says where, and is not kept.
        if (name === "failure") {
          test.failure ??= saying(attributes);
          test.failed = true;
        }
        if (name === "error") {
          test.error ??= saying(attributes);
          test.errored = true;
        }
        if (name === "skipped") test.skipped = true;
      }

      if (selfClosing === "/") {
        if (name === "testcase" && test !== undefined) {
          tests.push(finish(test));
          test = undefined;
        }
      } else {
        open.push(name);
      }
    }
  }

  if (!rootSeen) fail("the file is not a JUnit report (it has no root element)");
  if (open.length > 0) fail(`the JUnit report ends before <${open.at(-1) ?? ""}> is closed: it is never closed`);
  return tests;
}

/** How a test ended: an error counts before a failure, since a red test must fail on an assertion alone. */
function finish(test: OpenTest): JUnitTest {
  const outcome: TestOutcome = test.errored ? "errored" : test.failed ? "failed" : test.skipped ? "skipped" : "passed";
  const message = outcome === "errored" ? test.error : outcome === "failed" ? test.failure : undefined;
  return message === undefined ? { name: test.name, outcome } : { name: test.name, outcome, message };
}

/**
 * What a <failure> or <error> says: "type: message", cleaned to plain text
 * on one line and cut, or undefined when it says nothing. It comes from the
 * repository's tests, so it is data for the builder and the reviewers, never
 * more.
 */
function saying(attributes: ReadonlyMap<string, string>): string | undefined {
  const type = oneLine(attributes.get("type") ?? "");
  const message = oneLine(attributes.get("message") ?? "");
  const text = type !== "" && message !== "" ? `${type}: ${message}` : type || message;
  return text === "" ? undefined : text.slice(0, MAX_MESSAGE_LENGTH);
}

/** The position just after `terminator`, which must follow `at`. */
function skipPast(xml: string, at: number, terminator: string, what: string): number {
  const end = xml.indexOf(terminator, at);
  if (end === -1) fail(`the JUnit report has ${what} that is never closed`);
  return end + terminator.length;
}

/** A start tag's attributes, decoded; an attribute given twice is refused. */
function parseAttributes(text: string): Map<string, string> {
  const attributes = new Map<string, string>();
  ATTRIBUTE.lastIndex = 0;
  while (ATTRIBUTE.lastIndex < text.length) {
    const match = ATTRIBUTE.exec(text);
    if (match === null) {
      // Only trailing white space is left (START_TAG allows it before > or />).
      break;
    }
    const [, name = "", doubleQuoted, singleQuoted] = match;
    if (attributes.has(name)) fail(`the JUnit report gives the attribute ${name} twice`);
    attributes.set(name, decode(doubleQuoted ?? singleQuoted ?? ""));
  }
  return attributes;
}

/** `text` with its character references replaced; refuses any other entity and a bare "&". */
function decode(text: string): string {
  return text.replace(REFERENCE, (reference, decimal: string | undefined, hex: string | undefined, named: string | undefined) => {
    if (!reference.endsWith(";") || (decimal === undefined && hex === undefined && named === undefined)) {
      fail(`the JUnit report has a bare "&" that is not a character reference`);
    }
    if (named !== undefined) {
      const character = NAMED[named];
      if (character === undefined) fail(`the JUnit report uses the entity &${named};, which is not one of XML's five`);
      return character;
    }
    const code = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number.parseInt(decimal, 10);
    // Only characters XML allows: no NUL or other control characters, no surrogates.
    const allowed =
      code === 0x9 ||
      code === 0xa ||
      code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff);
    if (!allowed) fail(`the JUnit report has a reference to a character XML does not allow (${reference})`);
    return String.fromCodePoint(code);
  });
}

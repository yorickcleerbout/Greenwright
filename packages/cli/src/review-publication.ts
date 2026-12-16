// What the reviews look like on GitHub (Section 7): a check run per
// reviewer, a check run with the build's cycle report, and one combined
// review with the findings, those on lines of the diff inline. Everything a
// model wrote is published as plain text (plainMarkdown): no mentions,
// references, links or markup. Pure: no I/O, never throws.
import { plainMarkdown, type PlannedTest, type Review, type ReviewFinding, type ReviewLens } from "@greenwright/agents";
import type { CheckRunText, PullReviewText } from "@greenwright/github";

/** A lens and the review it gave. */
export interface LensReview {
  readonly lens: ReviewLens;
  readonly review: Review;
}

/** A hunk's header: where its lines start in the head's version of the file. */
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * The lines of the head's version of a file that `patch` shows, added or
 * unchanged: the only lines GitHub accepts an inline review comment on.
 */
export function linesInPatch(patch: string): ReadonlySet<number> {
  const lines = new Set<number>();
  let next: number | undefined;
  for (const line of patch.split("\n")) {
    const hunk = HUNK.exec(line);
    if (hunk !== null) {
      next = Number(hunk[1]);
    } else if (next !== undefined && (line.startsWith("+") || line.startsWith(" "))) {
      lines.add(next);
      next += 1;
    }
    // A removed line ("-") or "\ No newline at end of file" is not in the head's version.
  }
  return lines;
}

/** A path in Markdown: as code, unless a backtick would end the code early. */
function codePath(path: string, line?: number): string {
  const place = line === undefined ? path : `${path}:${line}`;
  return place.includes("`") ? plainMarkdown(place) : `\`${place}\``;
}

/** A finding as one line of a list. */
function listed(finding: ReviewFinding): string {
  const severity = finding.severity === "blocking" ? "**blocking**" : "nit";
  return `- ${severity} ${codePath(finding.path, finding.line)}: ${plainMarkdown(finding.title)}`;
}

/**
 * The lens's check run: success when the review passes, failure when it asks
 * for changes, the summary and a list of the findings as its text, and each
 * finding as an annotation (a finding without a line goes on line 1).
 * Annotations are plain text on GitHub, so their words stay as cleaned.
 */
export function reviewCheckRun(lensReview: LensReview, headSha: string): CheckRunText {
  const { lens, review } = lensReview;
  const blocking = review.findings.filter((finding) => finding.severity === "blocking").length;
  return {
    name: `greenwright / review: ${lens.name}`,
    headSha,
    conclusion: review.verdict === "pass" ? "success" : "failure",
    title: review.verdict === "pass" ? "Passed" : `Changes requested: ${blocking} blocking ${blocking === 1 ? "finding" : "findings"}`,
    summary: [plainMarkdown(review.summary), ...(review.findings.length === 0 ? [] : ["", ...review.findings.map(listed)])].join("\n"),
    annotations: review.findings.map((finding) => ({
      path: finding.path,
      line: finding.line ?? 1,
      level: finding.severity === "blocking" ? "failure" : "notice",
      title: finding.title,
      message: finding.detail,
    })),
  };
}

/** Who found it and how serious it is, as a finding's prefix. */
function labelOf(lens: ReviewLens, finding: ReviewFinding): string {
  return `**${plainMarkdown(lens.name)}** · ${finding.severity === "blocking" ? "**blocking**" : "nit"}`;
}

/**
 * The one combined review of type "comment": every finding on a line the
 * diff shows goes inline (GitHub refuses a comment on any other line), every
 * other finding goes in the body, after each lens's verdict. Nothing to post
 * (undefined) when no reviewer found anything: the check runs say enough.
 */
export function combinedReview(
  reviews: readonly LensReview[],
  diff: readonly { readonly path: string; readonly patch?: string }[],
  pull: number,
  headSha: string,
): PullReviewText | undefined {
  if (reviews.every(({ review }) => review.findings.length === 0)) {
    return undefined;
  }
  const shown = new Map(diff.map((file) => [file.path, linesInPatch(file.patch ?? "")]));
  const comments: { path: string; line: number; body: string }[] = [];
  const elsewhere: string[] = [];
  for (const { lens, review } of reviews) {
    for (const finding of review.findings) {
      if (finding.line !== undefined && shown.get(finding.path)?.has(finding.line) === true) {
        comments.push({
          path: finding.path,
          line: finding.line,
          body: `${labelOf(lens, finding)}: ${plainMarkdown(finding.title)}\n\n${plainMarkdown(finding.detail)}`,
        });
      } else {
        elsewhere.push(`- ${labelOf(lens, finding)} ${codePath(finding.path, finding.line)}: ${plainMarkdown(finding.title)}`);
      }
    }
  }
  const verdicts = reviews.map(({ lens, review }) => {
    const blocking = review.findings.filter((finding) => finding.severity === "blocking").length;
    const said = review.verdict === "pass" ? "passed" : `changes requested (${blocking} blocking ${blocking === 1 ? "finding" : "findings"})`;
    return `- **${plainMarkdown(lens.name)}**: ${said}`;
  });
  const body = [
    "Greenwright's reviewers looked at this pull request:",
    "",
    ...verdicts,
    ...(elsewhere.length === 0 ? [] : ["", "Findings not on a line of the diff:", "", ...elsewhere]),
  ].join("\n");
  return { pull, commitId: headSha, body, comments };
}

/**
 * The build's cycle report as the "greenwright / tdd" check run: every test
 * of the approved plan, and the verifier's notes. It is published only when
 * the verifier accepted every commit, so its conclusion is success.
 */
export function tddCheckRun(headSha: string, tests: readonly PlannedTest[], notes: readonly string[]): CheckRunText {
  return {
    name: "greenwright / tdd",
    headSha,
    conclusion: "success",
    title: `${tests.length} ${tests.length === 1 ? "test" : "tests"} built test first`,
    summary: [
      "Each test of the approved plan was a red commit (its test failing on an assertion) and a green commit (every test passing), each checked by the verifier before it was pushed.",
      "",
      "### Tests",
      "",
      ...tests.map((test, index) => `${index + 1}. ${plainMarkdown(`${test.name} (${test.criterion})`)}`),
      ...(notes.length === 0 ? [] : ["", "### Notes", "", ...notes.map((note) => `- ${plainMarkdown(note)}`)]),
    ].join("\n"),
    annotations: [],
  };
}

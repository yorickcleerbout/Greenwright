// A reviewer's answer (Section 5.5): a verdict, a summary and findings, in
// exactly the shape the instructions ask for. Its texts are a model's words:
// cleaned here, and published as plain text later (Section 7).
import { z } from "zod";
import { formError, readJsonAnswer } from "./answer.js";
import { cleanText, oneLine } from "./text.js";

/** One finding: where, how serious, and what is wrong. */
export interface ReviewFinding {
  readonly path: string;
  readonly line?: number;
  readonly severity: "blocking" | "nit";
  readonly title: string;
  readonly detail: string;
}

/** A reviewer's review. */
export interface Review {
  readonly verdict: "pass" | "changes-requested";
  readonly summary: string;
  readonly findings: readonly ReviewFinding[];
}

/** The review, or why the answer was refused. The reason never repeats the model's text. */
export type ReviewAnswer = { readonly ok: true; readonly value: Review } | { readonly ok: false; readonly error: string };

/**
 * A path as a repository has it: relative, "/" between plain names, never
 * git's own files. Findings become annotations on a check run, which GitHub
 * places by path.
 */
const RepoPath = z
  .string()
  .min(1)
  .max(500)
  .refine((path) => !path.startsWith("/") && !/[\\\u0000-\u001f\u007f]/.test(path), "not a plain path")
  .refine(
    (path) => path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".." && segment.toLowerCase() !== ".git"),
    "not a plain path",
  );

/** Text the model wrote, cleaned first: what is checked is what is published. */
const text = (max: number, line = false) =>
  z
    .string()
    .transform((value) => (line ? oneLine(value) : cleanText(value).trim()))
    .pipe(z.string().min(1).max(max));

const Answer = z.strictObject({
  verdict: z.enum(["pass", "changes-requested"]),
  summary: text(2000),
  findings: z
    .array(
      z.strictObject({
        path: RepoPath,
        line: z.number().int().min(1).max(1_000_000).optional(),
        severity: z.enum(["blocking", "nit"]),
        title: text(120, true),
        detail: text(1000),
      }),
    )
    .max(20),
});

/** Reads a reviewer's answer. Never throws. */
export function parseReviewAnswer(response: unknown): ReviewAnswer {
  const answer = readJsonAnswer(response);
  if (!answer.ok) {
    return answer;
  }
  const parsed = Answer.safeParse(answer.value);
  if (!parsed.success) {
    return { ok: false, error: formError(parsed.error) };
  }
  const { verdict, summary, findings } = parsed.data;
  // The verdict is not taken on its own: it must agree with the findings, so a
  // review can neither pass with a blocking finding nor block without one.
  const blocking = findings.some((finding) => finding.severity === "blocking");
  if (verdict === "pass" && blocking) {
    return { ok: false, error: 'the review\'s verdict is "pass", but it has a blocking finding' };
  }
  if (verdict === "changes-requested" && !blocking) {
    return { ok: false, error: 'the review\'s verdict is "changes-requested", but none of its findings is blocking' };
  }
  return {
    ok: true,
    value: {
      verdict,
      summary,
      findings: findings.map((finding) => ({
        path: finding.path,
        ...(finding.line === undefined ? {} : { line: finding.line }),
        severity: finding.severity,
        title: finding.title,
        detail: finding.detail,
      })),
    },
  };
}

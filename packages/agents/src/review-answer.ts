// A reviewer's answer (Section 5.5): a verdict, a summary and findings, in
// exactly the shape the instructions ask for. Its texts are a model's words:
// cleaned here, and published as plain text later (Section 7).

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

export function parseReviewAnswer(response: unknown): ReviewAnswer {
  return { ok: false, error: "not implemented" };
}

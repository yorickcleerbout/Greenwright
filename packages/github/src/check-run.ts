// Check runs (Section 7.1, ADR-0004): each reviewer's verdict, and the
// verifier's cycle report, as a completed check run on the pull request's
// head commit. Rulesets can require them with the Greenwright App as their
// only source, so nothing else can satisfy them.
import { z } from "zod";
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The permission publishing a check run needs, and no more. */
export const CHECK_PERMISSIONS = { checks: "write" } as const;

/** One annotation: a place in a file, and what is said there. */
export interface CheckAnnotation {
  readonly path: string;
  readonly line: number;
  readonly level: "failure" | "warning" | "notice";
  readonly title: string;
  readonly message: string;
}

/** A completed check run. */
export interface CheckRunText {
  readonly name: string;
  readonly headSha: string;
  readonly conclusion: "success" | "failure" | "neutral";
  readonly title: string;
  /** Markdown. */
  readonly summary: string;
  readonly annotations: readonly CheckAnnotation[];
}

/** GitHub takes at most 50 annotations per request; more go in further updates of the same run. */
const ANNOTATIONS_PER_REQUEST = 50;

const Created = z.object({ id: z.number().int().positive(), html_url: z.string() });

/**
 * Publishes `check` as a completed check run. The token needs
 * CHECK_PERMISSIONS. A newer run with the same name on the same commit is
 * the one GitHub shows and rulesets use, so publishing again (a retry, a
 * re-review) needs no clean-up. Never throws.
 */
export async function publishCheckRun(
  token: string,
  repo: RepoRef,
  check: CheckRunText,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly id: number; readonly url: string }>> {
  const root = `/repos/${repo.owner}/${repo.name}`;
  const output = (annotations: readonly CheckAnnotation[]) => ({
    title: check.title,
    summary: check.summary,
    annotations: annotations.map((annotation) => ({
      path: annotation.path,
      start_line: annotation.line,
      end_line: annotation.line,
      annotation_level: annotation.level,
      title: annotation.title,
      message: annotation.message,
    })),
  });
  const batches: (readonly CheckAnnotation[])[] = [];
  for (let start = 0; start < check.annotations.length || start === 0; start += ANNOTATIONS_PER_REQUEST) {
    batches.push(check.annotations.slice(start, start + ANNOTATIONS_PER_REQUEST));
  }

  const created = await callGitHub(fetchImpl, {
    method: "POST",
    path: `${root}/check-runs`,
    token,
    body: { name: check.name, head_sha: check.headSha, status: "completed", conclusion: check.conclusion, output: output(batches[0] ?? []) },
  });
  if (!created.ok) {
    return created;
  }
  const run = created.value.status === 201 ? Created.safeParse(created.value.body) : undefined;
  if (run === undefined || !run.success) {
    return { ok: false, error: `GitHub refused the check run ${check.name} (HTTP ${created.value.status})` };
  }
  for (const batch of batches.slice(1)) {
    const updated = await callGitHub(fetchImpl, { method: "PATCH", path: `${root}/check-runs/${run.data.id}`, token, body: { output: output(batch) } });
    if (!updated.ok) {
      return updated;
    }
    if (updated.value.status !== 200) {
      return { ok: false, error: `GitHub refused the annotations of the check run ${check.name} (HTTP ${updated.value.status})` };
    }
  }
  return { ok: true, value: { id: run.data.id, url: run.data.html_url } };
}

/** A blocking finding, as a reviewer's check run holds it. */
export interface PublishedFinding {
  readonly reviewer: string;
  readonly path: string;
  readonly line: number;
  readonly title: string;
  readonly detail: string;
}

const REVIEW_PREFIX = "greenwright / review: ";
const CheckRuns = z.object({
  check_runs: z.array(
    z.object({ id: z.number().int().positive(), name: z.string(), conclusion: z.string().nullable(), app: z.object({ slug: z.string() }).nullable() }),
  ),
});
const Annotations = z.array(
  z.object({ path: z.string(), start_line: z.number().int(), annotation_level: z.string(), title: z.string().nullable(), message: z.string() }),
);

/**
 * The blocking findings on `headSha`: the failure-level annotations of the
 * failing "greenwright / review: <name>" check runs that this App (`appSlug`)
 * published, the newest of each name. A check run of the same name from any
 * other app is ignored: anyone who can run CI could publish one. These are
 * the structured findings a review fix works from (Section 7.3), never the
 * text of a comment. The token needs checks: read. Never throws.
 */
export async function readReviewFindings(
  token: string,
  repo: RepoRef,
  headSha: string,
  appSlug: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<readonly PublishedFinding[]>> {
  const root = `/repos/${repo.owner}/${repo.name}`;
  const listed = await callGitHub(fetchImpl, {
    method: "GET",
    path: `${root}/commits/${headSha}/check-runs`,
    token,
    query: { filter: "latest", per_page: "100" },
  });
  if (!listed.ok) {
    return listed;
  }
  const runs = listed.value.status === 200 ? CheckRuns.safeParse(listed.value.body) : undefined;
  if (runs === undefined || !runs.success) {
    return { ok: false, error: `cannot list the check runs on ${headSha.slice(0, 7)} (HTTP ${listed.value.status})` };
  }
  const findings: PublishedFinding[] = [];
  for (const run of runs.data.check_runs) {
    if (!run.name.startsWith(REVIEW_PREFIX) || run.app?.slug !== appSlug || run.conclusion !== "failure") {
      continue;
    }
    const read = await callGitHub(fetchImpl, { method: "GET", path: `${root}/check-runs/${run.id}/annotations`, token, query: { per_page: "100" } });
    if (!read.ok) {
      return read;
    }
    const annotations = read.value.status === 200 ? Annotations.safeParse(read.value.body) : undefined;
    if (annotations === undefined || !annotations.success) {
      return { ok: false, error: `cannot read the findings of ${run.name} (HTTP ${read.value.status})` };
    }
    for (const annotation of annotations.data) {
      if (annotation.annotation_level === "failure") {
        findings.push({
          reviewer: run.name.slice(REVIEW_PREFIX.length),
          path: annotation.path,
          line: annotation.start_line,
          title: annotation.title ?? "",
          detail: annotation.message,
        });
      }
    }
  }
  return { ok: true, value: findings };
}

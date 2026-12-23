// Merging the issue's pull request because a person asked for it on the
// dashboard (ADR-0025): how it stands on GitHub, read just before, and the
// merge itself, of the one commit that person was shown. GitHub refuses
// when the head is another by then, and when its rules are not met.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { readBranchRules, type BranchRules } from "./branch-rules.js";
import { findIssuePull, githubSays } from "./pull-request.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** How the commits come onto the base branch. */
export type MergeMethod = "merge" | "rebase" | "squash";

/**
 * What reading the facts and merging need: GitHub merges with contents:
 * write, and only shows a repository's merge settings to a token that has it.
 */
export const MERGE_PERMISSIONS = { contents: "write", pull_requests: "read", checks: "read" } as const;

/** One check on the pull request's head, the newest of its name and App. */
export interface PullCheck {
  readonly name: string;
  readonly state: "passed" | "failed" | "running";
  /** Whether Greenwright's own App published it: anyone who can run CI can use its name. */
  readonly own: boolean;
}

/** How the issue's open pull request stands on GitHub. */
export interface MergeFacts {
  readonly pull: number;
  readonly headSha: string;
  /** The branch it merges into, and the repository's default branch. */
  readonly base: string;
  readonly defaultBranch: string;
  readonly draft: boolean;
  readonly commits: number;
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
  /** Whether it merges without conflicts; undefined while GitHub works that out. */
  readonly mergeable: boolean | undefined;
  /** GitHub's own word for it: clean, blocked, behind, dirty, unstable, … */
  readonly mergeState: string;
  readonly checks: readonly PullCheck[];
  /** Whether there are more checks than were read. */
  readonly moreChecks: boolean;
  readonly rules: BranchRules;
  /** The methods the repository and the branch's rules allow, the one that keeps the commits as they are first. */
  readonly methods: readonly MergeMethod[];
}

/** What both need: fetch, and a way to wait while GitHub works. */
export interface MergeDeps {
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
}

/** How often a pull request is read again while GitHub works out whether it conflicts, and how long apart. */
const MERGEABLE_READS = { again: 2, waitMs: 1_500 } as const;

const Pull = z.object({
  draft: z.boolean().optional(),
  merged: z.boolean().optional(),
  head: z.object({ sha: z.string().regex(/^[0-9a-f]{40,64}$/) }),
  base: z.object({ ref: z.string().min(1) }),
  commits: z.number().int().nonnegative(),
  changed_files: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  mergeable: z.boolean().nullable(),
  mergeable_state: z.string(),
});
const Repository = z.object({
  default_branch: z.string().min(1),
  allow_merge_commit: z.boolean().optional(),
  allow_rebase_merge: z.boolean().optional(),
  allow_squash_merge: z.boolean().optional(),
});
const CheckRuns = z.object({
  total_count: z.number().int().nonnegative(),
  check_runs: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable(), app: z.object({ slug: z.string() }).nullable() })),
});
/** The conclusions that GitHub itself lets a required check pass with. */
const PASSED = new Set(["success", "neutral", "skipped"]);

/** How the open pull request of `issue` stands, or undefined when it has none. `appSlug` is Greenwright's own App. Never throws. */
export async function readMergeFacts(token: string, repo: RepoRef, issue: number, appSlug: string, deps: MergeDeps): Promise<Result<MergeFacts | undefined>> {
  const root = `/repos/${repo.owner}/${repo.name}`;
  const get = async <T>(what: string, path: string, schema: z.ZodType<T>, query: Readonly<Record<string, string>> = {}): Promise<Result<T>> => {
    const answer = await callGitHub(deps.fetch, { method: "GET", path, token, query });
    if (!answer.ok) return answer;
    const read = answer.value.status === 200 ? schema.safeParse(answer.value.body) : undefined;
    return read?.success === true ? { ok: true, value: read.data } : { ok: false, error: `GitHub answered ${what} with HTTP ${answer.value.status}` };
  };

  const found = await findIssuePull(token, repo, issue, deps.fetch);
  if (!found.ok || found.value === undefined) {
    return found.ok ? { ok: true, value: undefined } : found;
  }
  const { number } = found.value;
  const readPull = () => get(`the pull request #${number}`, `${root}/pulls/${number}`, Pull);
  let pull = await readPull();
  // Asking is what makes GitHub work it out, which takes it a moment.
  for (let again = 0; again < MERGEABLE_READS.again && pull.ok && pull.value.mergeable === null; again += 1) {
    await deps.sleep(MERGEABLE_READS.waitMs);
    pull = await readPull();
  }
  if (!pull.ok) return pull;
  const { head, base, mergeable } = pull.value;

  const [repository, checks, rules] = await Promise.all([
    get("the repository", root, Repository),
    get(`the checks on ${head.sha.slice(0, 7)}`, `${root}/commits/${head.sha}/check-runs`, CheckRuns, { filter: "latest", per_page: "100" }),
    readBranchRules(token, repo, base.ref, deps.fetch),
  ]);
  if (!repository.ok) return repository;
  if (!checks.ok) return checks;
  if (!rules.ok) return rules;

  return {
    ok: true,
    value: {
      pull: number,
      headSha: head.sha,
      base: base.ref,
      defaultBranch: repository.value.default_branch,
      draft: pull.value.draft === true,
      commits: pull.value.commits,
      files: pull.value.changed_files,
      additions: pull.value.additions,
      deletions: pull.value.deletions,
      mergeable: mergeable ?? undefined,
      mergeState: pull.value.mergeable_state,
      checks: checks.value.check_runs.map(({ name, status, conclusion, app }) => ({
        name,
        state: status !== "completed" ? "running" : PASSED.has(conclusion ?? "") ? "passed" : "failed",
        own: app?.slug === appSlug,
      })),
      moreChecks: checks.value.total_count > checks.value.check_runs.length,
      rules: rules.value,
      methods: methodsOf(repository.value, rules.value),
    },
  };
}

/** The methods both the repository's settings and the branch's rules allow; a merge commit and a rebase keep the red and green commits. */
function methodsOf(settings: z.infer<typeof Repository>, rules: BranchRules): MergeMethod[] {
  const allowed: Readonly<Record<MergeMethod, boolean>> = {
    // GitHub leaves its settings out for a token that may not see them: a merge commit is its own default.
    merge: settings.allow_merge_commit ?? true,
    rebase: settings.allow_rebase_merge ?? false,
    squash: settings.allow_squash_merge ?? false,
  };
  return (["merge", "rebase", "squash"] as const).filter((method) => allowed[method] && rules.methods?.includes(method) !== false);
}

/** Merges pull request `pull.number` when its head is still `pull.headSha`; why not, otherwise. Never throws. */
export async function mergePull(
  token: string,
  repo: RepoRef,
  pull: { readonly number: number; readonly headSha: string; readonly method: MergeMethod },
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly merged: true }>> {
  const path = `/repos/${repo.owner}/${repo.name}/pulls/${pull.number}`;
  const answer = await callGitHub(fetchImpl, { method: "PUT", path: `${path}/merge`, token, body: { sha: pull.headSha, merge_method: pull.method } });
  if (answer.ok && answer.value.status === 200) {
    return { ok: true, value: { merged: true } };
  }
  // An answer that was lost, or a request sent again after one, does not mean it was not merged.
  const after = await callGitHub(fetchImpl, { method: "GET", path, token });
  const now = after.ok && after.value.status === 200 ? Pull.safeParse(after.value.body) : undefined;
  if (now?.success === true && now.data.merged === true && now.data.head.sha === pull.headSha) {
    return { ok: true, value: { merged: true } };
  }
  const status = answer.ok ? answer.value.status : undefined;
  if (now?.success !== true && (status === undefined || status >= 500)) {
    const why = answer.ok ? `HTTP ${status}` : answer.error;
    return { ok: false, error: `it is not known whether GitHub merged it (${why}): look at the pull request before you try again` };
  }
  if (status === 409) {
    return { ok: false, error: "the pull request has changed since this page showed it: look at it again first" };
  }
  if (!answer.ok) {
    return { ok: false, error: `it was not merged: ${answer.error}` };
  }
  const said = githubSays(answer.value.body);
  return { ok: false, error: `GitHub refused to merge it (HTTP ${status}${said === undefined ? "" : `: ${said}`})` };
}

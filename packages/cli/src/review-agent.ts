// The real review agent (Sections 5.5 and 7): reviews the issue's pull
// request through each configured lens, and publishes what they found.
//
// It reviews only a build of the approved spec: the issue's branch must be
// the spec's base with only that build's commits on top, read back through
// the API and written into a clone of the base (ADR-0002). Each lens is a
// reviewer in its own read-only sandbox; each gets a check run on the head,
// and the findings go in one combined review on the pull request. Any
// problem throws: the run fails with the reason.
import type { ReviewInput } from "@greenwright/agents";
import { DEFAULT_REVIEWERS } from "@greenwright/config";
import type { AgentIssue, Agents, ReviewVerdict } from "@greenwright/core";
import type { CheckRunText, CommittedFile, IssueBranch, PullReviewText } from "@greenwright/github";
import { stoppable, type RunProcess, type Runtime } from "@greenwright/sandbox";
import { readApprovedSpec, valueOf, writeBranchFiles } from "./approved-build.js";
import { readConfig } from "./baseline-agent.js";
import { lastPushedStep } from "./resume.js";
import { combinedReview, reviewCheckRun, type LensReview } from "./review-publication.js";
import { reviewWithLens } from "./reviewer.js";
import { stageOutput, type StageDeps } from "./stage-output.js";
import { prepareWorkspace, type WorkspaceDeps } from "./workspace.js";

type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** What the review agent needs: the sandboxes, the reviewer's model, and what it reads and writes on GitHub. */
export interface ReviewAgentDeps extends StageDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  readonly home: string;
  readonly image: string;
  /** The model the host config gives the reviewer. */
  readonly model: string;
  readonly readToken: () => Promise<Result<string>>;
  readonly readSpecComment: (number: number) => Promise<Result<string | undefined>>;
  readonly readBranch: (number: number, base: string) => Promise<Result<IssueBranch | undefined>>;
  readonly readFiles: (commit: string, paths: readonly string[]) => Promise<Result<readonly CommittedFile[]>>;
  readonly findPull: (number: number) => Promise<Result<{ readonly number: number; readonly url: string } | undefined>>;
  readonly publishCheck: (check: CheckRunText) => Promise<Result<unknown>>;
  readonly postReview: (review: PullReviewText) => Promise<Result<unknown>>;
  readonly workspace?: Pick<WorkspaceDeps, "remoteUrl" | "protocols" | "randomId">;
}

/** The review agent. */
export function createReviewAgent(deps: ReviewAgentDeps): Agents["review"] {
  return async (issue: AgentIssue, specHash: string): Promise<ReviewVerdict> => {
    const { say, onOutput } = stageOutput(deps, issue.number, "review");
    const access = issue.run;
    if (access === undefined) {
      throw new Error("the review agent needs a model run, and none was opened");
    }
    const { files, tests, base } = await readApprovedSpec(deps.readSpecComment, issue.number, specHash);

    // Only a build of this spec, as the build agent pushes it, is reviewed.
    const run = specHash.slice(0, 12);
    const branch = valueOf(await deps.readBranch(issue.number, base));
    const built =
      branch !== undefined &&
      branch.ahead &&
      branch.complete &&
      lastPushedStep(
        branch.commits.map((commit) => commit.message),
        run,
        tests.length,
      ) !== undefined;
    if (branch === undefined || !built) {
      throw new Error(`there is no build of spec ${run} on greenwright/issue-${issue.number} to review`);
    }

    const token = valueOf(await deps.readToken());
    const workspace = valueOf(
      await prepareWorkspace(
        { run: stoppable(deps.run, issue.signal), home: deps.home, ...deps.workspace },
        { repo: issue.repo, number: issue.number, token, commit: base },
      ),
    );
    try {
      await writeBranchFiles(deps.readFiles, workspace.workspace, branch);
      // The reviewers the repository names, from its config at the base (a protected path, so the build cannot change it).
      const config = valueOf(await readConfig(workspace.workspace));
      const lenses = config?.review?.reviewers ?? DEFAULT_REVIEWERS;
      const sandbox = { run: stoppable(deps.run, issue.signal), runtime: deps.runtime, image: deps.image, onOutput };

      const reviews: LensReview[] = [];
      for (const lens of lenses) {
        say(`${lens.name} reviewer reading ${branch.head.slice(0, 7)}`);
        const input: ReviewInput = { spec: files.spec, plan: files.plan, lens, files: branch.diff, notes: [] };
        const reviewed = valueOf(await reviewWithLens(sandbox, workspace.workspace, access, input, deps.model));
        issue.signal?.throwIfAborted();
        reviews.push({ lens, review: reviewed.review });
        valueOf(await deps.publishCheck(reviewCheckRun({ lens, review: reviewed.review }, branch.head)));
        say(`${lens.name}: ${reviewed.review.verdict === "pass" ? "passed" : "changes requested"}`);
      }

      // The findings, in one review on the pull request, when there is one to post on.
      const pull = valueOf(await deps.findPull(issue.number));
      const combined = pull === undefined ? undefined : combinedReview(reviews, branch.diff, pull.number, branch.head);
      if (combined !== undefined) {
        issue.signal?.throwIfAborted();
        valueOf(await deps.postReview(combined));
      }
      return reviews.every(({ review }) => review.verdict === "pass") ? "passed" : "changes-requested";
    } finally {
      await workspace.remove();
    }
  };
}

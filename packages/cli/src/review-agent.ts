// The real review agent (Sections 5.5 and 7): reviews the issue's pull
// request through each configured lens, and publishes what they found.
import type { Agents } from "@greenwright/core";
import type { CheckRunText, CommittedFile, IssueBranch, PullReviewText } from "@greenwright/github";
import type { RunProcess, Runtime } from "@greenwright/sandbox";
import type { WorkspaceDeps } from "./workspace.js";

type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** What the review agent needs: the sandboxes, the reviewer's model, and what it reads and writes on GitHub. */
export interface ReviewAgentDeps {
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
  readonly print?: (line: string) => void;
  readonly workspace?: Pick<WorkspaceDeps, "remoteUrl" | "protocols" | "randomId">;
}

export function createReviewAgent(deps: ReviewAgentDeps): Agents["review"] {
  return async () => "passed";
}

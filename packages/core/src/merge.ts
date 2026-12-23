// What the dashboard shows of a pull request that waits to be merged
// (ADR-0025): read from GitHub, and judged by Greenwright.

export interface MergeView {
  readonly pull: number;
  /** The commit it would merge: a merge names it, so nobody merges what they did not see. */
  readonly headSha: string;
  /** The branch it goes to. */
  readonly base: string;
  readonly commits: number;
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
  readonly checks: readonly { readonly name: string; readonly state: "passed" | "failed" | "running" }[];
  /** How it is merged; absent when no way is allowed. */
  readonly method?: "merge" | "rebase" | "squash";
  /** Why it cannot be merged from here now; absent when it can. */
  readonly problem?: string;
}

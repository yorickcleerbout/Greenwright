// What the dashboard shows (ADR-0024), read from the store anew for every
// request: what waits for a person, what is being worked on, what happened
// lately, and the totals. Numbers and names only; the page builds its links
// from them. Titles and reasons in it are other people's text, which the page
// only ever shows as text.
import type { IssueState, StateChange, Store, Usage } from "@greenwright/core";
import type { DashboardSource } from "./server.js";

/** The most finished, failed and blocked runs the overview lists, newest first. */
export const RECENT = 50;

/** A repository `start` serves, or tries to. */
export interface RepoView {
  /** "owner/name", as the host config spells it. */
  readonly name: string;
  readonly watching: boolean;
  /** Why it is not watched yet. */
  readonly problem?: string;
}

/** An issue as the overview lists it. */
export interface IssueView {
  readonly repo: string;
  readonly number: number;
  readonly title?: string;
  readonly state: IssueState;
  /** When it came into this state, in milliseconds since 1970, as every time here. */
  readonly sinceMs: number;
  /** Whether its agents work right now; otherwise a running issue waits for its turn. */
  readonly working: boolean;
  readonly pull?: number;
  readonly pickedUpAtMs?: number;
  readonly finishedAtMs?: number;
  readonly usage: Usage;
}

export interface Overview {
  /** This machine's name. */
  readonly host: string;
  readonly nowMs: number;
  readonly repos: readonly RepoView[];
  /** What waits for a person: a spec to approve, a pull request to merge, questions to answer. Longest first. */
  readonly waiting: readonly IssueView[];
  /** What the agents work on, or will once they have a free slot. */
  readonly running: readonly IssueView[];
  /** Merged, declined, cancelled, failed and blocked runs, newest first, at most RECENT. */
  readonly recent: readonly IssueView[];
  readonly totals: {
    /** What the AI models used since the first of this month, by this machine's clock. */
    readonly month: Usage & { readonly sinceMs: number };
    /** How many runs were merged with a known start, and the median time from picked up to merged. */
    readonly merged: number;
    readonly medianTimeToMergeMs?: number;
  };
}

export interface DashboardSourceOptions {
  readonly store: Store;
  readonly host: string;
  readonly repos: () => readonly RepoView[];
  /** The clock; the real one unless given. */
  readonly now?: () => number;
}

/** An issue with its history, oldest change first. */
export type IssueDetailsView = IssueView & { readonly history: readonly StateChange[] };

export function createDashboardSource(_options: DashboardSourceOptions): DashboardSource {
  const notYet = () => ({ ok: false as const, error: "not implemented" });
  return { overview: notYet, issue: notYet };
}

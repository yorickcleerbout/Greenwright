// What the dashboard shows (ADR-0024), read from the store anew for every
// request: what waits for a person, what is being worked on, what happened
// lately, and the totals. Numbers and names only; the page builds its links
// from them. Titles and reasons in it are other people's text, which the page
// only ever shows as text.
import type { IssueState, MergeView, OutputPart, SpecText, StateChange, Store, StoreResult, StoredIssue, Usage } from "@greenwright/core";
import type { DashboardSource } from "./server.js";

/** The most finished runs the overview lists, newest first. */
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
  /** The last thing its agent said or did, while its agents work. */
  readonly latest?: string;
}

/** One of Greenwright's agents, as its file defines it and the host config runs it. */
export interface AgentView {
  /** Its file's name, such as "spec-writer". */
  readonly name: string;
  readonly description: string;
  /** What every run of it starts with, as written: Markdown. */
  readonly instructions: string;
  /** The most tokens of one answer. */
  readonly maxTokens: number;
  /** For one that reads the repository: how many turns a run may take, and how many characters it may read. */
  readonly maxTurns?: number;
  readonly readBudget?: number;
  /** The model the host config gives it, and who serves it; absent while it has none. */
  readonly model?: { readonly name: string; readonly provider: string };
}

/** An issue that carries the label and that no run was started for yet. */
export interface ReadyIssue {
  readonly repo: string;
  readonly number: number;
  readonly title: string;
}

export interface Overview {
  /** This machine's name. */
  readonly host: string;
  readonly nowMs: number;
  readonly repos: readonly RepoView[];
  /** Labelled issues Greenwright has not picked up yet, in the order it will. */
  readonly ready: readonly ReadyIssue[];
  /** What waits for a person: a spec to approve, a pull request to merge, questions to answer. Longest first. */
  readonly waiting: readonly IssueView[];
  /** What the agents work on, or will once they have a free slot. */
  readonly running: readonly IssueView[];
  /** Failed and blocked runs: every one, since each needs a person. Longest first. */
  readonly stuck: readonly IssueView[];
  /** Merged, declined and cancelled runs, newest first, at most RECENT. */
  readonly recent: readonly IssueView[];
  /** How many issues' agents work right now, and how many may at once. */
  readonly agents: { readonly working: number; readonly max: number };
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
  readonly agents: () => Overview["agents"];
  /** Greenwright's agents, in the order they work; none unless given. */
  readonly definitions?: () => readonly AgentView[];
  /** The labelled issues that wait to be picked up; none unless given. */
  readonly ready?: () => readonly ReadyIssue[];
  /** What the runs say while they work; none unless given. */
  readonly output?: {
    read(repo: string, number: number, after: number): OutputPart;
    latest(repo: string, number: number): string | undefined;
  };
  /** Reads an issue's spec from GitHub; none is shown unless given. */
  readonly spec?: (repo: string, number: number) => Promise<StoreResult<SpecText | undefined>>;
  /** Reads from GitHub how an issue's pull request stands; none is shown unless given. */
  readonly merge?: (repo: string, number: number) => Promise<StoreResult<MergeView | undefined>>;
  /** Carries out what a person asked for an issue's run; nothing can be asked unless given. */
  readonly act?: DashboardSource["act"];
  /** The clock; the real one unless given. */
  readonly now?: () => number;
}

/** An issue with its history, oldest change first. */
export type IssueDetailsView = IssueView & { readonly history: readonly StateChange[] };

/** Where each state belongs on the overview; the type makes the compiler check none is missing. */
const PLACE: Readonly<Record<IssueState["kind"], "waiting" | "running" | "stuck" | "recent">> = {
  "needs-info": "waiting",
  "awaiting-spec-approval": "waiting",
  "awaiting-pr-approval": "waiting",
  intake: "running",
  baseline: "running",
  "spec-and-plan": "running",
  build: "running",
  review: "running",
  blocked: "stuck",
  failed: "stuck",
  merged: "recent",
  declined: "recent",
  cancelled: "recent",
};

const notListed = (repo: string) => ({ ok: false as const, error: `${repo} is not in this machine's host config` });
const NOTHING_SAID: OutputPart = { lines: [], last: 0 };

export function createDashboardSource(options: DashboardSourceOptions): DashboardSource {
  const { store, host } = options;
  const now = options.now ?? Date.now;

  /** Repositories by their name in lower case, as the store keeps it. */
  const listed = () => new Map(options.repos().map((repo) => [repo.name.toLowerCase(), repo.name]));

  const viewOf = (issue: StoredIssue, names: ReadonlyMap<string, string>): IssueView => {
    // The step that runs an agent holds the issue's lease for as long as it takes.
    const working = issue.lease !== undefined && PLACE[issue.state.kind] === "running";
    const latest = working ? options.output?.latest(issue.repo, issue.number) : undefined;
    return {
      repo: names.get(issue.repo) ?? issue.repo,
      number: issue.number,
      ...(issue.title === undefined ? {} : { title: issue.title }),
      state: issue.state,
      sinceMs: issue.updatedAtMs,
      working,
      ...(issue.pull === undefined ? {} : { pull: issue.pull }),
      ...(issue.pickedUpAtMs === undefined ? {} : { pickedUpAtMs: issue.pickedUpAtMs }),
      ...(issue.finishedAtMs === undefined ? {} : { finishedAtMs: issue.finishedAtMs }),
      usage: issue.usage,
      ...(latest === undefined ? {} : { latest }),
    };
  };

  return {
    overview() {
      const nowMs = now();
      const today = new Date(nowMs);
      const sinceMs = new Date(today.getFullYear(), today.getMonth(), 1).getTime();
      const issues = store.list();
      if (!issues.ok) {
        return issues;
      }
      const month = store.spentSince(sinceMs);
      if (!month.ok) {
        return month;
      }
      const names = listed();
      const at = (place: "waiting" | "running" | "stuck" | "recent") => issues.value.filter((issue) => PLACE[issue.state.kind] === place);
      // What a person could act on only counts while its repository is
      // served here; what happened, happened.
      const here = (issue: StoredIssue) => names.has(issue.repo);
      const oldestFirst = (a: StoredIssue, b: StoredIssue) => a.updatedAtMs - b.updatedAtMs;
      const show = (found: readonly StoredIssue[]) => found.map((issue) => viewOf(issue, names));

      const times = issues.value
        .flatMap(({ state, pickedUpAtMs, finishedAtMs }) =>
          state.kind === "merged" && pickedUpAtMs !== undefined && finishedAtMs !== undefined ? [finishedAtMs - pickedUpAtMs] : [],
        )
        .sort((a, b) => a - b);
      const median = medianOf(times);
      const overview: Overview = {
        host,
        nowMs,
        repos: options.repos(),
        ready: options.ready?.() ?? [],
        waiting: show(at("waiting").filter(here).sort(oldestFirst)),
        running: show(at("running").filter(here).sort(oldestFirst)),
        recent: show(
          at("recent")
            .sort((a, b) => oldestFirst(b, a))
            .slice(0, RECENT),
        ),
        stuck: show(at("stuck").filter(here).sort(oldestFirst)),
        agents: options.agents(),
        totals: { month: { sinceMs, ...month.value }, merged: times.length, ...(median === undefined ? {} : { medianTimeToMergeMs: median }) },
      };
      return { ok: true, value: overview };
    },

    agents: () => ({ ok: true, value: options.definitions?.() ?? [] }),

    async spec(repo, number) {
      const name = listed().get(repo.toLowerCase());
      return name === undefined ? notListed(repo) : ((await options.spec?.(name, number)) ?? { ok: true, value: undefined });
    },

    async merge(repo, number) {
      const name = listed().get(repo.toLowerCase());
      return name === undefined ? notListed(repo) : ((await options.merge?.(name, number)) ?? { ok: true, value: undefined });
    },

    act(repo, number, action) {
      const name = listed().get(repo.toLowerCase());
      if (name === undefined) {
        return notListed(repo);
      }
      return options.act?.(name, number, action) ?? { ok: false, error: "nothing can be done from here" };
    },

    output(repo, number, after) {
      const stored = store.get({ repo, number });
      if (!stored.ok || stored.value === undefined) {
        return stored;
      }
      return { ok: true, value: options.output?.read(repo, number, after) ?? NOTHING_SAID };
    },

    issue(repo, number) {
      const stored = store.get({ repo, number });
      if (!stored.ok || stored.value === undefined) {
        return stored;
      }
      const history = store.history({ repo, number });
      if (!history.ok) {
        return history;
      }
      const details: IssueDetailsView = { ...viewOf(stored.value, listed()), history: history.value };
      return { ok: true, value: details };
    },
  };
}

/** The middle of `sorted`, halfway between the two in the middle of an even count; undefined for none. */
function medianOf(sorted: readonly number[]): number | undefined {
  const middle = sorted.length / 2;
  const [low, high] = [sorted[Math.ceil(middle) - 1], sorted[Math.floor(middle)]];
  return low === undefined || high === undefined ? undefined : (low + high) / 2;
}

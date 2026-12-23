// One repository's watcher: polls it for issues with the trigger label,
// tracks those whose label was added by someone with triage permission or
// more, lets the agents work on them until they wait for a person, carries
// out the commands in their comments, and keeps their status comments up to
// date. It only works on a repository that both the host config lists and
// that has its own .greenwright/config.yml (the double opt-in); the merge of
// the two decides the gates, such as whether specs wait for approval.
// What the whole process shares (the store, the App's tokens, the proxies)
// comes from WatchProcess, so one process can serve several repositories.
import { randomBytes } from "node:crypto";
import { DEFAULT_HOST_CONFIG_PATH, agentModel, agentsReady, type HostConfig } from "@greenwright/config";
import { parseCommand } from "@greenwright/commands";
import {
  commandAction,
  createStubAgents,
  budgetWarning,
  decodeIssueRecord,
  encodeIssueRecord,
  isFinished,
  isLeftBehind,
  runUntilIdle,
  type Agents,
  type IssueDetails,
  type IssueEvent,
  type IssueKey,
  type IssueState,
  type MergeAction,
  type MergeView,
  type RunAction,
  type SpecText,
  type StepOptions,
  type Store,
  type StoreResult,
  type Usage,
} from "@greenwright/core";
import {
  MERGE_PERMISSIONS,
  mergePull,
  readMergeFacts,
  checkLabelTrust,
  createLabels,
  CHECK_PERMISSIONS,
  deleteIssueBranch,
  deleteMergedBranch,
  findIssuePull,
  findMarkedComment,
  findStatusRecord,
  getDefaultBranch,
  getIssue,
  getRepoAccess,
  listLabelledIssues,
  listNewComments,
  listNewLabelEvents,
  openPullRequest,
  readFilesAt,
  readIssueBranch,
  readReviewFindings,
  PULL_REQUEST_PERMISSIONS,
  postPullReview,
  publishCheckRun,
  pushCommit,
  reactToComment,
  setIssueLabel,
  readPullOutcome,
  readRepoFile,
  upsertMarkedComment,
  upsertStatusComment,
  type LabelledIssue,
  type LabelEvent,
  type NewComment,
  type Reaction,
  type RepoRef,
  type TokenStore,
} from "@greenwright/github";
import type { Limits, MergeResult } from "@greenwright/policy";
import { runProcess } from "@greenwright/sandbox";
import { plainMarkdown, type IntakeIssue } from "@greenwright/agents";
import { hashOfSpec } from "./approved-build.js";
import { compareIssues } from "./changes.js";
import { mergeViewOf } from "./merge-view.js";
import { readSpecComment as parseSpecComment } from "./spec-comment.js";
import { createBaselineAgent } from "./baseline-agent.js";
import { createBuildAgent } from "./build-agent.js";
import { createReviewAgent } from "./review-agent.js";
import { createIntakeAgent } from "./intake-agent.js";
import { createSpecAgent } from "./spec-agent.js";
import { describeLimitChanges, repoLimits } from "./limits.js";
import { statusFor } from "./status-text.js";
import type { ProxyHost } from "./proxy-host.js";
import type { RunSlots } from "./run-slots.js";
import { STATE_LABELS, actionOfLabel, greenwrightLabels, stateLabel } from "./state-labels.js";
import { createProxyBroker } from "./run-broker.js";
import { printable } from "./terminal.js";
import type { WatchDeps } from "./watch.js";

/** The longest notes wright:revise takes, as /wright revise does. */
const MAX_REVISE_NOTES = 4_000;

/** How much of the notes for a revision the status comment shows. */
const MAX_SHOWN_NOTES = 300;

/** What an action from the dashboard did, for the terminal. */
/** What `act` carries out by itself: a merge is GitHub's to do, and goes through `merge`. */
export type StepAction = Exclude<RunAction, MergeAction>;
const DONE: Readonly<Record<StepAction["kind"], string>> = { approve: "approved", revise: "changes asked for", retry: "retried", cancel: "cancelled" };

/** How long this process holds an issue while it writes the issue's status. */
const LEASE_MS = 5 * 60_000;

/** What every repository a Greenwright process serves shares. */
export interface WatchProcess {
  readonly deps: WatchDeps;
  readonly hostConfig: HostConfig;
  /** Greenwright's memory: issues seen here are tracked, and survive a restart. */
  readonly store: Store;
  /**
   * Tokens are minted on demand and reused while fresh (Step 10): one that
   * can only read issues for listing and checking, one that can only read
   * files for the repository's config, and one that can write issues, used
   * only for the status comment and reactions.
   */
  readonly tokens: TokenStore;
  readonly proxyHost: ProxyHost;
  /** Who Greenwright is on GitHub: its comments are written by "<slug>[bot]", which is how it recognises its own status comments. */
  readonly appSlug: string;
  /** This process's name in leases. */
  readonly holder: string;
  /** Whether a process id is in use on this machine. */
  readonly isRunning: (pid: number) => boolean;
  /** The cap on agent work, shared by every repository the process serves (ADR-0023). */
  readonly slots: RunSlots;
}

/** The states in which agents work on an issue: only these need a run slot. */
const WORKING: ReadonlySet<IssueState["kind"]> = new Set(["intake", "baseline", "spec-and-plan", "build", "review"]);

/**
 * How old the list of labelled issues may get while someone looks at the
 * dashboard, which asks every five seconds. An unchanged list costs nothing
 * of GitHub's rate limit.
 */
export const LIST_AGE_MS = 4_000;

/** One repository, watched. */
export interface RepoWatcher {
  /**
   * Reads the repository's config and readies the agents. Returns false
   * after printing why Greenwright cannot work on the repository.
   */
  start(): Promise<boolean>;
  /** One poll: returns a problem to report, or undefined when all went well. */
  poll(): Promise<string | undefined>;
  /** Reads the repository's config again, and applies it when it changed. */
  reloadConfig(): Promise<void>;
  /** Ends the runs whose pull request a maintainer merged or closed since the last check. */
  checkPulls(): Promise<void>;
  /**
   * Carries out what a person asked on the dashboard of machine `host`
   * (ADR-0024), at once: a cancelled run's agent is stopped. The agents and
   * GitHub follow with the next poll, which this makes due now. Returns the
   * issue's new state, or why nothing was done.
   */
  act(number: number, action: StepAction, host: string): StoreResult<IssueState>;
  /**
   * How the pull request the issue waits on stands on GitHub, and whether it
   * can be merged from the dashboard (ADR-0025); undefined when it waits on none.
   */
  readMerge(number: number): Promise<StoreResult<MergeView | undefined>>;
  /**
   * Merges the issue's pull request because a person asked for it on the
   * dashboard of machine `host`, if its newest commit is still `headSha` and
   * everything that is asked of it holds now. The run is over then. Returns
   * its new state, or why it was not merged.
   */
  merge(number: number, headSha: string, host: string): Promise<StoreResult<IssueState>>;
  /**
   * The spec and plan the issue waits on or is built from, read from its spec
   * comment and proved by the hash in its state; undefined while it has none.
   */
  readSpec(number: number): Promise<StoreResult<SpecText | undefined>>;
  /**
   * The labelled issues that wait to be picked up, oldest first, for the
   * dashboard. Asking for it here also reads it again, in the background,
   * when the last one is LIST_AGE_MS old: polls are a minute apart, and
   * there is none while agents work. A new issue makes a poll due now.
   */
  ready(): readonly { readonly number: number; readonly title: string }[];
  /** Waits `ms` with `sleep`, or until an action makes a poll due. */
  pause(sleep: WatchDeps["sleep"], ms: number, signal: AbortSignal): Promise<void>;
}

/** The watcher of `repo`, for issues labelled `label`. Call start before the first poll. */
export function createRepoWatcher(proc: WatchProcess, repo: RepoRef, label: string): RepoWatcher {
  const { deps, hostConfig, store, tokens, proxyHost, appSlug, holder, isRunning, slots } = proc;
  const { print, output } = deps;
  const fullName = `${repo.owner}/${repo.name}`;

  // The stand-ins, until startRuns gives intake its real agent.
  let agents: Agents = deps.agents ?? createStubAgents();
  // The limits for this repository: the host's, tightened by the
  // repository's config. Read by start, and again by reloadConfig, so a
  // merged change to the config applies without a restart.
  let limits: Limits | undefined;
  // How agent runs reach their models, once every agent has a model.
  let runs: StepOptions["runs"];
  let stepOptions: StepOptions = { holder, specApproval: false };
  // The last reason a changed config could not be used, so it is said once.
  let configProblem: string | undefined;

  let current: readonly LabelledIssue[] | undefined;
  // The issues on the newest list, from the moment it is read: a poll works
  // through its list for as long as the agents take, which can be hours, and
  // a person acts on the dashboard meanwhile.
  let onList: ReadonlySet<number> | undefined;
  let newest: readonly LabelledIssue[] = [];
  let newestEtag: string | undefined;
  let readAtMs = 0;
  let listing = false;
  let etag: string | undefined;

  // What each issue's status comment said when this process last wrote it.
  const written = new Map<number, string>();
  // The last note printed about an issue that is not tracked, so it is not repeated on every change.
  const notes = new Map<number, string>();
  // The issues whose agents wait for a free run slot.
  const waiting = new Set<number>();
  // The state label this process last gave each issue, and the last
  // problem setting one, so it is said once (ADR-0023).
  const labelled = new Map<number, string | undefined>();
  const labelProblems = new Map<number, string>();
  // Whether the labels exist in the repository, created at its first poll.
  let labelsCreated = false;
  // The last reason they could not be created, so it is said once.
  let labelsProblem: string | undefined;
  // What the last action label on each issue did, for its status comment.
  const lastActions = new Map<number, string>();
  // The last problem looking up each issue's pull request, so it is said once.
  const pullProblems = new Map<number, string>();
  // The issues whose pull request ended their run, until GitHub shows it.
  const ended = new Set<number>();
  // The spec read for each issue, for the dashboard.
  const specs = new Map<number, SpecText>();
  // The issues whose agents work now, and how to stop them.
  const atWork = new Map<number, AbortController>();
  // Whether something was asked on the dashboard, or a new issue was seen, since the last poll began, and what ends the wait for the next one.
  let acted = false;
  // The status an action writes right away; settled when there is none.
  let reporting: Promise<unknown> = Promise.resolve();
  // The issues whose pull request is being merged from the dashboard.
  const merging = new Set<number>();
  let due = new AbortController();

  return {
    async start() {
      const loaded = await loadLimits();
      if (loaded === undefined) {
        return false;
      }
      const started = await startRuns(loaded);
      if (started === "stop") {
        return false;
      }
      limits = loaded;
      runs = started;
      stepOptions = { holder, specApproval: loaded.specApproval, ...(runs === undefined ? {} : { runs }) };
      return true;
    },
    poll,
    reloadConfig,
    checkPulls,
    act,
    readSpec,
    readMerge,
    merge,
    ready() {
      if (!listing && Date.now() - readAtMs >= LIST_AGE_MS) {
        listing = true;
        void readAhead().finally(() => (listing = false));
      }
      return newest.filter(({ number }) => !notes.has(number) && isNew(number)).map(({ number, title }) => ({ number, title }));
    },
    async pause(sleep, ms, signal) {
      await sleep(ms, AbortSignal.any([signal, due.signal]));
    },
  };

  /** Why nothing is done for an issue that is not on the newest list; undefined is a list that was never read. */
  function notListed(listed: false | undefined): string {
    return listed === undefined
      ? "Greenwright has not read this repository's issues yet: try again in a moment"
      : `the issue is closed, or has no ${printable(label)} label any more, so Greenwright does not work on it: open it, or add the label, first`;
  }

  /** How the issue's pull request stands on GitHub now, and a token that can merge it; undefined when none is open. */
  async function lookAtPull(number: number): Promise<StoreResult<{ readonly token: string; readonly view: MergeView } | undefined>> {
    const token = await tokens.get(repo, MERGE_PERMISSIONS);
    if (!token.ok) {
      return token;
    }
    const facts = await readMergeFacts(token.value.token, repo, number, appSlug, { fetch: deps.fetch, sleep: (ms) => deps.sleep(ms, deps.signal) });
    if (!facts.ok) {
      return facts;
    }
    return { ok: true, value: facts.value === undefined ? undefined : { token: token.value.token, view: mergeViewOf(facts.value) } };
  }

  async function readMerge(number: number): Promise<StoreResult<MergeView | undefined>> {
    const stored = store.get({ repo: fullName, number });
    if (!stored.ok) {
      return stored;
    }
    if (stored.value?.state.kind !== "awaiting-pr-approval") {
      return { ok: true, value: undefined };
    }
    const pull = await lookAtPull(number);
    return pull.ok ? { ok: true, value: pull.value?.view } : pull;
  }

  async function merge(number: number, headSha: string, host: string): Promise<StoreResult<IssueState>> {
    const refuse = (error: string) => ({ ok: false as const, error });
    const key = { repo: fullName, number };
    const stored = store.get(key);
    if (!stored.ok) {
      return stored;
    }
    if (stored.value === undefined) {
      return refuse("Greenwright does not know this issue");
    }
    if (stored.value.state.kind !== "awaiting-pr-approval") {
      return refuse("no pull request waits to be merged any more");
    }
    if (merging.has(number)) {
      return refuse("it is being merged already");
    }
    const listed = onList?.has(number);
    if (listed !== true) {
      return refuse(notListed(listed));
    }
    merging.add(number);
    try {
      // Not what the page was told, but how it stands now.
      const pull = await lookAtPull(number);
      if (!pull.ok) {
        return pull;
      }
      if (pull.value === undefined) {
        return refuse("the issue has no open pull request any more");
      }
      const { token, view } = pull.value;
      if (view.headSha !== headSha) {
        return refuse("the pull request has changed since this page showed it: look at it again first");
      }
      if (view.problem !== undefined || view.method === undefined) {
        return refuse(`it cannot be merged from here now: ${view.problem ?? "no way to merge it is allowed"}`);
      }
      const done = await mergePull(token, repo, { number: view.pull, headSha, method: view.method }, deps.fetch);
      if (!done.ok) {
        return done;
      }
      const applied = store.apply(key, { type: "pr.merged" }, { source: "dashboard" });
      // A check of the pull requests can have seen the merge first.
      const now = applied.ok ? applied : store.get(key);
      if (!now.ok || now.value?.state.kind !== "merged") {
        return applied.ok ? refuse("it was merged, but the run could not be ended") : applied;
      }
      print(`  #${number}: pull request #${view.pull} merged from the dashboard [merged]`);
      lastActions.set(number, `merged from the dashboard on ${host}`);
      // The merge closed the issue, which no poll looks at then: its end is written now, and again later if GitHub does not take it.
      ended.add(number);
      reporting = reporting
        .then(async () => {
          // Greenwright made the branch. That it stays is no reason to say the merge failed.
          const cleaned = await deleteMergedBranch(token, repo, number, headSha, deps.fetch);
          if (!cleaned.ok) print(`! #${number}: its branch was not deleted: ${cleaned.error}`);
          else if (cleaned.value.deleted) print(`    #${number}: branch greenwright/issue-${number} deleted`);
          await reportEnded();
        })
        .catch(() => {});
      return { ok: true, value: now.value.state };
    } finally {
      merging.delete(number);
    }
  }

  /** Whether the store knows nothing of the issue yet. */
  function isNew(number: number): boolean {
    const stored = store.get({ repo: fullName, number });
    return stored.ok && stored.value === undefined;
  }

  /** Keeps the list of labelled issues as it is on GitHub now. */
  function keepList(issues: readonly LabelledIssue[], itsEtag: string | undefined): void {
    onList = new Set(issues.map((issue) => issue.number));
    newest = issues;
    newestEtag = itsEtag;
    readAtMs = Date.now();
  }

  /** Reads the list between polls, or while one works through its own. One that cannot be read is left to the next poll, which says why. */
  async function readAhead(): Promise<void> {
    readAtMs = Date.now();
    const token = await tokens.get(repo, { issues: "read" });
    const list = token.ok ? await listLabelledIssues(token.value.token, repo, label, newestEtag, deps.fetch) : token;
    if (list.ok && list.value.changed) {
      const known = onList;
      keepList(list.value.issues, list.value.etag);
      // Only for an issue that was not there before: one that is left alone, for want of permission, say, would make polls without end.
      if (known !== undefined && list.value.issues.some(({ number }) => !known.has(number))) {
        acted = true;
        due.abort();
      }
    }
  }

  /** The spec in the issue's state, read back from GitHub; what was read once stands, since its hash names it. */
  async function readSpec(number: number): Promise<StoreResult<SpecText | undefined>> {
    const stored = store.get({ repo: fullName, number });
    if (!stored.ok) {
      return stored;
    }
    const kept = stored.value?.state;
    const state = kept?.kind === "failed" ? kept.from : kept;
    if (state === undefined || !("specHash" in state)) {
      return { ok: true, value: undefined };
    }
    const { specHash } = state;
    const known = specs.get(number);
    if (known?.specHash === specHash) {
      return { ok: true, value: known };
    }
    const comment = await readSpecComment(number);
    if (!comment.ok) {
      return comment;
    }
    if (comment.value === undefined) {
      return { ok: false, error: "the spec comment is not on the issue any more: ask for changes to get a new one" };
    }
    const files = parseSpecComment(comment.value);
    if (files === undefined || hashOfSpec(files) !== specHash) {
      return { ok: false, error: "the spec comment on GitHub was changed by hand, so it is not the spec that waits: ask for changes to get a new one" };
    }
    const read = { specHash, ...files };
    specs.set(number, read);
    return { ok: true, value: read };
  }

  /**
   * An action from the dashboard. Whoever can use that holds this machine's
   * App key (ADR-0024), so there is no permission to look up; what is checked
   * is that the action is about what the person saw.
   */
  function act(number: number, action: StepAction, host: string): StoreResult<IssueState> {
    const refuse = (error: string) => ({ ok: false as const, error });
    const key = { repo: fullName, number };
    const stored = store.get(key);
    if (!stored.ok) {
      return stored;
    }
    if (stored.value === undefined) {
      return refuse("Greenwright does not know this issue");
    }
    const { state } = stored.value;
    if (merging.has(number)) {
      return refuse("its pull request is being merged: wait for that first");
    }
    const listed = onList?.has(number);
    // A cancel leaves nothing to work on; anything else would wait for a poll that never looks at the issue.
    if (action.kind !== "cancel" && listed !== true) {
      return refuse(notListed(listed));
    }
    let event: IssueEvent;
    let said: string;
    switch (action.kind) {
      case "approve":
      case "revise": {
        if (state.kind !== "awaiting-spec-approval") {
          return refuse("no spec waits for approval any more");
        }
        if (state.specHash !== action.specHash) {
          return refuse("the spec has changed since this page showed it: read it again first");
        }
        if (action.kind === "approve") {
          event = { type: "command.approve", specHash: action.specHash };
          said = `approved from the dashboard on ${host}`;
          break;
        }
        const notes = action.notes.trim();
        if (notes === "") {
          return refuse("write what should change");
        }
        if (notes.length > MAX_REVISE_NOTES) {
          return refuse(`the notes are longer than ${MAX_REVISE_NOTES.toLocaleString("en-US")} characters`);
        }
        event = { type: "command.revise", notes };
        // Others who follow the issue see why its spec changes; the spec writer gets all of it.
        said = `changes asked for from the dashboard on ${host}: “${plainMarkdown(printable(notes.replace(/\s+/g, " "), MAX_SHOWN_NOTES))}”`;
        break;
      }
      case "retry":
        if (state.kind !== "failed" && state.kind !== "blocked") {
          return refuse("there is nothing to retry");
        }
        event = { type: "command.retry" };
        said = `retried from the dashboard on ${host}`;
        break;
      case "cancel":
        if (isFinished(state)) {
          return refuse("the run is over already");
        }
        event = { type: "command.cancel" };
        said = `cancelled from the dashboard on ${host}`;
        break;
    }
    const applied = store.apply(key, event, { source: "dashboard" });
    if (!applied.ok) {
      return applied;
    }
    print(`  #${number}: ${DONE[action.kind]} from the dashboard [${applied.value.state.kind}]`);
    lastActions.set(number, said);
    if (action.kind === "cancel") {
      atWork.get(number)?.abort(new Error("the run was cancelled"));
      waiting.delete(number);
      // No poll looks at an issue that is off the list, so its end is written apart.
      if (listed !== true) ended.add(number);
    }
    // On GitHub now too, unless its own agent is being stopped, which says it
    // itself. The next poll waits for this, so the two never write at once.
    if (listed === true && !atWork.has(number)) {
      const { state: next } = applied.value;
      if (WORKING.has(next.kind) && slots.inUse() > 0) waiting.add(number);
      reporting = reporting.then(() => report(key, next)).catch(() => {});
    }
    // Looked at now, though nothing changed on GitHub.
    acted = true;
    due.abort();
    return { ok: true, value: applied.value.state };
  }

  /**
   * Once every agent has a model, starts both proxies and returns how agent
   * runs reach their models (Section 8.4): a run token per run, within what
   * is left of the issue's limits. Until then, the agents are the stand-ins
   * and need no model: returns undefined. Returns "stop" after printing why
   * the proxies cannot run.
   */
  async function startRuns(limits: Limits): Promise<StepOptions["runs"] | "stop"> {
    if (!agentsReady(hostConfig)) {
      return undefined;
    }
    const image = hostConfig.proxies?.image;
    if (image === undefined) {
      print(`✗ Every agent has a model, so watch runs the proxies, but proxies.image is not set in ${DEFAULT_HOST_CONFIG_PATH} (see the example there)`);
      return "stop";
    }
    // The proxies depend on the host config only: started once, and kept
    // when the repository's config changes.
    const proxies = await proxyHost.ensure(image);
    if (proxies === undefined) {
      return "stop";
    }

    const broker = createProxyBroker({
      admin: proxies.admin,
      modelUrl: proxies.modelUrl,
      // watch serves one repository, so the merged limits say which providers it allows.
      modelFor: (agent) => modelOf(hostConfig, agent, limits.allowedProviders),
      runTimeoutMs: limits.maxRuntimeMinutes * 60_000,
    });

    // The real agents replace their stand-ins, the reviewers too.
    // Tests that give their own agents keep them.
    const intakeModel = modelOf(hostConfig, "intake", limits.allowedProviders);
    const specWriterModel = modelOf(hostConfig, "spec_writer", limits.allowedProviders);
    const plannerModel = modelOf(hostConfig, "planner", limits.allowedProviders);
    if (!intakeModel.ok) {
      print(`✗ Intake agent: ${intakeModel.error}`);
      return "stop";
    }
    if (!specWriterModel.ok) {
      print(`✗ Spec writer agent: ${specWriterModel.error}`);
      return "stop";
    }
    if (!plannerModel.ok) {
      print(`✗ Planner agent: ${plannerModel.error}`);
      return "stop";
    }
    const builderModel = modelOf(hostConfig, "builder", limits.allowedProviders);
    if (!builderModel.ok) {
      print(`✗ Builder agent: ${builderModel.error}`);
      return "stop";
    }
    const reviewerModel = modelOf(hostConfig, "reviewer", limits.allowedProviders);
    if (!reviewerModel.ok) {
      print(`✗ Reviewer agent: ${reviewerModel.error}`);
      return "stop";
    }
    if (deps.agents === undefined) {
      const run = deps.run ?? runProcess;
      const intake = createIntakeAgent({ run, runtime: proxies.runtime, image, model: intakeModel.value, readIssue, output });
      // The baseline calls no model, but its install needs the egress proxy,
      // so it is real only when the proxies run. It clones with a token that
      // can only read the repository's contents.
      const baseline = createBaselineAgent({
        run,
        runtime: proxies.runtime,
        home: deps.home,
        image,
        egressEnv: proxies.egressEnv,
        readToken: readContents,
        print,
        output,
      });
      // The spec writer and the planner read the code through the agent
      // loop. Only the spec agent writes on GitHub: the spec comment, with
      // a token for issues alone.
      const specAndPlan = createSpecAgent({
        run,
        runtime: proxies.runtime,
        home: deps.home,
        image,
        models: { specWriter: specWriterModel.value, planner: plannerModel.value },
        readToken: readContents,
        readIssue,
        authorCanWrite: async (login) => {
          const token = await tokens.get(repo, { issues: "read" });
          const access = token.ok ? await getRepoAccess(token.value.token, repo, login, deps.fetch) : token;
          return access.ok ? { ok: true, value: access.value.canWrite } : access;
        },
        readSpecComment,
        writeSpecComment: async (number, text) => {
          const token = await tokens.get(repo, { issues: "write" });
          const run = randomBytes(4).toString("hex");
          const written = token.ok
            ? await upsertMarkedComment({ token: token.value.token, repo, issue: number, appSlug }, run, "spec", text, deps.fetch)
            : token;
          return written.ok ? { ok: true, value: undefined } : written;
        },
        print,
        output,
      });
      // The builder reads the approved spec back from the spec comment. Each
      // GitHub write gets a token for just that: contents: write to delete
      // the issue's old branch and push commits to it, pull_requests: write
      // and contents: read for the pull request. The builder's sandbox never sees a token.
      const build = createBuildAgent({
        run,
        runtime: proxies.runtime,
        home: deps.home,
        image,
        egressEnv: proxies.egressEnv,
        model: builderModel.value,
        protectedPaths: limits.protectedPaths,
        readToken: readContents,
        readSpecComment,
        readBranch: async (number, base) => {
          const token = await readContents();
          return token.ok ? await readIssueBranch(token.value, repo, number, base, deps.fetch) : token;
        },
        readFiles: async (commit, paths) => {
          const token = await readContents();
          return token.ok ? await readFilesAt(token.value, repo, commit, paths, deps.fetch) : token;
        },
        deleteBranch: async (number) => {
          const token = await tokens.get(repo, { contents: "write" });
          return token.ok ? await deleteIssueBranch(token.value.token, repo, number, deps.fetch) : token;
        },
        push: async (commit) => {
          const token = await tokens.get(repo, { contents: "write" });
          return token.ok ? await pushCommit({ token: token.value.token, repo, ...commit }, deps.fetch) : token;
        },
        readFindings: async (head) => {
          const token = await tokens.get(repo, { checks: "read" });
          return token.ok ? await readReviewFindings(token.value.token, repo, head, appSlug, deps.fetch) : token;
        },
        publishCheck: async (check) => {
          const token = await tokens.get(repo, CHECK_PERMISSIONS);
          return token.ok ? await publishCheckRun(token.value.token, repo, check, deps.fetch) : token;
        },
        openPull: async (pull) => {
          const token = await tokens.get(repo, PULL_REQUEST_PERMISSIONS);
          if (!token.ok) return token;
          const branch = await getDefaultBranch(token.value.token, repo, deps.fetch);
          const opened = branch.ok ? await openPullRequest(token.value.token, repo, { ...pull, base: branch.value }, deps.fetch) : branch;
          if (opened.ok) remember({ repo: fullName, number: pull.issue }, { pull: opened.value.number });
          return opened;
        },
        print,
        output,
      });
      // The reviewers read the build like the builder does, publish their
      // check runs with checks: write, and post the combined review with
      // pull_requests: write. Their sandboxes never see a token either.
      const review = createReviewAgent({
        run,
        runtime: proxies.runtime,
        home: deps.home,
        image,
        model: reviewerModel.value,
        readToken: readContents,
        readSpecComment,
        readBranch: async (number, base) => {
          const token = await readContents();
          return token.ok ? await readIssueBranch(token.value, repo, number, base, deps.fetch) : token;
        },
        readFiles: async (commit, paths) => {
          const token = await readContents();
          return token.ok ? await readFilesAt(token.value, repo, commit, paths, deps.fetch) : token;
        },
        findPull: async (number) => {
          const token = await tokens.get(repo, { pull_requests: "read" });
          return token.ok ? await findIssuePull(token.value.token, repo, number, deps.fetch) : token;
        },
        publishCheck: async (check) => {
          const token = await tokens.get(repo, CHECK_PERMISSIONS);
          return token.ok ? await publishCheckRun(token.value.token, repo, check, deps.fetch) : token;
        },
        postReview: async (posted) => {
          const token = await tokens.get(repo, { pull_requests: "write" });
          return token.ok ? await postPullReview(token.value.token, repo, posted, deps.fetch) : token;
        },
        print,
        output,
      });
      agents = { ...agents, intake, baseline, specAndPlan, build, review };
    }
    return { broker, limits: { maxTokens: limits.maxTokensPerIssue, maxCostUsd: limits.maxCostUsdPerIssue } };
  }

  /** The text of the issue's spec comment (the App's own), if there is one: for revisions and for the builder. */
  async function readSpecComment(number: number): Promise<{ ok: true; value: string | undefined } | { ok: false; error: string }> {
    const token = await tokens.get(repo, { issues: "read" });
    const found = token.ok ? await findMarkedComment({ token: token.value.token, repo, issue: number, appSlug }, "spec", deps.fetch) : token;
    return found.ok ? { ok: true, value: found.value?.body } : found;
  }

  /** A token that can only read the repository's contents: for clones. */
  async function readContents(): Promise<{ ok: true; value: string } | { ok: false; error: string }> {
    const token = await tokens.get(repo, { contents: "read" });
    return token.ok ? { ok: true, value: token.value.token } : { ok: false, error: token.error };
  }

  /**
   * Reads an issue for intake, just before its run: the title, the body, and
   * the comments, without Greenwright's own, with a token that can only read.
   */
  async function readIssue(number: number): Promise<{ ok: true; value: IntakeIssue } | { ok: false; error: string }> {
    const token = await tokens.get(repo, { issues: "read" });
    if (!token.ok) {
      return { ok: false, error: token.error };
    }
    const read = await getIssue(token.value.token, repo, number, deps.fetch);
    if (!read.ok) {
      return read;
    }
    const comments = await listNewComments(token.value.token, repo, number, { afterId: 0, since: new Date(0).toISOString() }, deps.fetch);
    if (!comments.ok) {
      return comments;
    }
    const others = comments.value.filter((comment) => comment.author !== `${appSlug}[bot]`);
    const { author, title, body } = read.value;
    return {
      ok: true,
      value: { repo: fullName, number, author, title, body, comments: others.map((comment) => ({ author: comment.author, body: comment.body })) },
    };
  }

  /**
   * Reads the repository's config from its default branch and merges it
   * with the host's limits. A failure says whether GitHub could not be read
   * (worth trying again) or the config cannot be used.
   */
  async function readLimits(): Promise<
    { readonly ok: true; readonly value: MergeResult } | { readonly ok: false; readonly error: string; readonly unreadable: boolean }
  > {
    const reader = await tokens.get(repo, { contents: "read" });
    if (!reader.ok) {
      return { ...reader, unreadable: true };
    }
    const branch = await getDefaultBranch(reader.value.token, repo, deps.fetch);
    const file = branch.ok ? await readRepoFile(reader.value.token, repo, ".greenwright/config.yml", branch.value, deps.fetch) : branch;
    if (!file.ok) {
      return { ...file, unreadable: true };
    }
    const merged = repoLimits(hostConfig, fullName, file.value);
    return merged.ok ? merged : { ...merged, unreadable: false };
  }

  /** Says which of the config's requests were not applied because they would loosen a host limit. */
  function printIgnored(merged: MergeResult): void {
    for (const request of merged.ignored) {
      print(
        `! The repository's config asks for ${request.key}: ${String(request.ignored)}, which would loosen the host's limit; ${String(request.value)} applies`,
      );
    }
  }

  /**
   * The limits when watching starts. Returns undefined after printing why
   * Greenwright cannot work on the repository.
   */
  async function loadLimits(): Promise<Limits | undefined> {
    const merged = await readLimits();
    if (!merged.ok) {
      print(`✗ ${merged.error}`);
      return undefined;
    }
    printIgnored(merged.value);
    return merged.value.limits;
  }

  /**
   * Reads the repository's config again and, when its limits changed,
   * applies them to the issues worked on from now on: the gates, the
   * budgets, the time limit, the providers and the protected paths. The
   * proxies keep running; the agents and the run broker are made again. A
   * config that cannot be used leaves the one in use in place, and is
   * reported once; GitHub not answering is simply tried again next time.
   */
  async function reloadConfig(): Promise<void> {
    const current = limits;
    if (current === undefined) return;
    const merged = await readLimits();
    if (!merged.ok) {
      if (!merged.unreadable && merged.error !== configProblem) {
        print(`! The repository's config changed, but cannot be used: ${merged.error}; watch keeps the config it has`);
      }
      configProblem = merged.unreadable ? configProblem : merged.error;
      return;
    }
    configProblem = undefined;
    const changes = describeLimitChanges(current, merged.value.limits);
    if (changes.length === 0) return;
    const next = merged.value.limits;
    const runs = await startRuns(next);
    if (runs === "stop") {
      print("! The repository's changed config cannot be used (see above); watch keeps the config it has");
      return;
    }
    printIgnored(merged.value);
    limits = next;
    stepOptions = { holder, specApproval: next.specApproval, ...(runs === undefined ? {} : { runs }) };
    print(`↻ The repository's config changed, and applies from now on: ${changes.join("; ")}`);
  }

  /** One poll: returns a problem to report, or undefined when all went well. */
  async function poll(): Promise<string | undefined> {
    await reporting;
    if (acted) {
      acted = false;
      due = new AbortController();
      // The whole list, so that every issue on it is looked at.
      etag = undefined;
      await reportEnded();
    }
    if (!labelsCreated) {
      await createOurLabels();
    }
    const token = await tokens.get(repo, { issues: "read" });
    if (!token.ok) {
      return token.error;
    }
    const list = await listLabelledIssues(token.value.token, repo, label, etag, deps.fetch);
    if (!list.ok) {
      return list.error;
    }
    if (!list.value.changed) {
      return undefined;
    }

    keepList(list.value.issues, list.value.etag);
    const first = current === undefined;
    const changes = compareIssues(current ?? [], list.value.issues);
    if (first) {
      print(`${list.value.issues.length} issue(s) labelled`);
    }
    let unfinished = 0;
    for (const issue of list.value.issues) {
      const fresh = first || changes.added.includes(issue);
      if (!(await handle(issue, fresh, token.value.token))) {
        unfinished += 1;
      }
      // Stopping: the next start reads the list again, and goes on with the others.
      if (deps.signal.aborted) return undefined;
    }
    for (const issue of changes.removed) {
      print(`- no longer labelled: #${issue.number}`);
      forget(issue.number);
    }
    current = list.value.issues;

    if (unfinished > 0) {
      // Forget the ETag, so the next poll fetches the list again and retries
      // the unfinished issues even if nothing on GitHub has changed.
      etag = undefined;
      return `${unfinished} issue(s) could not be handled`;
    }
    // An issue waiting for its turn is looked at again next poll, even if
    // nothing on GitHub has changed: that is not a problem to report.
    etag = list.value.issues.some((issue) => waiting.has(issue.number)) ? undefined : list.value.etag;
    return undefined;
  }

  /**
   * Handles one labelled issue: checks the label of an issue that is not
   * tracked yet, lets the agents work on a tracked one until it waits, and
   * keeps its status comment up to date. Returns false when something
   * failed that is worth retrying.
   */
  async function handle(issue: LabelledIssue, fresh: boolean, readToken: string): Promise<boolean> {
    const key: IssueKey = { repo: fullName, number: issue.number };
    const stored = store.get(key);
    if (!stored.ok) {
      print(`✗ #${issue.number}: ${stored.error}`);
      return false;
    }

    if (stored.value === undefined) {
      const trust = await checkLabelTrust(readToken, repo, issue.number, label, deps.fetch);
      if (!trust.ok) {
        note(issue, `✗ #${issue.number}: cannot tell who added the label: ${trust.error}`);
        return true;
      }
      const { actor, role } = trust.value;
      if (!trust.value.trusted) {
        note(issue, `  ignored: ${describeIssue(issue)}; label added by ${printable(actor)} (${printable(role)}), who may not start runs`);
        return true;
      }
      // An issue Greenwright worked on before, with a store that has lost
      // it, carries on where its status comment's record says it was.
      const restored = await restoreFromRecord(key, readToken);
      if (restored === "failed") {
        return false;
      }
      notes.delete(issue.number);
      if (restored !== undefined) {
        print(`↻ #${issue.number}: restored from its status comment [${restored}]`);
      } else {
        const tracked = store.track(key, { source: "label", actor });
        if (!tracked.ok) {
          print(`✗ #${issue.number}: ${tracked.error}`);
          return false;
        }
        print(`+ picked up: ${describeIssue(issue)} [${tracked.value.state.kind}]; label added by ${printable(actor)} (${printable(role)})`);
      }
    } else if (fresh) {
      print(`  ${describeIssue(issue)} [${stored.value.state.kind}]`);
    }
    if (stored.value?.title !== issue.title) {
      remember(key, { title: issue.title });
    }

    // Let the agents work until the issue waits for a person, then write
    // the status, but only if the state changed since this process last wrote it.
    let state = await advance(key);
    if (state === undefined) {
      return false;
    }

    // Commands written since last time. Read after the agents have run, so
    // that an approval written while the spec was being written finds the
    // issue at the gate it is meant for.
    const commands = await readCommands(key, readToken, issue.author);
    if (commands === undefined) {
      return false;
    }
    // Then the action labels added since last time (ADR-0023), which may
    // find the issue where a command just moved it.
    const actions = await readActionLabels(key, readToken);
    if (actions === undefined) {
      return false;
    }
    if (commands.moved || actions.moved) {
      state = await advance(key);
      if (state === undefined) {
        return false;
      }
    }

    return (await report(key, state, commands.statusRequested)).status;
  }

  /**
   * Keeps what GitHub says of an issue for the dashboard (ADR-0024). A
   * failure is printed and holds nothing up: the run does not depend on it.
   */
  function remember(key: IssueKey, details: IssueDetails): void {
    const kept = store.setDetails(key, details);
    if (!kept.ok) {
      print(`! #${key.number}: ${kept.error}`);
    }
  }

  /** Forgets what this process said about an issue that is not on the list any more. */
  function forget(number: number): void {
    written.delete(number);
    notes.delete(number);
    waiting.delete(number);
    labelled.delete(number);
    labelProblems.delete(number);
  }

  /**
   * Shows the issue's state on GitHub: its status comment, when what it says
   * changed since this process last wrote it (or `always`), and its state
   * label. Returns whether each is as it should be.
   */
  async function report(key: IssueKey, state: IssueState, always = false): Promise<{ readonly status: boolean; readonly label: boolean }> {
    // With the proxies, the status shows the cost so far, which only grows
    // when agents run; it is compared too, so a new cost is never left out.
    const usage = runs === undefined ? undefined : store.get(key);
    const shown = usage?.ok === true ? usage.value?.usage : undefined;
    // The comment cursor is part of the record the status comment keeps,
    // so the comment is written again when it moves too: a store rebuilt
    // from it then never reads a handled command a second time.
    const now = store.get(key);
    const cursor = now.ok ? now.value?.commentCursor : undefined;
    const labelCursor = now.ok ? now.value?.labelCursor : undefined;
    const turn = waiting.has(key.number);
    const lastAction = lastActions.get(key.number);
    const status = JSON.stringify({ state, usage: shown, cursor, labelCursor, turn, lastAction });
    let ok = true;
    if (always || written.get(key.number) !== status) {
      ok = await writeStatus(key, state, shown, turn);
      if (ok) {
        written.set(key.number, status);
      }
    }
    return { status: ok, label: await setStateLabel(key, state) };
  }

  /**
   * Looks at the pull request of every issue that waits for a maintainer to
   * merge it, and ends the runs of those that were merged, or closed without
   * merging (ADR-0024). The issues come from the store, not from the last
   * poll: merging the pull request closes its issue, which takes it off the
   * list. A lookup that fails is said once, and done again at the next check.
   */
  async function checkPulls(): Promise<void> {
    const tracked = store.list(fullName);
    if (!tracked.ok) {
      print(`✗ ${tracked.error}`);
      return;
    }
    for (const issue of tracked.value) {
      if (issue.state.kind === "awaiting-pr-approval") {
        await checkPull({ repo: fullName, number: issue.number }, issue.pull);
      }
    }
    await reportEnded();
  }

  /**
   * Writes the end of the runs in `ended` on their issues, until GitHub has
   * taken it: no poll looks at a closed issue, so nothing else would.
   */
  async function reportEnded(): Promise<void> {
    for (const number of ended) {
      const key = { repo: fullName, number };
      const stored = store.get(key);
      if (!stored.ok || stored.value === undefined) {
        ended.delete(number);
        continue;
      }
      const shown = await report(key, stored.value.state);
      if (shown.status && shown.label) {
        ended.delete(number);
        if (current?.some((issue) => issue.number === number) !== true) {
          forget(number);
        }
      }
    }
  }

  /**
   * Ends the issue's run when its pull request was merged or closed; leaves
   * it waiting otherwise. `known` is the pull request the store has for it:
   * one tracked before 1.4, or restored, gets its number here.
   */
  async function checkPull(key: IssueKey, known: number | undefined): Promise<void> {
    const token = await tokens.get(repo, { pull_requests: "read" });
    const pull = token.ok ? await readPullOutcome(token.value.token, repo, key.number, deps.fetch) : token;
    if (!pull.ok) {
      if (pullProblems.get(key.number) !== pull.error) {
        print(`! #${key.number}: cannot tell whether its pull request was merged: ${pull.error}`);
        pullProblems.set(key.number, pull.error);
      }
      return;
    }
    pullProblems.delete(key.number);
    if (pull.value !== undefined && pull.value.number !== known) {
      remember(key, { pull: pull.value.number });
    }
    if (pull.value === undefined || pull.value.outcome === "open") {
      return;
    }
    const { endedAtMs } = pull.value;
    const merged = pull.value.outcome === "merged";
    const applied = store.apply(key, merged ? { type: "pr.merged" } : { type: "pr.closed", pull: pull.value.number }, {
      source: "pull-request",
      // When GitHub says, not when it was seen: nothing may have run for days.
      ...(endedAtMs === undefined ? {} : { atMs: endedAtMs }),
    });
    if (!applied.ok) {
      print(`✗ #${key.number}: ${applied.error}`);
      return;
    }
    print(`  #${key.number}: pull request #${pull.value.number} was ${merged ? "merged" : "closed without merging"} [${applied.value.state.kind}]`);
    ended.add(key.number);
  }

  /**
   * Gives the issue the label of its state and removes any other state
   * label, unless this process gave it that label already. A label that
   * cannot be set is said once and tried again at the next poll that looks
   * at the issue; it never holds up the issue itself. Returns whether the
   * issue has the label it should.
   */
  async function setStateLabel(key: IssueKey, state: IssueState): Promise<boolean> {
    const wanted = stateLabel(state);
    if (labelled.has(key.number) && labelled.get(key.number) === wanted) {
      return true;
    }
    const token = await tokens.get(repo, { issues: "write" });
    const family = STATE_LABELS.map((label) => label.name);
    const set = token.ok ? await setIssueLabel(token.value.token, repo, key.number, { wanted, family }, deps.fetch) : token;
    if (set.ok) {
      labelled.set(key.number, wanted);
      labelProblems.delete(key.number);
      return true;
    }
    sayLabelProblem(key, `! #${key.number}: could not ${wanted === undefined ? "remove its state label" : `set its state label ${wanted}`}: ${set.error}`);
    return false;
  }

  /**
   * Creates the repository's labels, with their colours and descriptions,
   * before anything is read: the one that starts a run has to be there for
   * someone to add it. One that exists already is left as it is. A refusal
   * is said once and tried again at the next poll; it holds nothing up.
   */
  async function createOurLabels(): Promise<void> {
    const token = await tokens.get(repo, { issues: "write" });
    const created = token.ok ? await createLabels(token.value.token, repo, greenwrightLabels(label), deps.fetch) : token;
    if (!created.ok) {
      if (labelsProblem !== created.error) {
        print(`! could not create Greenwright's labels: ${created.error}`);
        labelsProblem = created.error;
      }
      return;
    }
    labelsCreated = true;
    if (created.value.created.length > 0) {
      print(`Created ${created.value.created.length} of Greenwright's labels in ${fullName}`);
    }
  }

  /** Prints a problem with an issue's state label, unless it is what was said last time for that issue. */
  function sayLabelProblem(key: IssueKey, text: string): void {
    if (labelProblems.get(key.number) !== text) {
      print(text);
      labelProblems.set(key.number, text);
    }
  }

  /**
   * Frees the issue when its lease was left behind by a Greenwright process
   * on this machine that no longer runs (a crash, a closed terminal), so
   * the work carries on now rather than once the lease runs out. The build
   * then resumes from what it already pushed.
   */
  function takeOverLeftBehind(key: IssueKey): void {
    const stored = store.get(key);
    const lease = stored.ok ? stored.value?.lease : undefined;
    if (lease === undefined || !isLeftBehind(lease.holder, holder, isRunning)) return;
    const released = store.release(key, lease.holder);
    if (released.ok) {
      print(`↻ #${key.number}: took the issue over from ${lease.holder}, a Greenwright process on this machine that is no longer running`);
    }
  }

  /**
   * Tracks an issue the store does not know from the record in its status
   * comment, if it has one: the state it was in, its comment cursor and what
   * it has used. Returns the state's kind, undefined when there is no record
   * to restore from (the issue is new), or "failed" after printing why.
   */
  async function restoreFromRecord(key: IssueKey, readToken: string): Promise<string | undefined> {
    const found = await findStatusRecord({ token: readToken, repo, issue: key.number, appSlug }, deps.fetch);
    if (!found.ok) {
      print(`✗ #${key.number}: cannot read its status comment: ${found.error}`);
      return "failed";
    }
    if (found.value === undefined) return undefined;
    const record = decodeIssueRecord(found.value);
    if (record === undefined) {
      // Written by a later version, or changed by hand: starting again is
      // safe (nothing is approved twice), if slower.
      print(`! #${key.number}: its status comment holds a record this version cannot read; starting it again`);
      return undefined;
    }
    const restored = store.restore(key, record);
    if (!restored.ok) {
      print(`✗ #${key.number}: ${restored.error}`);
      return "failed";
    }
    return restored.value.state.kind;
  }

  /** What the issue's runs have used so far, or undefined when it cannot be read. */
  function usageOf(key: IssueKey): Usage | undefined {
    const stored = store.get(key);
    return stored.ok ? stored.value?.usage : undefined;
  }

  /**
   * Lets the agents work on the issue until it waits; returns where it
   * ended, or undefined after printing why not. An issue whose agents would
   * work needs a run slot first: without a free one it stays where it is,
   * waiting for its turn, which it says once.
   */
  async function advance(key: IssueKey): Promise<IssueState | undefined> {
    takeOverLeftBehind(key);
    const stored = store.get(key);
    if (!stored.ok || stored.value === undefined) {
      print(`✗ #${key.number}: ${stored.ok ? "not tracked" : stored.error}`);
      return undefined;
    }
    if (!WORKING.has(stored.value.state.kind)) {
      waiting.delete(key.number);
      return await work(key);
    }
    const release = slots.take();
    if (release === undefined) {
      if (!waiting.has(key.number)) {
        print(`    #${key.number}: waits for its turn (${slots.inUse()} of ${slots.max} run slots in use)`);
        waiting.add(key.number);
      }
      return stored.value.state;
    }
    waiting.delete(key.number);
    try {
      return await work(key);
    } finally {
      release();
    }
  }

  /** Runs the agents on the issue until it waits; returns where it ended, or undefined after printing why not. */
  async function work(key: IssueKey): Promise<IssueState | undefined> {
    const before = usageOf(key);
    const stop = new AbortController();
    atWork.set(key.number, stop);
    let run;
    try {
      run = await runUntilIdle(store, key, agents, {
        ...stepOptions,
        signal: AbortSignal.any([stop.signal, deps.signal]),
        // GitHub follows every step: one can take an hour. What cannot be
        // written now is written when the agents are done.
        onWorking: (state) => report(key, state),
      });
    } finally {
      atWork.delete(key.number);
    }
    // Whatever the run did, the runs it opened counted; the one that took
    // the issue across 80% of its budget says so, once.
    const after = usageOf(key);
    const limits = stepOptions.runs?.limits;
    if (limits !== undefined && before !== undefined && after !== undefined) {
      const warning = budgetWarning(before, after, limits);
      if (warning !== undefined) print(`⚠ #${key.number}: ${warning}`);
    }
    if (!run.ok) {
      print(`✗ #${key.number}: ${run.error}`);
      return undefined;
    }
    const [firstMove] = run.value.moves;
    if (firstMove !== undefined) {
      const path = [firstMove.from, ...run.value.moves.map((move) => move.to)].map((state) => state.kind);
      print(`    #${key.number}: ${path.join(" → ")}`);
    }
    if (deps.signal.aborted && WORKING.has(run.value.state.kind)) {
      print(`    #${key.number}: stopped in ${run.value.state.kind}; the next start goes on from there`);
    }
    return run.value.state;
  }

  /**
   * Reads the issue's new comments and carries out the /wright commands in
   * them, oldest first. Returns whether any command moved the issue and
   * whether someone asked for the status, or undefined after printing why
   * the comments could not be read (they are then read again next time).
   */
  async function readCommands(key: IssueKey, readToken: string, issueAuthor: string): Promise<{ moved: boolean; statusRequested: boolean } | undefined> {
    const stored = store.get(key);
    if (!stored.ok || stored.value === undefined) {
      print(`✗ #${key.number}: ${stored.ok ? "not tracked" : stored.error}`);
      return undefined;
    }
    const comments = await listNewComments(readToken, repo, key.number, stored.value.commentCursor, deps.fetch);
    if (!comments.ok) {
      print(`✗ #${key.number}: ${comments.error}`);
      return undefined;
    }

    let moved = false;
    let statusRequested = false;
    for (const comment of comments.value) {
      const outcome = await carryOut(key, comment, readToken, issueAuthor);
      if (outcome === undefined) {
        // Could not decide (say, GitHub did not answer the permission check):
        // stop here, without moving the cursor, and read this comment again.
        return undefined;
      }
      // The cursor moves past the comment before the reaction is added: a
      // reaction that fails is only cosmetic, but a command carried out
      // twice would not be.
      const advanced = store.advanceCommentCursor(key, { afterId: comment.id, since: comment.createdAt });
      if (!advanced.ok) {
        print(`✗ #${key.number}: ${advanced.error}`);
        return undefined;
      }
      if (outcome.note !== undefined) {
        print(outcome.note);
      }
      if (outcome.reaction !== undefined) {
        await react(key.number, comment.id, outcome.reaction);
      }
      moved ||= outcome.moved;
      statusRequested ||= outcome.statusRequested;
    }
    return { moved, statusRequested };
  }

  /** What one comment asks for, and whether it is carried out. Undefined when it cannot be decided now. */
  async function carryOut(
    key: IssueKey,
    comment: NewComment,
    readToken: string,
    issueAuthor: string,
  ): Promise<{ note?: string; reaction?: Reaction; moved: boolean; statusRequested: boolean } | undefined> {
    const nothing = { moved: false, statusRequested: false };
    // Greenwright's own comments (its status comment, for one) are never commands.
    if (comment.author === `${appSlug}[bot]`) {
      return nothing;
    }
    const who = printable(comment.author);
    const parsed = parseCommand(comment.body);
    if (!parsed.ok) {
      if (parsed.error.reason !== "no-command") {
        return { ...nothing, reaction: "confused", note: `  #${key.number}: could not read the command from ${who} (${parsed.error.reason})` };
      }
      // An ordinary comment. From the issue's author, while intake waits for
      // answers, it is the answer: intake reads the issue again. Anyone
      // else's comment is read with the issue then, but moves nothing.
      const stored = store.get(key);
      const waiting = stored.ok && stored.value?.state.kind === "needs-info";
      if (!waiting || comment.author.toLowerCase() !== issueAuthor.toLowerCase()) {
        return nothing;
      }
      const replied = store.apply(key, { type: "reporter.replied" }, { source: "comment", actor: comment.author });
      return replied.ok
        ? { moved: true, statusRequested: false, note: `  #${key.number}: ${who} answered: reading the issue again [${replied.value.state.kind}]` }
        : { ...nothing, note: `  #${key.number}: ${replied.error}` };
    }

    const { name } = parsed.command;
    const action = commandAction(parsed.command);
    const access = await getRepoAccess(readToken, repo, comment.author, deps.fetch);
    if (!access.ok) {
      print(`✗ #${key.number}: ${access.error}`);
      return undefined;
    }
    const allowed = action.requires === "write" ? access.value.canWrite : access.value.canTriage;
    if (!allowed) {
      return {
        ...nothing,
        reaction: "-1",
        note: `  #${key.number}: /wright ${name} from ${who} refused: it needs ${action.requires} permission (${printable(access.value.role)})`,
      };
    }
    if (action.event === undefined) {
      return { moved: false, statusRequested: true, reaction: "+1", note: `  #${key.number}: /wright ${name} from ${who}` };
    }
    const applied = store.apply(key, action.event, { source: "comment", actor: comment.author });
    if (!applied.ok) {
      return { ...nothing, reaction: "-1", note: `  #${key.number}: /wright ${name} from ${who} refused: ${applied.error}` };
    }
    return {
      moved: true,
      statusRequested: false,
      reaction: "+1",
      note: `  #${key.number}: /wright ${name} from ${who} carried out [${applied.value.state.kind}]`,
    };
  }

  /**
   * Reads the labels added to the issue since its label cursor and carries
   * out the action labels among them, oldest first (ADR-0023). Each is
   * decided, then the cursor moves past it, then the label is removed: a
   * crash can at worst leave a handled label in place, never carry one out
   * twice. Returns whether any moved the issue, or undefined after printing
   * why the labels could not be read (they are read again next time).
   */
  async function readActionLabels(key: IssueKey, readToken: string): Promise<{ moved: boolean } | undefined> {
    const stored = store.get(key);
    if (!stored.ok || stored.value === undefined) {
      print(`✗ #${key.number}: ${stored.ok ? "not tracked" : stored.error}`);
      return undefined;
    }
    const events = await listNewLabelEvents(readToken, repo, key.number, stored.value.labelCursor, deps.fetch);
    if (!events.ok) {
      print(`✗ #${key.number}: ${events.error}`);
      return undefined;
    }
    let moved = false;
    for (const event of events.value) {
      const action = actionOfLabel(event.label);
      // Any other label, and one Greenwright added itself, is no action.
      const counts = action !== undefined && event.actor !== `${appSlug}[bot]`;
      const outcome = counts ? await carryOutLabel(key, event, action, readToken) : { moved: false };
      if (outcome === undefined) {
        // Could not decide (GitHub did not answer, say): read it again next time.
        return undefined;
      }
      const advanced = store.advanceLabelCursor(key, { afterId: event.id, since: event.createdAt });
      if (!advanced.ok) {
        print(`✗ #${key.number}: ${advanced.error}`);
        return undefined;
      }
      if (outcome.note !== undefined) {
        print(outcome.note);
      }
      if (outcome.lastAction !== undefined) {
        lastActions.set(key.number, outcome.lastAction);
      }
      if (counts) {
        await removeActionLabel(key, event.label);
      }
      moved ||= outcome.moved;
    }
    return { moved };
  }

  /**
   * What one action label asks for, and whether it is carried out: only for
   * someone with write permission, read now, as for a command. Undefined
   * when it cannot be decided now.
   */
  async function carryOutLabel(
    key: IssueKey,
    event: LabelEvent,
    action: "approve" | "revise" | "retry" | "cancel",
    readToken: string,
  ): Promise<{ note?: string; lastAction?: string; moved: boolean } | undefined> {
    const name = event.label;
    const who = printable(event.actor);
    const refuse = (reason: string) => ({
      moved: false,
      note: `  #${key.number}: ${name} from ${who} refused: ${reason}`,
      lastAction: `\`${name}\` from ${who} refused: ${reason}`,
    });
    const access = await getRepoAccess(readToken, repo, event.actor, deps.fetch);
    if (!access.ok) {
      print(`✗ #${key.number}: ${access.error}`);
      return undefined;
    }
    if (!access.value.canWrite) {
      return refuse(`it needs write permission (${printable(access.value.role)})`);
    }
    const stored = store.get(key);
    if (!stored.ok || stored.value === undefined) {
      print(`✗ #${key.number}: ${stored.ok ? "not tracked" : stored.error}`);
      return undefined;
    }
    const state = stored.value.state;

    let command: IssueEvent;
    if (action === "approve" || action === "revise") {
      if (state.kind !== "awaiting-spec-approval") {
        return refuse(`no spec waits for approval [${state.kind}]`);
      }
      // What the person saw: the spec comment as it was when they added
      // the label. Both times are GitHub's, so no clock here can disagree.
      const spec = await findMarkedComment({ token: readToken, repo, issue: key.number, appSlug }, "spec", deps.fetch);
      if (!spec.ok) {
        print(`✗ #${key.number}: ${spec.error}`);
        return undefined;
      }
      const changed = spec.value?.updatedAt;
      if (changed === undefined) {
        return refuse("there is no spec comment it could be about");
      }
      if (!(Date.parse(event.createdAt) > Date.parse(changed))) {
        return refuse(
          action === "approve"
            ? "it was added before the spec last changed; add it again to approve the spec as it is now"
            : "it was added before the spec last changed; add it again to revise the spec as it is now",
        );
      }
      if (action === "approve") {
        command = { type: "command.approve", specHash: state.specHash };
      } else {
        const notes = await reviseNotes(key, event, changed, readToken);
        if (notes === undefined) {
          return undefined;
        }
        if (notes === "") {
          return refuse("write your notes in a comment first, then add the label again");
        }
        if (notes.length > MAX_REVISE_NOTES) {
          return refuse(`the notes in your comments are longer than ${MAX_REVISE_NOTES.toLocaleString("en-US")} characters`);
        }
        command = { type: "command.revise", notes };
      }
    } else {
      command = { type: action === "retry" ? "command.retry" : "command.cancel" };
    }

    const applied = store.apply(key, command, { source: "label", actor: event.actor });
    if (!applied.ok) {
      return refuse(applied.error);
    }
    const done = { approve: "approved", revise: "revision asked", retry: "retried", cancel: "cancelled" }[action];
    return {
      moved: true,
      note: `  #${key.number}: ${name} from ${who} carried out [${applied.value.state.kind}]`,
      lastAction: `${done} by ${who} with the \`${name}\` label`,
    };
  }

  /**
   * The notes for wright:revise: the comments its adder wrote after the spec
   * last changed and before adding the label, oldest first, leaving out
   * comments that are /wright commands. Undefined after printing why the
   * comments could not be read.
   */
  async function reviseNotes(key: IssueKey, event: LabelEvent, specChanged: string, readToken: string): Promise<string | undefined> {
    const comments = await listNewComments(readToken, repo, key.number, { afterId: 0, since: specChanged }, deps.fetch);
    if (!comments.ok) {
      print(`✗ #${key.number}: ${comments.error}`);
      return undefined;
    }
    const after = Date.parse(specChanged);
    const until = Date.parse(event.createdAt);
    return comments.value
      .filter((comment) => comment.author.toLowerCase() === event.actor.toLowerCase())
      .filter((comment) => Date.parse(comment.createdAt) > after && Date.parse(comment.createdAt) <= until)
      .filter((comment) => {
        const parsed = parseCommand(comment.body);
        return !parsed.ok && parsed.error.reason === "no-command";
      })
      .map((comment) => comment.body.trim())
      .filter((body) => body !== "")
      .join("\n\n");
  }

  /** Removes a handled action label from the issue. A failure is printed: the action itself stands. */
  async function removeActionLabel(key: IssueKey, label: string): Promise<void> {
    const token = await tokens.get(repo, { issues: "write" });
    const removed = token.ok ? await setIssueLabel(token.value.token, repo, key.number, { wanted: undefined, family: [label] }, deps.fetch) : token;
    if (!removed.ok) {
      print(`! #${key.number}: could not remove the label ${label}: ${removed.error}`);
    }
  }

  /** Adds a reaction to a comment. A failure is printed, and otherwise ignored: the command itself stands. */
  async function react(issueNumber: number, commentId: number, reaction: Reaction): Promise<void> {
    const token = await tokens.get(repo, { issues: "write" });
    const reacted = token.ok ? await reactToComment(token.value.token, repo, commentId, reaction, deps.fetch) : token;
    if (!reacted.ok) {
      print(`✗ #${issueNumber}: could not react to comment ${commentId}: ${reacted.error}`);
    }
  }

  /** Writes the issue's status comment, with the cost so far when it is known, while holding its lease. */
  async function writeStatus(key: IssueKey, state: IssueState, usage: Usage | undefined, turn: boolean): Promise<boolean> {
    const lease = store.acquire(key, holder, LEASE_MS);
    if (!lease.ok) {
      print(`✗ #${key.number}: ${lease.error}`);
      return false;
    }
    try {
      const token = await tokens.get(repo, { issues: "write" });
      if (!token.ok) {
        print(`✗ #${key.number}: ${token.error}`);
        return false;
      }
      const run = randomBytes(4).toString("hex");
      const target = { token: token.value.token, repo, issue: key.number, appSlug };
      const stored = store.get(key);
      // What the store knows of the issue, kept in the comment (ADR-0007).
      const record =
        stored.ok && stored.value !== undefined
          ? encodeIssueRecord({ state, commentCursor: stored.value.commentCursor, labelCursor: stored.value.labelCursor, usage: stored.value.usage })
          : undefined;
      const result = await upsertStatusComment(
        target,
        run,
        statusFor(state, usage, stepOptions.runs?.limits, turn ? { maxRuns: slots.max } : undefined, lastActions.get(key.number)),
        deps.fetch,
        record,
      );
      if (!result.ok) {
        print(`✗ #${key.number}: ${result.error}`);
        return false;
      }
      print(`    status comment ${result.value.created ? "posted" : "updated"} on #${key.number}`);
      return true;
    } finally {
      store.release(key, holder);
    }
  }

  /** Prints a note about an issue that is not tracked, unless it is the same as last time. */
  function note(issue: LabelledIssue, text: string): void {
    if (notes.get(issue.number) !== text) {
      print(text);
      notes.set(issue.number, text);
    }
  }
}

/** The model the host config gives `agent`, if the repository allows its provider; for the run broker. */
function modelOf(config: HostConfig, agent: Parameters<typeof agentModel>[1], allowedProviders: readonly string[]) {
  const model = agentModel(config, agent, allowedProviders);
  return model.ok ? { ok: true as const, value: model.value.model } : { ok: false as const, error: model.errors.map((error) => error.message).join("; ") };
}

/** One line about an issue; everything that came from GitHub is made safe to print. */
function describeIssue(issue: LabelledIssue): string {
  return `#${issue.number} ${printable(issue.title)} (by ${printable(issue.author)}) ${printable(issue.url)}`;
}

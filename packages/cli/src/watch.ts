// `greenwright watch`: polls one repository for issues with the trigger label.
// An issue whose label was added by someone with triage permission or more is
// tracked in the store; the agents work on it until it waits for a person,
// and its status comment says where it is. Any other label is ignored.
// It only works for a repository that both the host config lists and that has
// its own .greenwright/config.yml (the double opt-in); the merge of the two
// decides the gates, such as whether specs wait for approval.
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import {
  appIssuer,
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_STORE_PATH,
  agentModel,
  agentsReady,
  modelPricesFrom,
  privateKeyPathFrom,
  readAnthropicKey,
  readHostConfig,
  readPrivateKey,
  resolveHomePath,
  type HostConfig,
} from "@greenwright/config";
import { parseCommand } from "@greenwright/commands";
import {
  commandAction,
  createStubAgents,
  leaseHolderName,
  openStore,
  budgetWarning,
  decodeIssueRecord,
  encodeIssueRecord,
  isLeftBehind,
  runUntilIdle,
  type Agents,
  type IssueKey,
  type IssueState,
  type StepOptions,
  type Usage,
} from "@greenwright/core";
import {
  checkLabelTrust,
  createAppJwt,
  createAppMinter,
  CHECK_PERMISSIONS,
  createTokenStore,
  deleteIssueBranch,
  findIssuePull,
  findMarkedComment,
  findStatusRecord,
  getApp,
  getDefaultBranch,
  getIssue,
  getRepoAccess,
  listLabelledIssues,
  listNewComments,
  openPullRequest,
  readFilesAt,
  readIssueBranch,
  readReviewFindings,
  PULL_REQUEST_PERMISSIONS,
  postPullReview,
  publishCheckRun,
  pushCommit,
  reactToComment,
  readRepoFile,
  upsertMarkedComment,
  upsertStatusComment,
  type LabelledIssue,
  type NewComment,
  type Reaction,
  type RepoRef,
} from "@greenwright/github";
import type { Limits, MergeResult } from "@greenwright/policy";
import { describeRuntime, runProcess, type RunProcess } from "@greenwright/sandbox";
import type { IntakeIssue } from "@greenwright/agents";
import { compareIssues } from "./changes.js";
import { createBaselineAgent } from "./baseline-agent.js";
import { createBuildAgent } from "./build-agent.js";
import { createReviewAgent } from "./review-agent.js";
import { createIntakeAgent } from "./intake-agent.js";
import { createSpecAgent } from "./spec-agent.js";
import type { CheckDeps } from "./check.js";
import { describeLimitChanges, repoLimits } from "./limits.js";
import { statusFor } from "./status-text.js";
import { proxyInstance, startProxies, type ProxiesOutcome, type ProxiesRequest, type RunningProxies } from "./proxies.js";
import { createProxyBroker } from "./run-broker.js";
import { printable } from "./terminal.js";

/** What `greenwright watch` needs from the outside world. */
export type WatchDeps = CheckDeps & {
  /** Waits `ms` milliseconds, or less if `signal` is aborted. Tests pass one that does not wait. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Aborted when the user presses Ctrl+C. */
  readonly signal: AbortSignal;
  /** This process's name in leases; made from the host and process id unless given (tests give one). */
  readonly leaseHolder?: string;
  /** Whether a process id is in use on this machine; asks the system unless given (tests give one). */
  readonly isRunning?: (pid: number) => boolean;
  /** The agents that work on issues; the stand-ins unless given (tests give others). */
  readonly agents?: Agents;
  /** Runs the container runtime's command line; runProcess unless given. */
  readonly run?: RunProcess;
  /** Starts both proxies; startProxies unless given (tests give a fake). */
  readonly startProxies?: (request: ProxiesRequest) => Promise<ProxiesOutcome>;
};

/** What `greenwright watch` was asked to do. */
export interface WatchOptions {
  readonly repo: RepoRef;
  /** The trigger label. */
  readonly label: string;
  /** Time between polls while all is well. */
  readonly intervalMs: number;
}

/**
 * After a failed poll, wait at least a minute, doubling with every further
 * failure up to 15 minutes: GitHub's own advice when it gives no retry-after.
 */
const FIRST_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;

/** How often watch reads the repository's config again: every this many polls. */
export const CONFIG_CHECK_POLLS = 5;

/** How long this process holds an issue while it writes the issue's status. */
const LEASE_MS = 5 * 60_000;

/** Runs `greenwright watch` until `deps.signal` is aborted; returns the exit code. */
export async function runWatch(deps: WatchDeps, options: WatchOptions): Promise<number> {
  const { print, signal } = deps;
  const { repo, label } = options;
  const fullName = `${repo.owner}/${repo.name}`;

  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    for (const error of config.errors) {
      print(`✗ Host config${error.path === "" ? "" : ` (${error.path})`}: ${error.message}`);
    }
    return 1;
  }
  const hostConfig = config.value;
  // The client ID when the config has it (appIssuer), as GitHub recommends.
  const appId = appIssuer(hostConfig.github);
  const keyPath = privateKeyPathFrom(deps.env, config.value.github.private_key_path);
  const key = await readPrivateKey(keyPath, { home: deps.home });
  if (!key.ok) {
    for (const error of key.errors) {
      print(`✗ Private key: ${error.message}`);
    }
    return 1;
  }

  // Greenwright's memory: issues seen here are tracked, and survive a restart.
  const opened = await openStore(resolveHomePath(DEFAULT_STORE_PATH, deps.home) ?? DEFAULT_STORE_PATH);
  if (!opened.ok) {
    print(`✗ Store: ${opened.error}`);
    return 1;
  }
  const store = opened.value;
  // Started once the limits are known, when every agent has a model; stopped
  // however watching ends.
  let proxies: RunningProxies | undefined;

  try {
    // Who Greenwright is on GitHub: its comments are written by "<slug>[bot]",
    // which is how it recognises its own status comments.
    const jwt = createAppJwt(appId, key.value, Date.now());
    const app = jwt.ok ? await getApp(jwt.value, deps.fetch) : jwt;
    if (!app.ok) {
      print(`✗ ${app.error}`);
      return 1;
    }
    const appSlug = app.value.slug;
    const holder = deps.leaseHolder ?? leaseHolderName(hostname(), process.pid, randomBytes(4).toString("hex"));
    const isRunning = deps.isRunning ?? processIsRunning;

    // The stand-ins, until startRuns gives intake its real agent.
    let agents: Agents = deps.agents ?? createStubAgents();

    // Tokens are minted on demand and reused while fresh (Step 10): one that
    // can only read issues for listing and checking, one that can only read
    // files for the repository's config, and one that can write issues, used
    // only for the status comment and reactions.
    const tokens = createTokenStore(createAppMinter({ appId, privateKey: key.value }, deps.fetch));

    // The limits for this repository: the host's, tightened by the
    // repository's config. Read when watching starts, and again every
    // CONFIG_CHECK_POLLS polls (reloadConfig), so a merged change to the
    // config applies without a restart.
    let limits = await loadLimits();
    if (limits === undefined) {
      return 1;
    }
    const runs = await startRuns(limits);
    if (runs === "stop") {
      return 1;
    }
    let stepOptions: StepOptions = { holder, specApproval: limits.specApproval, ...(runs === undefined ? {} : { runs }) };
    // The last reason a changed config could not be used, so it is said once.
    let configProblem: string | undefined;

    print(`Watching ${fullName} for issues labelled "${printable(label)}" (Ctrl+C to stop)`);

    let current: readonly LabelledIssue[] | undefined;
    let etag: string | undefined;
    let failures = 0;

    // What each issue's status comment said when this process last wrote it.
    const written = new Map<number, string>();
    // The last note printed about an issue that is not tracked, so it is not repeated on every change.
    const notes = new Map<number, string>();

    for (let polls = 0; !signal.aborted; polls += 1) {
      // Between polls no agent is working, so the limits can change here.
      if (polls > 0 && polls % CONFIG_CHECK_POLLS === 0) {
        await reloadConfig();
      }
      const problem = await poll();
      if (problem === undefined) {
        failures = 0;
      } else {
        failures += 1;
      }
      const waitMs = failures === 0 ? options.intervalMs : Math.min(FIRST_BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
      if (problem !== undefined) {
        print(`✗ ${problem}; trying again in ${Math.round(waitMs / 1000)}s`);
      }
      await deps.sleep(waitMs, signal);
    }

    print("Stopped watching.");
    return 0;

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
      if (proxies === undefined) {
        const apiKey = await readAnthropicKey(deps.env, { home: deps.home });
        if (!apiKey.ok) {
          for (const error of apiKey.errors) {
            print(`✗ Anthropic API key: ${error.message}`);
          }
          return "stop";
        }
        const start = deps.startProxies ?? ((request: ProxiesRequest) => startProxies({ run: deps.run ?? runProcess, fetch: deps.fetch }, request));
        // Proxies of its own: a watch process for another repository on this
        // machine runs its own, and neither replaces the other's.
        const started = await start({ image, anthropicKey: apiKey.value.key, prices: modelPricesFrom(hostConfig), instance: proxyInstance(options.repo) });
        if (!started.ok) {
          print(`✗ Proxies: ${started.error}`);
          return "stop";
        }
        proxies = started.value;
        print(`✓ Model proxy and egress proxy running (${describeRuntime(proxies.runtime)})`);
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
        const intake = createIntakeAgent({ run, runtime: proxies.runtime, image, model: intakeModel.value, readIssue });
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
            return branch.ok ? await openPullRequest(token.value.token, repo, { ...pull, base: branch.value }, deps.fetch) : branch;
          },
          print,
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
      }
      for (const issue of changes.removed) {
        print(`- no longer labelled: #${issue.number}`);
        written.delete(issue.number);
        notes.delete(issue.number);
      }
      current = list.value.issues;

      if (unfinished > 0) {
        // Forget the ETag, so the next poll fetches the list again and retries
        // the unfinished issues even if nothing on GitHub has changed.
        etag = undefined;
        return `${unfinished} issue(s) could not be handled`;
      }
      etag = list.value.etag;
      return undefined;
    }

    /**
     * Handles one labelled issue: checks the label of an issue that is not
     * tracked yet, lets the agents work on a tracked one until it waits, and
     * keeps its status comment up to date. Returns false when something
     * failed that is worth retrying.
     */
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
          const tracked = store.track(key);
          if (!tracked.ok) {
            print(`✗ #${issue.number}: ${tracked.error}`);
            return false;
          }
          print(`+ picked up: ${describeIssue(issue)} [${tracked.value.state.kind}]; label added by ${printable(actor)} (${printable(role)})`);
        }
      } else if (fresh) {
        print(`  ${describeIssue(issue)} [${stored.value.state.kind}]`);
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
      if (commands.moved) {
        state = await advance(key);
        if (state === undefined) {
          return false;
        }
      }

      // With the proxies, the status shows the cost so far, which only grows
      // when agents run; it is compared too, so a new cost is never left out.
      const usage = runs === undefined ? undefined : store.get(key);
      const shown = usage?.ok === true ? usage.value?.usage : undefined;
      // The comment cursor is part of the record the status comment keeps,
      // so the comment is written again when it moves too: a store rebuilt
      // from it then never reads a handled command a second time.
      const now = store.get(key);
      const cursor = now.ok ? now.value?.commentCursor : undefined;
      const status = JSON.stringify({ state, usage: shown, cursor });
      if (!commands.statusRequested && written.get(issue.number) === status) {
        return true;
      }
      const ok = await writeStatus(key, state, shown);
      if (ok) {
        written.set(issue.number, status);
      }
      return ok;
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

    /** Lets the agents work on the issue until it waits; returns where it ended, or undefined after printing why not. */
    async function advance(key: IssueKey): Promise<IssueState | undefined> {
      takeOverLeftBehind(key);
      const before = usageOf(key);
      const run = await runUntilIdle(store, key, agents, stepOptions);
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
        const replied = store.apply(key, { type: "reporter.replied" });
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
      const applied = store.apply(key, action.event);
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

    /** Adds a reaction to a comment. A failure is printed, and otherwise ignored: the command itself stands. */
    async function react(issueNumber: number, commentId: number, reaction: Reaction): Promise<void> {
      const token = await tokens.get(repo, { issues: "write" });
      const reacted = token.ok ? await reactToComment(token.value.token, repo, commentId, reaction, deps.fetch) : token;
      if (!reacted.ok) {
        print(`✗ #${issueNumber}: could not react to comment ${commentId}: ${reacted.error}`);
      }
    }

    /** Writes the issue's status comment, with the cost so far when it is known, while holding its lease. */
    async function writeStatus(key: IssueKey, state: IssueState, usage: Usage | undefined): Promise<boolean> {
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
            ? encodeIssueRecord({ state, commentCursor: stored.value.commentCursor, usage: stored.value.usage })
            : undefined;
        const result = await upsertStatusComment(target, run, statusFor(state, usage, stepOptions.runs?.limits), deps.fetch, record);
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
  } finally {
    // However watching ends, the proxies are removed (with them, every run
    // token they issued) and the database is closed properly.
    if (proxies !== undefined) {
      await proxies.stop();
      print("Stopped the proxies.");
    }
    store.close();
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

/**
 * Whether a process id is in use on this machine. Signal 0 checks without
 * sending anything; EPERM means it runs, as another user.
 */
function processIsRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

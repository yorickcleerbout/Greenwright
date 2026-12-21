// `greenwright watch`: one repository, watched by one process (Section
// 4): the host config, the App's key and the store, opened once, around the
// repository's watcher (repo-watcher.ts), polled until Ctrl+C.
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import {
  appIssuer,
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_STORE_PATH,
  privateKeyPathFrom,
  readHostConfig,
  readPrivateKey,
  resolveHomePath,
} from "@greenwright/config";
import { leaseHolderName, openStore, type Agents } from "@greenwright/core";
import { createAppJwt, createAppMinter, createTokenStore, getApp, type RepoRef } from "@greenwright/github";
import type { RunProcess } from "@greenwright/sandbox";
import type { CheckDeps } from "./check.js";
import { proxyInstance, type ProxiesOutcome, type ProxiesRequest } from "./proxies.js";
import { createProxyHost } from "./proxy-host.js";
import { createRepoWatcher } from "./repo-watcher.js";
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
  // however watching ends. Proxies of its own: a watch process for another
  // repository on this machine runs its own, and neither replaces the other's.
  const proxyHost = createProxyHost({ ...deps, print }, hostConfig, proxyInstance(options.repo));

  try {
    // Who Greenwright is on GitHub: its comments are written by "<slug>[bot]",
    // which is how it recognises its own status comments.
    const jwt = createAppJwt(appId, key.value, Date.now());
    const app = jwt.ok ? await getApp(jwt.value, deps.fetch) : jwt;
    if (!app.ok) {
      print(`✗ ${app.error}`);
      return 1;
    }
    const watcher = createRepoWatcher(
      {
        deps,
        hostConfig,
        store,
        tokens: createTokenStore(createAppMinter({ appId, privateKey: key.value }, deps.fetch)),
        proxyHost,
        appSlug: app.value.slug,
        holder: deps.leaseHolder ?? leaseHolderName(hostname(), process.pid, randomBytes(4).toString("hex")),
        isRunning: deps.isRunning ?? processIsRunning,
      },
      repo,
      label,
    );
    if (!(await watcher.start())) {
      return 1;
    }

    print(`Watching ${fullName} for issues labelled "${printable(label)}" (Ctrl+C to stop)`);

    let failures = 0;
    for (let polls = 0; !signal.aborted; polls += 1) {
      // Between polls no agent is working, so the limits can change here.
      if (polls > 0 && polls % CONFIG_CHECK_POLLS === 0) {
        await watcher.reloadConfig();
      }
      const problem = await watcher.poll();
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
  } finally {
    // However watching ends, the proxies are removed (with them, every run
    // token they issued) and the database is closed properly.
    await proxyHost.stop();
    store.close();
  }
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

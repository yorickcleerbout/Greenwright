// What a Greenwright process opens once, whatever it serves: the host config,
// the App's key and identity, the store, the tokens and the proxies (Section
// 3.1). `greenwright watch` puts one repository's watcher on top of it,
// `greenwright start` one watcher per listed repository.
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import {
  appIssuer,
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_STORE_PATH,
  maxConcurrentRuns,
  privateKeyPathFrom,
  readHostConfig,
  readPrivateKey,
  resolveHomePath,
} from "@greenwright/config";
import { leaseHolderName, openStore } from "@greenwright/core";
import { createAppJwt, createAppMinter, createTokenStore, getApp } from "@greenwright/github";
import { createProxyHost } from "./proxy-host.js";
import { createRunSlots } from "./run-slots.js";
import type { RepoWatcher, WatchProcess } from "./repo-watcher.js";
import type { WatchDeps } from "./watch.js";

/**
 * After a failed poll, wait at least a minute, doubling with every further
 * failure up to 15 minutes: GitHub's own advice when it gives no retry-after.
 */
const FIRST_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;

/** How often a watcher reads its repository's config again: every this many polls. */
export const CONFIG_CHECK_POLLS = 5;

/** How often a watcher looks at the pull requests that wait for a maintainer: every this many polls. */
export const PULL_CHECK_POLLS = 5;

/** The process, opened: what every watcher shares, and how to close it. */
export interface OpenedProcess {
  readonly shared: Omit<WatchProcess, "deps">;
  /** Stops the proxies, if they were started, and closes the store. */
  close(): Promise<void>;
}

/**
 * Opens the process: reads the host config and the App's key, opens the
 * store, and asks GitHub who the App is. The proxies, named after
 * `instance`, start the first time an agent needs a model. Returns undefined
 * after printing why the process cannot run.
 */
export async function openWatchProcess(deps: WatchDeps, instance: string): Promise<OpenedProcess | undefined> {
  const { print } = deps;
  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    for (const error of config.errors) {
      print(`✗ Host config${error.path === "" ? "" : ` (${error.path})`}: ${error.message}`);
    }
    return undefined;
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
    return undefined;
  }

  // Greenwright's memory: issues seen here are tracked, and survive a restart.
  const opened = await openStore(resolveHomePath(DEFAULT_STORE_PATH, deps.home) ?? DEFAULT_STORE_PATH);
  if (!opened.ok) {
    print(`✗ Store: ${opened.error}`);
    return undefined;
  }
  const store = opened.value;
  // Started once the limits are known, when every agent has a model; stopped
  // when the process closes.
  const proxyHost = createProxyHost(deps, hostConfig, instance);
  // However the process ends, the proxies are removed (with them, every run
  // token they issued) and the database is closed properly.
  const close = async () => {
    await proxyHost.stop();
    store.close();
  };

  // Who Greenwright is on GitHub: its comments are written by "<slug>[bot]",
  // which is how it recognises its own status comments.
  const jwt = createAppJwt(appId, key.value, Date.now());
  const app = jwt.ok ? await getApp(jwt.value, deps.fetch) : jwt;
  if (!app.ok) {
    print(`✗ ${app.error}`);
    await close();
    return undefined;
  }
  return {
    shared: {
      hostConfig,
      store,
      tokens: createTokenStore(createAppMinter({ appId, privateKey: key.value }, deps.fetch)),
      proxyHost,
      appSlug: app.value.slug,
      holder: deps.leaseHolder ?? leaseHolderName(hostname(), process.pid, randomBytes(4).toString("hex")),
      isRunning: deps.isRunning ?? processIsRunning,
      // The cap on agent work, across every repository this process serves.
      slots: createRunSlots(maxConcurrentRuns(hostConfig)),
    },
    close,
  };
}

/** How a watcher is polled. */
export interface PollDeps {
  readonly print: (line: string) => void;
  /** Waits `ms` milliseconds, or less if `signal` is aborted. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

/**
 * Polls `watcher` every `intervalMs` until `signal` is aborted, reading its
 * repository's config again every CONFIG_CHECK_POLLS polls, looking at its
 * waiting pull requests every PULL_CHECK_POLLS, and backing off after a
 * failed poll.
 */
export async function pollRepo(watcher: RepoWatcher, deps: PollDeps, signal: AbortSignal, intervalMs: number): Promise<void> {
  let failures = 0;
  // From the first poll on: a pull request may have been merged while nothing ran.
  let pullsDue = true;
  for (let polls = 0; !signal.aborted; polls += 1) {
    // Between polls no agent is working, so the limits can change here.
    if (polls > 0 && polls % CONFIG_CHECK_POLLS === 0) {
      await watcher.reloadConfig();
    }
    const problem = await watcher.poll();
    pullsDue ||= polls % PULL_CHECK_POLLS === 0;
    if (problem === undefined) {
      failures = 0;
      // Not after a failed poll: GitHub is not answering, or asks to wait.
      if (pullsDue && !signal.aborted) {
        await watcher.checkPulls();
        pullsDue = false;
      }
    } else {
      failures += 1;
    }
    const waitMs = failures === 0 ? intervalMs : Math.min(FIRST_BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
    if (problem !== undefined) {
      deps.print(`✗ ${problem}; trying again in ${Math.round(waitMs / 1000)}s`);
    }
    // After a failure GitHub's own wait counts, whatever was asked on the dashboard.
    if (failures === 0) {
      await watcher.pause(deps.sleep, waitMs, signal);
    } else {
      await deps.sleep(waitMs, signal);
    }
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

// `greenwright watch`: one repository, watched by one process (Section
// 4): the process opened once (watch-process.ts), with the repository's
// watcher (repo-watcher.ts) on top, polled until Ctrl+C.
import type { Agents } from "@greenwright/core";
import type { RepoRef } from "@greenwright/github";
import type { RunProcess } from "@greenwright/sandbox";
import type { CheckDeps } from "./check.js";
import { proxyInstance, type ProxiesOutcome, type ProxiesRequest } from "./proxies.js";
import { createRepoWatcher } from "./repo-watcher.js";
import type { OutputSink } from "./stage-output.js";
import { printable } from "./terminal.js";
import { openWatchProcess, pollRepo } from "./watch-process.js";

export { CONFIG_CHECK_POLLS } from "./watch-process.js";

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
  /** Told what each stage says while it works; nobody listens unless given. */
  readonly output?: OutputSink | undefined;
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

/** Runs `greenwright watch` until `deps.signal` is aborted; returns the exit code. */
export async function runWatch(deps: WatchDeps, options: WatchOptions): Promise<number> {
  const { print, signal } = deps;
  const { repo, label } = options;
  const fullName = `${repo.owner}/${repo.name}`;

  // Proxies of its own: a watch process for another repository on this
  // machine runs its own, and neither replaces the other's.
  const opened = await openWatchProcess(deps, proxyInstance(repo));
  if (opened === undefined) {
    return 1;
  }
  try {
    const watcher = createRepoWatcher({ ...opened.shared, deps }, repo, label);
    if (!(await watcher.start())) {
      return 1;
    }
    print(`Watching ${fullName} for issues labelled "${printable(label)}" (Ctrl+C to stop)`);
    await pollRepo(watcher, deps, signal, options.intervalMs);
    print("Stopped watching.");
    return 0;
  } finally {
    await opened.close();
  }
}

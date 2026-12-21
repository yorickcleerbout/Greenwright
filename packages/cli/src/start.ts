// `greenwright start`: every repository the host config lists, served by one
// process (ADR-0023). The process is opened once (watch-process.ts): the
// store, the App's tokens and one pair of proxies are shared. Each repository
// gets its own watcher (repo-watcher.ts), polled in its own loop, so a long
// agent run in one repository never holds up the polls of another, and every
// line it prints starts with its name.
import { DEFAULT_HOST_CONFIG_PATH } from "@greenwright/config";
import { parseRepo } from "@greenwright/github";
import { createRepoWatcher } from "./repo-watcher.js";
import { printable } from "./terminal.js";
import type { WatchDeps } from "./watch.js";
import { openWatchProcess, pollRepo } from "./watch-process.js";

/** The name start's proxies carry, so a watch process on the same machine never replaces them, nor they its. */
export const START_PROXIES = "all";

/** What `greenwright start` was asked to do. */
export interface StartOptions {
  /** The trigger label, the same in every repository. */
  readonly label: string;
  /** Time between each repository's polls while all is well. */
  readonly intervalMs: number;
}

/** Runs `greenwright start` until `deps.signal` is aborted; returns the exit code. */
export async function runStart(deps: WatchDeps, options: StartOptions): Promise<number> {
  const { print, signal } = deps;
  const opened = await openWatchProcess(deps, START_PROXIES);
  if (opened === undefined) {
    return 1;
  }
  const { shared } = opened;
  try {
    print(`Watching the repositories in ${DEFAULT_HOST_CONFIG_PATH} for issues labelled "${printable(options.label)}" (Ctrl+C to stop)`);
    const loops: Promise<void>[] = [];
    for (const name of Object.keys(shared.hostConfig.repos)) {
      const watching = await watchRepo(name);
      if (watching !== undefined) {
        loops.push(watching.loop);
      }
    }
    await Promise.all(loops);
    print("Stopped watching.");
    return 0;
  } finally {
    await opened.close();
  }

  /**
   * Starts watching the repository `name`, as the host config lists it, and
   * returns its poll loop, which ends when start stops (in an object: an
   * async function would wait for a promise it returns). Returns undefined
   * after printing why it cannot be watched.
   */
  async function watchRepo(name: string): Promise<{ readonly loop: Promise<void> } | undefined> {
    const repo = parseRepo(name);
    if (!repo.ok) {
      print(`✗ ${printable(name)}: ${repo.error}`);
      return undefined;
    }
    const repoPrint = (line: string) => print(`[${name}] ${line}`);
    const watcher = createRepoWatcher({ ...shared, deps: { ...deps, print: repoPrint } }, repo.value, options.label);
    if (!(await watcher.start())) {
      return undefined;
    }
    repoPrint("Watching");
    return { loop: pollRepo(watcher, { print: repoPrint, sleep: deps.sleep }, signal, options.intervalMs) };
  }
}

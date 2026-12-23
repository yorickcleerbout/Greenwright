// `greenwright start`: every repository the host config lists, served by one
// process (ADR-0023). The process is opened once (watch-process.ts): the
// store, the App's tokens and one pair of proxies are shared. Each repository
// gets its own watcher (repo-watcher.ts), polled in its own loop, so a long
// agent run in one repository never holds up the polls of another, and every
// line it prints starts with its name.
//
// The host config is read again on the rhythm of the repositories' configs
// (every CONFIG_CHECK_POLLS polls): a repository listed since (`repo add`)
// is watched from then on, one taken off (`repo remove`) is no longer. Any
// other change to the host config needs a restart, which start says once.
//
// While it runs, start serves the dashboard on this machine (ADR-0024): it
// holds the store and knows which repositories it watches. Watching matters
// more, so a dashboard that cannot start is reported and left out.
import { hostname } from "node:os";
import { DEFAULT_HOST_CONFIG_PATH, dashboardSettings, ensureDashboardToken, readHostConfig, type HostConfig } from "@greenwright/config";
import { createDashboardSource, startDashboardServer, type DashboardServer } from "@greenwright/dashboard";
import { parseRepo } from "@greenwright/github";
import { agentViews } from "./agent-views.js";
import { createRepoWatcher, type RepoWatcher } from "./repo-watcher.js";
import { openRunOutput, type RunOutput } from "./run-output.js";
import { printable } from "./terminal.js";
import type { WatchDeps } from "./watch.js";
import { CONFIG_CHECK_POLLS, openWatchProcess, pollRepo } from "./watch-process.js";

/** The name start's proxies carry, so a watch process on the same machine never replaces them, nor they its. */
export const START_PROXIES = "all";

/** What `greenwright start` was asked to do. */
export interface StartOptions {
  /** The trigger label, the same in every repository. */
  readonly label: string;
  /** Time between each repository's polls while all is well. */
  readonly intervalMs: number;
}

/** A repository being watched: how to stop its loop, and the loop. */
interface Watching {
  readonly watcher: RepoWatcher;
  readonly stop: AbortController;
  readonly loop: Promise<void>;
}

/** Runs `greenwright start` until `deps.signal` is aborted; returns the exit code. */
export async function runStart(deps: WatchDeps, options: StartOptions): Promise<number> {
  const { print, signal } = deps;
  const opened = await openWatchProcess(deps, START_PROXIES);
  if (opened === undefined) {
    return 1;
  }
  const { shared } = opened;
  const checkMs = options.intervalMs * CONFIG_CHECK_POLLS;

  // The repositories being watched, by the name the host config gives them.
  const watching = new Map<string, Watching>();
  // What a repository that could not be watched said last time, so it is said once.
  const notYet = new Map<string, string>();
  // The host config as it was read at start, but for its repositories: what
  // a change needs a restart for.
  const startedWith = withoutRepos(shared.hostConfig);
  let repos = shared.hostConfig.repos;
  let changeSaid = false;
  let unreadable: string | undefined;
  let noneSaid = false;
  let dashboard: DashboardServer | undefined;
  // What the runs say while they work, kept only for the dashboard.
  let output: RunOutput | undefined;

  try {
    print(`Watching the repositories in ${DEFAULT_HOST_CONFIG_PATH} for issues labelled "${printable(options.label)}" (Ctrl+C to stop)`);
    dashboard = await serveDashboard();
    for (let checks = 0; !signal.aborted; checks += 1) {
      if (checks > 0) {
        await readRepos();
      }
      const names = Object.keys(repos);
      for (const [name, watched] of watching) {
        if (!names.includes(name)) {
          watched.stop.abort();
          await watched.loop;
          watching.delete(name);
          print(`[${name}] Stopped watching: no longer listed in ${DEFAULT_HOST_CONFIG_PATH}`);
        }
      }
      for (const name of notYet.keys()) {
        if (!names.includes(name)) notYet.delete(name);
      }
      for (const name of names) {
        if (!watching.has(name) && !signal.aborted) {
          await watchRepo(name);
        }
      }
      if (names.length === 0 && !noneSaid) {
        print(`! No repository is listed in ${DEFAULT_HOST_CONFIG_PATH}: add one with greenwright repo add <owner/name>`);
      }
      noneSaid = names.length === 0;
      await deps.sleep(checkMs, signal);
    }
    await Promise.all([...watching.values()].map((watched) => watched.loop));
    print("Stopped watching.");
    return 0;
  } finally {
    // Before the store it reads from.
    await dashboard?.close();
    output?.close();
    await opened.close();
  }

  /** Starts the dashboard, unless the host config turns it off; undefined after printing why there is none. */
  async function serveDashboard(): Promise<DashboardServer | undefined> {
    const settings = dashboardSettings(shared.hostConfig);
    if (!settings.enabled) {
      return undefined;
    }
    const without = (reason: string, hint = "") => {
      print(`! No dashboard: ${reason}; watching goes on without it${hint}`);
      return undefined;
    };
    const token = await ensureDashboardToken({ home: deps.home });
    if (!token.ok) {
      return without(token.errors.map((error) => error.message).join("; "));
    }
    const kept = await openRunOutput({ home: deps.home });
    if (!kept.ok) {
      print(`! The dashboard shows no output of the runs: ${kept.error}`);
    }
    const source = createDashboardSource({
      store: shared.store,
      ...(kept.ok ? { output: kept.value } : {}),
      host: hostname(),
      act: (name, number, action) => {
        const watcher = watching.get(name)?.watcher;
        if (watcher === undefined) {
          return { ok: false, error: `${name} is not watched now, so nothing can be done there` };
        }
        return action.kind === "merge" ? watcher.merge(number, action.headSha, hostname()) : watcher.act(number, action, hostname());
      },
      merge: async (name, number) =>
        (await watching.get(name)?.watcher.readMerge(number)) ?? { ok: false, error: `${name} is not watched now, so its pull requests cannot be read` },
      spec: async (name, number) =>
        (await watching.get(name)?.watcher.readSpec(number)) ?? { ok: false, error: `${name} is not watched now, so its specs cannot be read` },
      definitions: () => agentViews(shared.hostConfig),
      ready: () => [...watching].flatMap(([repo, { watcher }]) => watcher.ready().map(({ number, title }) => ({ repo, number, title }))),
      agents: () => ({ working: shared.slots.inUse(), max: shared.slots.max }),
      repos: () =>
        Object.keys(repos).map((name) => {
          const problem = watching.has(name)
            ? undefined
            : notYet
                .get(name)
                ?.split("\n")
                .find((line) => line.startsWith("✗ "))
                ?.slice(2);
          return { name, watching: watching.has(name), ...(problem === undefined ? {} : { problem }) };
        }),
    });
    const server = await startDashboardServer({ port: settings.port, token: token.value, source });
    if (!server.ok) {
      return without(server.error, ` (dashboard.port in ${DEFAULT_HOST_CONFIG_PATH} changes the port)`);
    }
    output = kept.ok ? kept.value : undefined;
    // Never the token: this line goes to the log too.
    print(`✓ The dashboard is on ${server.value.url}; greenwright dashboard prints the address to open`);
    return server.value;
  }

  /**
   * Reads the host config again for the repositories it lists. Anything
   * else that changed is reported once; a config that cannot be read leaves
   * the repositories as they are, also reported once.
   */
  async function readRepos(): Promise<void> {
    const read = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
    if (!read.ok) {
      const problem = read.errors.map((error) => `${error.path === "" ? "" : `${error.path}: `}${error.message}`).join("; ");
      if (problem !== unreadable) {
        print(`! The host config cannot be read now: ${problem}; start keeps watching the repositories it has`);
      }
      unreadable = problem;
      return;
    }
    unreadable = undefined;
    repos = read.value.repos;
    if (!changeSaid && withoutRepos(read.value) !== startedWith) {
      print("! The host config changed beyond its repositories: restart greenwright start to apply that");
      changeSaid = true;
    }
  }

  /**
   * Starts watching the repository `name`, as the host config lists it.
   * When it cannot be watched yet (its config is not merged, say), says why,
   * unless that is what it said last time, and it is tried again at the
   * next check.
   */
  async function watchRepo(name: string): Promise<void> {
    // Until the watcher has started, its lines are held back: a start that
    // fails the same way as last time says nothing.
    let held: string[] | undefined = [];
    const repoPrint = (line: string) => {
      if (held === undefined) {
        print(`[${name}] ${line}`);
      } else {
        held.push(line);
      }
    };
    const watcher = await startWatcher(name, repoPrint);
    const lines = held;
    held = undefined;
    if (watcher === undefined) {
      const said = lines.join("\n");
      if (notYet.get(name) !== said) {
        for (const line of lines) repoPrint(line);
        repoPrint(`! Not watched yet: start tries again every ${describeWait(checkMs)}`);
        notYet.set(name, said);
      }
      return;
    }
    notYet.delete(name);
    for (const line of lines) repoPrint(line);
    repoPrint("Watching");
    const stop = new AbortController();
    const loop = pollRepo(watcher, { print: repoPrint, sleep: deps.sleep }, AbortSignal.any([signal, stop.signal]), options.intervalMs);
    watching.set(name, { watcher, stop, loop });
  }

  /** The started watcher of `name`, or undefined after it printed why it cannot start. */
  async function startWatcher(name: string, repoPrint: (line: string) => void): Promise<RepoWatcher | undefined> {
    const repo = parseRepo(name);
    if (!repo.ok) {
      repoPrint(`✗ ${repo.error}`);
      return undefined;
    }
    // The repositories as last read: a repository listed after start
    // started finds its own settings, such as its allowed providers.
    const watcher = createRepoWatcher(
      {
        ...shared,
        hostConfig: { ...shared.hostConfig, repos },
        deps: { ...deps, print: repoPrint, output: (number, stage, line) => output?.add(name, number, stage, line) },
      },
      repo.value,
      options.label,
    );
    return (await watcher.start()) ? watcher : undefined;
  }
}

/** The host config but for its repositories, as text to compare. */
function withoutRepos(config: HostConfig): string {
  return JSON.stringify({ ...config, repos: {} });
}

/** A wait, in words: "5 minutes", "1 minute", "50 seconds". */
function describeWait(ms: number): string {
  if (ms < 60_000) {
    return `${Math.round(ms / 1000)} seconds`;
  }
  const minutes = Math.round(ms / 60_000);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

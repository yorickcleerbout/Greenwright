// The `greenwright` command: reads the command line and runs the right command.
import { hostname, userInfo } from "node:os";
import { withGitHubRetries, type Result } from "@greenwright/github";
import { runProcess, type RunProcess } from "@greenwright/sandbox";
import { parseCheckArgs, parseInitArgs, parseRepoArgs, parseSandboxArgs, parseServiceArgs, parseStartArgs, parseWatchArgs } from "./args.js";
import { runInit, type InitDeps } from "./init.js";
import { runCheck } from "./check.js";
import { findOnPath, runService } from "./service.js";
import { runStart } from "./start.js";
import { runWatch, type WatchDeps } from "./watch.js";
import { runDashboard } from "./dashboard.js";
import { runDoctor } from "./doctor.js";
import { runRepoAdd } from "./repo-add.js";
import { runRepoRemove } from "./repo-remove.js";
import { runSandboxTest } from "./sandbox-test.js";
import { runEgressTest } from "./egress-test.js";
import { runModelTest } from "./model-test.js";
import { openLogFile } from "./log-file.js";

/** Everything any command needs from the outside world. */
export type CliDeps = InitDeps &
  Pick<WatchDeps, "sleep" | "signal"> & {
    /** Runs programs such as the container runtime; the real one unless given (tests give a fake). */
    readonly run?: RunProcess;
    /** What `greenwright --version` prints (versionLine); main.ts reads it from the package. */
    readonly version?: string;
  };

/**
 * The deps every command gets: the same, but with a fetch that retries
 * GitHub when that is safe and may help (withGitHubRetries), so a moment of
 * 502s or a rate limit no longer fails a run. The waits use the command's
 * sleep, which Ctrl+C in watch cuts short; each retry prints one line.
 */
export function commandDeps(deps: CliDeps): CliDeps {
  const fetch = withGitHubRetries(deps.fetch, {
    sleep: (ms) => deps.sleep(ms, deps.signal),
    onRetry: (note) => deps.print(`↻ ${note}`),
  });
  return { ...deps, fetch };
}

const USAGE = [
  "Usage:",
  "  greenwright init --user <your-github-login>   create your own Greenwright App",
  "  greenwright init --org <organization>         create it for an organization",
  "  greenwright check [--repo <owner/name>]       check this machine's setup with GitHub,",
  "                                                and that Greenwright can act on a repository",
  "  greenwright start                             work on every repository this machine lists",
  "        [--label <name>] [--interval <seconds>]   (defaults: wright, every 60 seconds)",
  "        [--log <file>]                          also append every line, with its time, to a file",
  "  greenwright watch --repo <owner/name>         the same, for one repository",
  "        [--label <name>] [--interval <seconds>] [--log <file>]",
  "  greenwright dashboard                         print the address of the dashboard start serves",
  "  greenwright doctor                            check the whole setup on this machine",
  "  greenwright service install [--dry-run]       run greenwright start as a service of this system",
  "        [--label <name>] [--interval <seconds>]   (passed on to start)",
  "  greenwright service uninstall [--dry-run]     stop the service and remove it",
  "  greenwright service status                    say whether the service runs",
  "  greenwright repo add <owner/name>             check a repository's Greenwright config,",
  "                                                or propose one in a pull request",
  "  greenwright repo remove <owner/name>          stop working on a repository on this machine",
  "  greenwright sandbox test --image <image@sha256:...>",
  "                                                check that the sandbox holds on this machine",
  "  greenwright sandbox test-egress --image <node-image@sha256:...>",
  "                                                check that the egress proxy holds",
  "  greenwright sandbox test-model --image <node-image@sha256:...>",
  "        [--model <name>] [--input-price <usd> --output-price <usd>]",
  "                                                check that the model proxy holds",
  "  greenwright --version                         print the version, for a bug report",
  "  --no-color (with any command)                 print without colours",
].join("\n");

/** What every spelling of the version request looks like; all three are common. */
const VERSION_ARGS = new Set(["--version", "-v", "version"]);

/**
 * Runs the command line `args` and returns the process exit code:
 * 0 for success, 1 when a command failed, 2 when the command line was wrong.
 */
export async function runCli(args: readonly string[], given: CliDeps): Promise<number> {
  const deps = commandDeps(given);
  const [command, ...rest] = args;

  if (command !== undefined && VERSION_ARGS.has(command)) {
    // Without a version (a test, or a caller that did not read it), say so.
    deps.print(given.version ?? "greenwright (version unknown)");
    return 0;
  }

  if (command === "init") {
    const options = parseInitArgs(rest);
    if (!options.ok) {
      deps.print(`✗ ${options.error}`);
      deps.print(USAGE);
      return 2;
    }
    return runInit(options.value, deps);
  }

  if (command === "check") {
    const options = parseCheckArgs(rest);
    if (!options.ok) {
      deps.print(`✗ ${options.error}`);
      deps.print(USAGE);
      return 2;
    }
    return runCheck(deps, options.value);
  }

  if (command === "doctor") {
    if (rest.length > 0) {
      deps.print("✗ greenwright doctor takes no arguments");
      deps.print(USAGE);
      return 2;
    }
    return runDoctor(deps);
  }

  if (command === "dashboard") {
    if (rest.length > 0) {
      deps.print("✗ greenwright dashboard takes no arguments");
      deps.print(USAGE);
      return 2;
    }
    return runDashboard({ home: deps.home, print: deps.print });
  }

  if (command === "repo") {
    const repo = parseRepoArgs(rest);
    if (!repo.ok) {
      deps.print(`✗ ${repo.error}`);
      deps.print(USAGE);
      return 2;
    }
    return repo.value.action === "add" ? runRepoAdd(deps, repo.value.repo) : runRepoRemove(deps, repo.value.repo);
  }

  if (command === "service") {
    const options = parseServiceArgs(rest);
    if (!options.ok) {
      deps.print(`✗ ${options.error}`);
      deps.print(USAGE);
      return 2;
    }
    const me = userInfo();
    return runService(
      {
        platform: process.platform,
        home: deps.home,
        env: deps.env,
        print: deps.print,
        node: process.execPath,
        script: process.argv[1],
        // On Windows the task names its user as DOMAIN\name.
        user: { name: process.platform === "win32" ? `${deps.env.USERDOMAIN ?? hostname()}\\${me.username}` : me.username, uid: me.uid },
        isRoot: process.getuid?.() === 0,
        findProgram: (name) => findOnPath(name, deps.env, process.platform),
        run: deps.run ?? runProcess,
      },
      options.value,
    );
  }

  if (command === "sandbox") {
    const options = parseSandboxArgs(rest);
    if (!options.ok) {
      deps.print(`✗ ${options.error}`);
      deps.print(USAGE);
      return 2;
    }
    const testDeps = { print: deps.print, run: deps.run ?? runProcess };
    const request = options.value;
    switch (request.command) {
      case "test":
        return runSandboxTest(testDeps, request.image);
      case "test-egress":
        return runEgressTest(testDeps, request.image);
      case "test-model":
        return runModelTest({ ...testDeps, env: deps.env, fetch: deps.fetch, home: deps.home }, request);
    }
  }

  if (command === "watch" || command === "start") {
    // watch serves one repository, start every one the host config lists;
    // both read the same label, interval and log.
    const parsed = command === "watch" ? withRun(parseWatchArgs(rest), runWatch) : withRun(parseStartArgs(rest), runStart);
    if (!parsed.ok) {
      deps.print(`✗ ${parsed.error}`);
      deps.print(USAGE);
      return 2;
    }
    const { log: logPath, run } = parsed.value;
    if (logPath === undefined) {
      return run(deps);
    }
    // A service has no terminal to read: every line goes to the log as well.
    const log = await openLogFile(logPath, { home: deps.home });
    if (!log.ok) {
      deps.print(`✗ ${log.error}`);
      return 1;
    }
    try {
      const print = (line: string) => {
        deps.print(line);
        log.value.write(line);
      };
      return await run({ ...deps, print });
    } finally {
      log.value.close();
    }
  }

  deps.print(USAGE);
  return command === undefined || command === "help" || command === "--help" ? 0 : 2;
}

/** A command's parsed options, with how to run the command on them. */
function withRun<T extends { readonly log?: string }>(
  parsed: Result<T>,
  command: (deps: CliDeps, options: T) => Promise<number>,
): Result<{ readonly log: string | undefined; readonly run: (deps: CliDeps) => Promise<number> }> {
  return parsed.ok ? { ok: true, value: { log: parsed.value.log, run: (deps) => command(deps, parsed.value) } } : parsed;
}

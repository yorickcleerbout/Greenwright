// `greenwright doctor`: checks the whole setup on this machine, one line per
// check, and keeps going after a problem so that one run shows everything
// that needs fixing. Nothing is changed, apart from upgrading an old store:
// sandbox networks are checked, never created.
import { randomUUID } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  appIssuer,
  AGENTS,
  DEFAULT_ANTHROPIC_KEY_PATH,
  DEFAULT_GREENWRIGHT_DIRECTORY,
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_STORE_PATH,
  checkPrivateDirectory,
  dashboardSettings,
  privateKeyPathFrom,
  readAnthropicKey,
  readDashboardToken,
  readHostConfig,
  readPrivateKey,
  resolveHomePath,
  type HostConfig,
} from "@greenwright/config";
import { openStore } from "@greenwright/core";
import { DASHBOARD_ADDRESS, probeDashboard } from "@greenwright/dashboard";
import { createAppJwt, getApp } from "@greenwright/github";
import type { CheckDeps } from "./check.js";
import { TASK } from "./service-files.js";
import { checkWindowsPrivate, encodeCommand } from "@greenwright/platform";
import { NETWORKS, checkNetworks, describeRuntime, detectRuntime, runProcess, type RunProcess } from "@greenwright/sandbox";

/** What `greenwright doctor` needs from the outside world. */
export type DoctorDeps = CheckDeps & {
  /** The Node.js version to judge; the running one unless given (tests give others). */
  readonly nodeVersion?: string;
  /** Runs the container runtime's command line; the real one unless given (tests give a fake). */
  readonly run?: RunProcess;
  /** The system whose services to look at; this one unless given. */
  readonly platform?: NodeJS.Platform;
  /** Who answers on the dashboard's port; the real check unless given. */
  readonly probe?: typeof probeDashboard;
};

/** The oldest Node.js major version Greenwright supports (the current LTS). */
const MIN_NODE_MAJOR = 24;

/** Runs `greenwright doctor`; returns 0 if nothing is wrong, 1 otherwise. */
export async function runDoctor(deps: DoctorDeps): Promise<number> {
  let problems = 0;
  let warnings = 0;
  const good = (message: string) => deps.print(`✓ ${message}`);
  const bad = (message: string) => {
    problems += 1;
    deps.print(`✗ ${message}`);
  };
  const warn = (message: string) => {
    warnings += 1;
    deps.print(`! ${message}`);
  };

  const report: Report = { good, bad, warn };

  // 1. Node.js: the toolchain Greenwright is tested on.
  const nodeVersion = deps.nodeVersion ?? process.versions.node;
  const major = Number(nodeVersion.split(".")[0]);
  if (major >= MIN_NODE_MAJOR) {
    good(`Node.js ${nodeVersion}`);
  } else {
    bad(`Node.js ${nodeVersion} is too old; Greenwright needs ${MIN_NODE_MAJOR} or later`);
  }

  // 2. The directory that holds everything else.
  const findings = await checkPrivateDirectory(DEFAULT_GREENWRIGHT_DIRECTORY, { home: deps.home });
  for (const finding of findings) {
    (finding.level === "error" ? bad : warn)(finding.message);
  }
  if (findings.length === 0) {
    good(`${DEFAULT_GREENWRIGHT_DIRECTORY} is private to you`);
  }

  // 3. The store, if there is one yet.
  await checkStore(deps.home, report);

  // 4. The host config, the key and GitHub: each needs the one before it.
  const config = await readHostConfig(DEFAULT_HOST_CONFIG_PATH, { home: deps.home });
  if (!config.ok) {
    for (const error of config.errors) {
      bad(`Host config${error.path === "" ? "" : ` (${error.path})`}: ${error.message}`);
    }
    deps.print("  (the private key and GitHub are checked once the host config is fixed)");
  } else {
    good("Host config is valid");
    const keyPath = privateKeyPathFrom(deps.env, config.value.github.private_key_path);
    const key = await readPrivateKey(keyPath, { home: deps.home });
    if (!key.ok) {
      for (const error of key.errors) {
        bad(`Private key: ${error.message}`);
      }
      deps.print("  (GitHub is checked once the private key is fixed)");
    } else {
      good(`Private key ${keyPath} is readable by its owner only`);
      const jwt = createAppJwt(appIssuer(config.value.github), key.value);
      const app = jwt.ok ? await getApp(jwt.value, deps.fetch) : jwt;
      if (!app.ok) {
        bad(app.error);
      } else {
        const installed = app.value.installations_count === undefined ? "" : `, installed on ${app.value.installations_count} account(s)`;
        good(`GitHub recognises ${app.value.name} (App ID ${app.value.id})${installed}`);
      }
    }
  }

  // 5. What agent runs need: a model for every agent, the API key, and a
  //    rootless container runtime with the sandbox networks.
  if (config.ok) {
    checkAgents(config.value, report);
  }
  await checkApiKey(deps, report);
  await checkContainers(deps.run ?? runProcess, report);

  // 6. The dashboard `greenwright start` serves (ADR-0024).
  if (config.ok) {
    await checkDashboard(config.value, deps, report);
  }

  // 7. Services from the per-repository guide next to greenwright service's
  //    own, which would work on the same repositories twice.
  await checkOldServices(deps.platform ?? process.platform, deps.home, deps.run ?? runProcess, report);

  if (problems > 0) {
    deps.print(`${problems} problem(s) found.`);
    return 1;
  }
  deps.print(warnings > 0 ? `All checks passed, with ${warnings} warning(s).` : "All checks passed.");
  return 0;
}

/**
 * Warns about each service from the per-repository service guide that is
 * still installed while greenwright service's own is. Says nothing when
 * either cannot be looked at: this check only helps.
 */
async function checkOldServices(platform: NodeJS.Platform, home: string, run: RunProcess, report: Report): Promise<void> {
  if (platform === "win32") {
    const listed = await run(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodeCommand(LIST_TASKS)],
      {
        timeoutMs: 30_000,
      },
    );
    const names = listed.ok && listed.value.exitCode === 0 ? listed.value.stdout.split(/\r?\n/).filter((name) => name !== "") : [];
    if (names.includes(TASK)) {
      for (const name of names.filter((task) => task.startsWith(`${TASK} `))) {
        report.warn(
          `The task "${name}", from the per-repository service guide, runs next to the task "${TASK}", which serves every repository: remove it with Unregister-ScheduledTask -TaskName "${name}"`,
        );
      }
    }
    return;
  }
  const mac = platform === "darwin";
  const folder = mac ? join(home, "Library", "LaunchAgents") : join(home, ".config", "systemd", "user");
  const files = await readdir(folder).catch(() => [] as string[]);
  const ours = mac ? "dev.greenwright.start.plist" : "greenwright.service";
  if (!files.includes(ours)) {
    return;
  }
  for (const file of files.filter((name) => (mac ? /^dev\.greenwright\..+\.plist$/ : /^greenwright-.+\.service$/).test(name) && name !== ours).sort()) {
    if (mac) {
      const label = file.replace(/\.plist$/, "");
      report.warn(
        `${label}, from the per-repository service guide, runs next to dev.greenwright.start, which serves every repository: remove it with launchctl bootout "gui/$(id -u)/${label}", then delete its plist`,
      );
    } else {
      report.warn(
        `${file}, from the per-repository service guide, runs next to greenwright.service, which serves every repository: remove it with systemctl --user disable --now ${file}, then delete the file`,
      );
    }
  }
}

/** Lists the names of the scheduled tasks in Task Scheduler's root folder, one per line, through its COM interface (no cmdlets, ADR-0015). */
const LIST_TASKS = [
  "$ErrorActionPreference = 'Stop'",
  '$service = [Activator]::CreateInstance([Type]::GetTypeFromProgID("Schedule.Service"))',
  "$service.Connect()",
  "foreach ($task in $service.GetFolder('\\').GetTasks(1)) { [Console]::Out.WriteLine($task.Name) }",
].join("\n");

/** Ways to report a check's outcome. */
interface Report {
  readonly good: (message: string) => void;
  readonly bad: (message: string) => void;
  readonly warn: (message: string) => void;
}

/**
 * Checks the store without creating one: a missing store is fine (watch
 * creates it). An existing one must open, in a layout this version knows
 * (an older layout is upgraded), and be private to its owner.
 */
async function checkStore(home: string, report: Report): Promise<void> {
  const path = resolveHomePath(DEFAULT_STORE_PATH, home) ?? DEFAULT_STORE_PATH;
  let mode: number;
  try {
    mode = (await lstat(path)).mode;
  } catch {
    report.good(`No store yet at ${DEFAULT_STORE_PATH}; greenwright watch creates it`);
    return;
  }
  const opened = await openStore(path);
  if (!opened.ok) {
    report.bad(`Store: ${opened.error}`);
    return;
  }
  opened.value.close();
  if (process.platform === "win32") {
    const privacy = await checkWindowsPrivate(path, "file");
    if (privacy.ok) {
      report.good(`Store ${DEFAULT_STORE_PATH} opens, and is readable by its owner only`);
    } else {
      report.warn(`Store ${DEFAULT_STORE_PATH}: ${privacy.message}`);
    }
    return;
  }
  if ((mode & 0o077) !== 0) {
    report.warn(`Store ${DEFAULT_STORE_PATH} can be read by other users (mode ${(mode & 0o777).toString(8)}); fix it with: chmod 600 ${path}`);
  } else {
    report.good(`Store ${DEFAULT_STORE_PATH} opens, and is readable by its owner only`);
  }
}

/** Every agent needs a model; the host config already makes sure each named model has prices. */
function checkAgents(config: HostConfig, report: Report): void {
  const missing = AGENTS.filter((agent) => config.agents?.[agent] === undefined);
  if (missing.length > 0) {
    report.warn(`No model yet for the ${missing.join(", ")} agent(s) (agents: in ${DEFAULT_HOST_CONFIG_PATH}); agents cannot run until each has one`);
    return;
  }
  const models = [...new Set(AGENTS.map((agent) => config.agents?.[agent]?.model ?? ""))];
  report.good(`Every agent has a model with known prices (${models.join(", ")})`);
}

/**
 * The dashboard: its token must be private, and its port free or answered
 * by this machine's own start. A port someone else has is a warning: start
 * works on without the dashboard.
 */
async function checkDashboard(config: HostConfig, deps: DoctorDeps, report: Report): Promise<void> {
  const { enabled, port } = dashboardSettings(config);
  if (!enabled) {
    report.good("The dashboard is turned off (dashboard.enabled)");
    return;
  }
  const token = await readDashboardToken({ home: deps.home });
  if (!token.ok) {
    for (const error of token.errors) {
      report.bad(`Dashboard token: ${error.message}`);
    }
    return;
  }
  // Without a token yet, whoever answers there cannot be start's dashboard:
  // asked about one nobody knows, it cannot prove that it is.
  switch (await (deps.probe ?? probeDashboard)(port, token.value ?? randomUUID())) {
    case "ours":
      report.good(`The dashboard answers on http://${DASHBOARD_ADDRESS}:${port}`);
      return;
    case "free":
      report.good(`Port ${port} is free for the dashboard, which greenwright start serves`);
      return;
    case "other":
      report.warn(
        `Port ${port}, the dashboard's, is answered by something else, so greenwright start cannot serve the dashboard: set another dashboard.port in ${DEFAULT_HOST_CONFIG_PATH}`,
      );
      return;
  }
}

/** The API key: missing is a warning (agents cannot run yet); unsafe or malformed is a problem. */
async function checkApiKey(deps: DoctorDeps, report: Report): Promise<void> {
  const key = await readAnthropicKey(deps.env, { home: deps.home });
  if (key.ok) {
    report.good(
      key.value.source === "environment"
        ? "Anthropic API key from ANTHROPIC_API_KEY"
        : `Anthropic API key from ${DEFAULT_ANTHROPIC_KEY_PATH}, readable by its owner only`,
    );
    return;
  }
  for (const error of key.errors) {
    if (error.message.startsWith("no Anthropic API key")) {
      report.warn(`No Anthropic API key${error.message.slice("no Anthropic API key".length)}`);
    } else {
      report.bad(`Anthropic API key (${error.path}): ${error.message}`);
    }
  }
}

/**
 * The container runtime and the sandbox networks. A missing runtime is a
 * warning (agents cannot run yet); one running as root, or a network that is
 * not as it should be, is a problem. Missing networks are fine: they are
 * created when they are first needed.
 */
async function checkContainers(run: RunProcess, report: Report): Promise<void> {
  const runtime = await detectRuntime(run);
  if (!runtime.ok) {
    const missing = "no container runtime found; ";
    if (runtime.error.startsWith(missing)) {
      // The install hint is the system's own (apt, brew, winget).
      report.warn(`No container runtime found; ${runtime.error.slice(missing.length)}, since agents run in containers`);
    } else {
      report.bad(`Container runtime: ${runtime.error}`);
    }
    return;
  }
  report.good(`Container runtime: ${describeRuntime(runtime.value)}`);

  const networks = await checkNetworks(runtime.value, run);
  if (!networks.ok) {
    report.bad(`Sandbox networks: ${networks.error}`);
    return;
  }
  const states = Object.entries(networks.value);
  for (const [name, state] of states) {
    if (state === "wrong") {
      report.bad(`The network ${name} is not internal without DNS; remove it (${runtime.value.command} network rm ${name}) and Greenwright creates it again`);
    }
  }
  if (states.every(([, state]) => state === "ready")) {
    report.good(`Sandbox networks ${Object.values(NETWORKS).join(" and ")} are internal, without DNS`);
  } else if (states.every(([, state]) => state !== "wrong")) {
    report.good("Sandbox networks are created when they are first needed");
  }
}

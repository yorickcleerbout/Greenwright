// `greenwright doctor`: checks the whole setup on this machine, one line per
// check, and keeps going after a problem so that one run shows everything
// that needs fixing. Nothing is changed, apart from upgrading an old store.
import { lstat } from "node:fs/promises";
import {
  DEFAULT_GREENWRIGHT_DIRECTORY,
  DEFAULT_HOST_CONFIG_PATH,
  DEFAULT_STORE_PATH,
  checkPrivateDirectory,
  privateKeyPathFrom,
  readHostConfig,
  readPrivateKey,
  resolveHomePath,
} from "@greenwright/config";
import { openStore } from "@greenwright/core";
import { createAppJwt, getApp } from "@greenwright/github";
import type { CheckDeps } from "./check.js";
import type { RunProcess } from "@greenwright/sandbox";

/** What `greenwright doctor` needs from the outside world. */
export type DoctorDeps = CheckDeps & {
  /** The Node.js version to judge; the running one unless given (tests give others). */
  readonly nodeVersion?: string;
  /** Runs the container runtime's command line; the real one unless given (tests give a fake). */
  readonly run?: RunProcess;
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
  await checkStore(deps.home, { good, bad, warn });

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
      const jwt = createAppJwt(config.value.github.app_id, key.value);
      const app = jwt.ok ? await getApp(jwt.value, deps.fetch) : jwt;
      if (!app.ok) {
        bad(app.error);
      } else {
        const installed = app.value.installations_count === undefined ? "" : `, installed on ${app.value.installations_count} account(s)`;
        good(`GitHub recognises ${app.value.name} (App ID ${app.value.id})${installed}`);
      }
    }
  }

  if (problems > 0) {
    deps.print(`${problems} problem(s) found.`);
    return 1;
  }
  deps.print(warnings > 0 ? `All checks passed, with ${warnings} warning(s).` : "All checks passed.");
  return 0;
}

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
  if ((mode & 0o077) !== 0) {
    report.warn(`Store ${DEFAULT_STORE_PATH} can be read by other users (mode ${(mode & 0o777).toString(8)}); fix it with: chmod 600 ${path}`);
  } else {
    report.good(`Store ${DEFAULT_STORE_PATH} opens, and is readable by its owner only`);
  }
}
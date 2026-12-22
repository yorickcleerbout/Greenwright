// The install (ADR-0016): the project's dependencies, installed in the
// install sandbox, which never sees the code. Only the manifest and the
// lockfile are copied into the dependencies folder; the install reaches the
// package registries through the egress proxy and nothing else; the lockfile
// is frozen; and install scripts, which would run someone else's code with
// the network at hand, are off.
import { randomBytes } from "node:crypto";
import { copyFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { oneLine } from "@greenwright/agents";
import { runSandbox, type RunProcess, type Runtime } from "@greenwright/sandbox";
import type { NodeProject, PackageManager } from "./node-project.js";
import type { OutputLine } from "@greenwright/core";
import { lineTeller } from "./stage-output.js";

/** What an install needs: the runtime, the image, and the egress proxy's environment. */
export interface InstallDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  /** The pinned Node.js image. */
  readonly image: string;
  /** Sends the sandbox's HTTPS through the egress proxy (from the running proxies). */
  readonly egressEnv: Readonly<Record<string, string>>;
  /** The random part of the sandbox's name; tests give a fixed one. */
  readonly randomId?: () => string;
  /** Told what the sandbox does while it runs: each line, cleaned. */
  readonly onOutput?: (line: OutputLine) => void;
}

/** Each package manager's install: from the lockfile exactly, without scripts, into /deps. */
export const INSTALL_COMMANDS: Readonly<Record<PackageManager, readonly string[]>> = {
  npm: ["npm", "ci", "--prefix", "/deps", "--ignore-scripts", "--no-audit", "--no-fund"],
  pnpm: ["corepack", "pnpm", "install", "--dir", "/deps", "--frozen-lockfile", "--ignore-scripts"],
  yarn: ["yarn", "install", "--cwd", "/deps", "--frozen-lockfile", "--ignore-scripts", "--non-interactive"],
};

/**
 * The install's environment, besides the egress proxy: a home and caches in
 * /tmp, the only writable place besides /deps, and no prompts or notices.
 * Corepack's home is the exception: it keeps the package manager it fetches,
 * and newer pnpm releases are a program of their own, which /tmp (mounted
 * noexec) refuses to start. /deps/.corepack can run it, and stays outside
 * node_modules, the only part of /deps the tests see.
 * npm reads its settings from NPM_CONFIG_* too; sandboxes take upper-case
 * variable names only.
 */
const INSTALL_ENV: Readonly<Record<string, string>> = {
  HOME: "/tmp",
  NPM_CONFIG_CACHE: "/tmp/npm-cache",
  NPM_CONFIG_UPDATE_NOTIFIER: "false",
  COREPACK_HOME: "/deps/.corepack",
  COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
  // Corepack downloads pnpm with Node.js's own fetch, which ignores
  // HTTPS_PROXY unless this is set, and then goes straight for the registry:
  // in the sandbox, whose only way out is the egress proxy, that fails to
  // even resolve the name. npm and pnpm read HTTPS_PROXY themselves.
  NODE_USE_ENV_PROXY: "1",
  YARN_CACHE_FOLDER: "/tmp/yarn-cache",
  CI: "true",
};

/** An install downloads and unpacks; fifteen minutes is generous. */
const INSTALL_TIMEOUT_MS = 15 * 60_000;

/**
 * Installs `project`'s dependencies from `workspace` into `dependencies`:
 * copies the manifest and the lockfile there (checked again: no links), then
 * runs the install sandbox. Errors are Greenwright's own words, with the
 * package manager's last line of output, cleaned. Never throws.
 */
export async function installDependencies(
  deps: InstallDeps,
  folders: { readonly workspace: string; readonly dependencies: string },
  project: NodeProject,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  try {
    for (const file of project.files) {
      const source = join(folders.workspace, file);
      // Checked again right before copying: the clone is someone else's.
      const stats = await lstat(source);
      if (!stats.isFile()) {
        return { ok: false, error: `${file} is not a regular file` };
      }
      await copyFile(source, join(folders.dependencies, file));
    }
  } catch (error) {
    return { ok: false, error: `could not copy the manifest and the lockfile: ${error instanceof Error ? error.message : String(error)}` };
  }

  const randomId = deps.randomId ?? (() => randomBytes(4).toString("hex"));
  const outcome = await runSandbox(
    deps.runtime,
    {
      profile: "install",
      name: `greenwright-install-${randomId()}`,
      image: deps.image,
      command: [...INSTALL_COMMANDS[project.manager]],
      env: { ...INSTALL_ENV, ...deps.egressEnv },
      dependencies: folders.dependencies,
    },
    deps.run,
    { timeoutMs: INSTALL_TIMEOUT_MS, ...lineTeller(deps.onOutput) },
  );
  if (!outcome.ok) {
    return { ok: false, error: outcome.error };
  }
  if (outcome.value.timedOut) {
    return { ok: false, error: `${project.manager} took too long to install the dependencies` };
  }
  if (outcome.value.exitCode !== 0) {
    // The line that names the error: the last that says "error" (npm's
    // "npm error", Node's "Error: …", pnpm's ERR_PNPM_…), or else the last
    // that says something. A crash ends with Node.js's version line after
    // its stack, which says nothing. Package names come from the lockfile,
    // so it is cleaned and cut.
    const lines = outcome.value.stderr
      .split("\n")
      .map(oneLine)
      .filter((line) => line !== "");
    const named = lines.filter((line) => /\berror\b|ERR_|ERR!/i.test(line) && !/^at /.test(line));
    const last = (named.at(-1) ?? lines.at(-1) ?? "").slice(0, 300);
    return { ok: false, error: `${project.manager} could not install the dependencies (exit code ${outcome.value.exitCode})${last === "" ? "" : `: ${last}`}` };
  }
  return { ok: true };
}

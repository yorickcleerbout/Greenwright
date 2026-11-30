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
 * npm reads its settings from NPM_CONFIG_* too; sandboxes take upper-case
 * variable names only.
 */
const INSTALL_ENV: Readonly<Record<string, string>> = {
  HOME: "/tmp",
  NPM_CONFIG_CACHE: "/tmp/npm-cache",
  NPM_CONFIG_UPDATE_NOTIFIER: "false",
  COREPACK_HOME: "/tmp/corepack",
  COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
  YARN_CACHE_FOLDER: "/tmp/yarn-cache",
  CI: "true",
};

/** An install downloads and unpacks; fifteen minutes is generous. */
const INSTALL_TIMEOUT_MS = 15 * 60_000;

/**
 * Installs `project`'s dependencies from `workspace` into `dependencies`.
 *
 * Stub: installs nothing.
 */
export async function installDependencies(
  _deps: InstallDeps,
  _folders: { readonly workspace: string; readonly dependencies: string },
  _project: NodeProject,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not implemented yet" };
}
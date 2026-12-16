import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimePath, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installDependencies } from "../src/install.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const EGRESS = { HTTPS_PROXY: "http://10.89.1.2:3128", HTTP_PROXY: "http://10.89.1.2:3128" };

let root: string;
let folders: { workspace: string; dependencies: string };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "greenwright-install-"));
  folders = { workspace: join(root, "workspace"), dependencies: join(root, "deps") };
  await mkdir(join(folders.workspace, "src"), { recursive: true });
  await mkdir(folders.dependencies);
  await writeFile(join(folders.workspace, "package.json"), '{ "name": "shop" }');
  await writeFile(join(folders.workspace, "package-lock.json"), "{}");
  await writeFile(join(folders.workspace, "src", "secret.ts"), "export const key = 'the code';");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A fake runtime whose install ends as `outcome` says, recording what it was given. */
function fakeRuntime(outcome: Partial<{ exitCode: number; timedOut: boolean; stderr: string }> = {}) {
  const calls: (readonly string[])[] = [];
  const run: RunProcess = async (_command, args) => {
    calls.push(args);
    const answer: ProcessOutcome = {
      ok: true,
      value: { exitCode: outcome.exitCode ?? 0, stdout: "", stderr: outcome.stderr ?? "", timedOut: outcome.timedOut ?? false, truncated: false },
    };
    return answer;
  };
  // The runtime of this system, so folders are shared as they would be here (on Windows, under /mnt).
  const runtime = { command: "podman" as const, platform: process.platform };
  return { deps: { run, runtime, image: NODE, egressEnv: EGRESS, randomId: () => "00000001" }, calls };
}

const NPM = { manager: "npm" as const, files: ["package.json", "package-lock.json"], hasTestScript: true };

describe("installDependencies", () => {
  it("copies the manifest and the lockfile, and nothing else of the code", async () => {
    const { deps } = fakeRuntime();
    expect(await installDependencies(deps, folders, NPM)).toEqual({ ok: true });
    expect((await readdir(folders.dependencies)).sort()).toEqual(["package-lock.json", "package.json"]);
    expect(existsSync(join(folders.dependencies, "src"))).toBe(false);
  });

  it("installs in the install sandbox: the egress proxy's network, the dependencies folder only, no code", async () => {
    const { deps, calls } = fakeRuntime();
    await installDependencies(deps, folders, NPM);

    const args = calls[0]?.join(" ") ?? "";
    expect(args).toContain("--name greenwright-install-00000001");
    expect(args).toContain("--network greenwright-egress");
    const shared = runtimePath(folders.dependencies, process.platform);
    expect(args).toContain(`type=bind,source=${shared.ok ? shared.value : "?"},target=/deps`);
    expect(args).not.toContain("target=/workspace");
    expect(args).toContain("--env HTTPS_PROXY=http://10.89.1.2:3128");
    expect(args).toContain("--env HOME=/tmp");
    // Corepack keeps the package managers it fetches where they can run: newer pnpm releases are a
    // program of their own, which /tmp (noexec) refuses to start. The folder stays outside node_modules,
    // the only part of /deps the tests see.
    expect(args).toContain("--env COREPACK_HOME=/deps/.corepack");
    // Node.js's own fetch, which Corepack downloads pnpm with, ignores HTTPS_PROXY unless told to use it:
    // without it, Corepack goes straight for the registry, which the sandbox's network cannot resolve.
    expect(args).toContain("--env NODE_USE_ENV_PROXY=1");
  });

  it.each([
    ["npm", "npm ci --prefix /deps --ignore-scripts --no-audit --no-fund"],
    ["pnpm", "corepack pnpm install --dir /deps --frozen-lockfile --ignore-scripts"],
    ["yarn", "yarn install --cwd /deps --frozen-lockfile --ignore-scripts --non-interactive"],
  ] as const)("installs with %s from the lockfile exactly, without install scripts", async (manager, command) => {
    const { deps, calls } = fakeRuntime();
    const lockfile = { npm: "package-lock.json", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock" }[manager];
    await writeFile(join(folders.workspace, lockfile), "{}");
    await installDependencies(deps, folders, { manager, files: ["package.json", lockfile], hasTestScript: true });
    expect(calls[0]?.join(" ").endsWith(`${NODE} ${command}`)).toBe(true);
  });

  it.each([
    [
      "an install that fails, with its last line, cleaned",
      { exitCode: 1, stderr: "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/no-such-package\u001B[0m\n\n" },
      "npm could not install the dependencies (exit code 1): npm error 404 Not Found - GET https://registry.npmjs.org/no-such-package[0m",
    ],
    ["an install that takes too long", { timedOut: true }, "npm took too long to install the dependencies"],
    [
      "a crash with the line that names the error, not Node.js's version line after its stack",
      {
        exitCode: 1,
        stderr:
          "node:internal/modules/run_main:123\n    triggerUncaughtException(\n    ^\n\nError: EACCES: permission denied, access '/tmp/corepack/v1/pnpm/12.29.0/pnpm-native'\n    at async Object.access (node:internal/fs/promises:606:10) {\n  errno: -13,\n  code: 'EACCES'\n}\n\nNode.js v24.22.3\n",
      },
      "npm could not install the dependencies (exit code 1): Error: EACCES: permission denied, access '/tmp/corepack/v1/pnpm/12.29.0/pnpm-native'",
    ],
  ])("reports %s", async (_description, outcome, error) => {
    const { deps } = fakeRuntime(outcome);
    expect(await installDependencies(deps, folders, NPM)).toEqual({ ok: false, error });
  });
});

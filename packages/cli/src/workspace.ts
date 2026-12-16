// The workspace of a run (Section 8.3): a fresh, shallow clone of the
// repository's default branch, in a private folder of its own under
// ~/.greenwright/runs, next to an empty folder for its dependencies. The clone
// is made on the host, but nothing in it runs there: git is kept away from the
// user's own git configuration and hooks, follows no submodules and fetches no
// large files, and speaks only the protocols it is given (HTTPS). The token
// travels in git's environment, never in its arguments, where another user
// could read it; it can only read the repository.
import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makePrivate } from "@greenwright/platform";
import type { RunProcess } from "@greenwright/sandbox";

/** What preparing a workspace needs. */
export interface WorkspaceDeps {
  readonly run: RunProcess;
  /** The user's home directory: workspaces live in ~/.greenwright/runs. */
  readonly home: string;
  /** Where to clone `repo` from; GitHub over HTTPS unless given (tests give a local repository). */
  readonly remoteUrl?: (repo: string) => string;
  /** The protocols git may use: HTTPS unless given (tests give "file"). */
  readonly protocols?: readonly string[];
  /** The random part of the folder's name; tests give a fixed one. */
  readonly randomId?: () => string;
}

/** The repository to clone, and a token that can read it. */
export interface WorkspaceRequest {
  /** "owner/name". */
  readonly repo: string;
  readonly number: number;
  /** An installation token with contents: read. */
  readonly token: string;
  /** A commit to check out instead of the default branch's latest: the base frozen with an approved spec. */
  readonly commit?: string;
}

/** A prepared workspace. */
export interface Workspace {
  /** The run's own folder, which holds the two below. */
  readonly dir: string;
  /** The clone, mounted into sandboxes as /workspace. */
  readonly workspace: string;
  /** The installed dependencies, mounted into sandboxes; empty until the install. */
  readonly dependencies: string;
  /** The commit that was cloned: the baseline is the state of this commit. */
  readonly commit: string;
  /** Removes the whole folder. Safe to call more than once; never throws. */
  remove(): Promise<void>;
}

/** A full commit id: SHA-1, or SHA-256. */
const COMMIT_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** A clone of even a large repository's latest commit takes seconds; five minutes is plenty. */
const CLONE_TIMEOUT_MS = 300_000;

/**
 * git's environment for a run: none of the user's or the system's git
 * configuration (which could set hooks, helpers or rewrites), no prompts, no
 * large files, and, when given, the token as an HTTP header for GitHub only.
 * `emptyConfig` is an empty file that stands in for the user's configuration:
 * not the null device, which git for Windows cannot open as a file.
 */
function gitEnv(emptyConfig: string, token?: string): Record<string, string> {
  const env: Record<string, string> = {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_TERMINAL_PROMPT: "0",
    GIT_LFS_SKIP_SMUDGE: "1",
  };
  if (token !== undefined) {
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    Object.assign(env, {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    });
  }
  return env;
}

/** `text` without the token in any form git could print it. */
function withoutToken(text: string, token: string): string {
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return text.split(token).join("[token]").split(basic).join("[token]");
}

/**
 * Clones `request.repo` into a new, private workspace. On any failure the
 * folder is removed again, and the error never contains the token. Never throws.
 */
export async function prepareWorkspace(
  deps: WorkspaceDeps,
  request: WorkspaceRequest,
): Promise<{ readonly ok: true; readonly value: Workspace } | { readonly ok: false; readonly error: string }> {
  if (request.commit !== undefined && !COMMIT_ID.test(request.commit)) {
    return { ok: false, error: `"${request.commit.slice(0, 80)}" is not a full commit id` };
  }
  const randomId = deps.randomId ?? (() => randomBytes(4).toString("hex"));
  const runs = join(deps.home, ".greenwright", "runs");
  const dir = join(runs, `${request.repo.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${request.number}-${randomId()}`);
  const workspace = join(dir, "workspace");
  const dependencies = join(dir, "deps");
  const remove = () => rm(dir, { recursive: true, force: true }).catch(() => {});

  try {
    // The runs folder and the run's own folder are private: a private
    // repository's code is in there.
    for (const folder of [runs, dir]) {
      const created = await mkdir(folder, { recursive: true, mode: 0o700 });
      if (created !== undefined) {
        const privacy = await makePrivate(folder, "directory");
        if (!privacy.ok) {
          await remove();
          return { ok: false, error: privacy.message };
        }
      }
    }
    await mkdir(dependencies, { mode: 0o700 });
    const emptyConfig = join(dir, "empty.gitconfig");
    await writeFile(emptyConfig, "", { mode: 0o600 });

    const protocols = deps.protocols ?? ["https"];
    const url = (deps.remoteUrl ?? ((repo: string) => `https://github.com/${repo}.git`))(request.repo);
    // Only the protocols given; no others, whatever the repository asks.
    const allowed = ["-c", "protocol.allow=never", ...protocols.flatMap((protocol) => ["-c", `protocol.${protocol}.allow=always`])];
    const env = gitEnv(emptyConfig, request.token);
    const clone =
      request.commit === undefined
        ? await deps.run(
            "git",
            [
              ...allowed,
              "clone",
              // The latest commit of the default branch, nothing else.
              "--depth",
              "1",
              "--single-branch",
              "--no-tags",
              "--no-recurse-submodules",
              // No hooks from a template directory.
              "--template=",
              "--quiet",
              url,
              workspace,
            ],
            { timeoutMs: CLONE_TIMEOUT_MS, env },
          )
        : await fetchCommit(deps.run, allowed, env, url, workspace, request.commit);
    if (!clone.ok || clone.value.exitCode !== 0 || clone.value.timedOut) {
      await remove();
      const why = clone.ok ? (clone.value.timedOut ? "it took too long" : (clone.value.stderr.trim().split("\n").at(-1) ?? "")) : clone.error;
      return { ok: false, error: `could not clone ${request.repo}: ${withoutToken(why, request.token)}` };
    }

    const head = await deps.run("git", ["-C", workspace, "rev-parse", "HEAD"], { timeoutMs: 30_000, env: gitEnv(emptyConfig) });
    const commit = head.ok ? head.value.stdout.trim() : "";
    if (!COMMIT_ID.test(commit) || (request.commit !== undefined && commit !== request.commit)) {
      await remove();
      return { ok: false, error: `could not read which commit of ${request.repo} was cloned` };
    }
    return { ok: true, value: { dir, workspace, dependencies, commit, remove } };
  } catch (error) {
    await remove();
    return {
      ok: false,
      error: `could not prepare a workspace for ${request.repo}: ${withoutToken(error instanceof Error ? error.message : String(error), request.token)}`,
    };
  }
}

/**
 * The commit `commit` alone, checked out in a new repository at `workspace`:
 * an empty repository (no hooks from a template), one shallow fetch of
 * exactly that commit, and a checkout of what was fetched. GitHub serves a
 * commit by its id when it is reachable from a branch. Ends with the last
 * step's outcome, like the clone.
 */
async function fetchCommit(
  run: RunProcess,
  allowed: readonly string[],
  env: Readonly<Record<string, string>>,
  url: string,
  workspace: string,
  commit: string,
): ReturnType<RunProcess> {
  const steps: (readonly string[])[] = [
    ["init", "--quiet", "--template=", workspace],
    [...allowed, "-C", workspace, "fetch", "--depth", "1", "--no-tags", "--no-recurse-submodules", "--quiet", url, commit],
    ["-C", workspace, "checkout", "--quiet", "--detach", "FETCH_HEAD"],
  ];
  let outcome: Awaited<ReturnType<RunProcess>> = { ok: false, error: "git did not run" };
  for (const args of steps) {
    outcome = await run("git", args, { timeoutMs: CLONE_TIMEOUT_MS, env });
    if (!outcome.ok || outcome.value.exitCode !== 0 || outcome.value.timedOut) {
      return outcome;
    }
  }
  return outcome;
}

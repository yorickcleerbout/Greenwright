import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isPrivate } from "@greenwright/platform/testing";
import { runProcess, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareWorkspace } from "../src/workspace.js";

const TOKEN = "ghs_test-only-installation-token";
const REQUEST = { repo: "acme/shop", number: 7, token: TOKEN };

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-workspace-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** A fake git that records its calls; clone ends with `cloneExit`, and HEAD is a fixed commit. */
function fakeGit(cloneExit = 0, stderr = "") {
  const calls: { args: readonly string[]; env: Readonly<Record<string, string>> | undefined }[] = [];
  const run: RunProcess = async (_command, args, options) => {
    calls.push({ args, env: options.env });
    const head = args.includes("rev-parse");
    const answer: ProcessOutcome = {
      ok: true,
      value: { exitCode: head ? 0 : cloneExit, stdout: head ? `${"a".repeat(40)}\n` : "", stderr, timedOut: false, truncated: false },
    };
    return answer;
  };
  return { run, calls };
}

describe("prepareWorkspace", () => {
  it("clones only the latest commit of the default branch, over HTTPS, without submodules, hooks or large files", async () => {
    const git = fakeGit();
    await prepareWorkspace({ run: git.run, home, randomId: () => "00000001" }, REQUEST);

    const clone = git.calls[0];
    expect(clone?.args).toEqual([
      "-c",
      "protocol.allow=never",
      "-c",
      "protocol.https.allow=always",
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--no-tags",
      "--no-recurse-submodules",
      "--template=",
      "--quiet",
      "https://github.com/acme/shop.git",
      join(home, ".greenwright", "runs", "acme-shop-7-00000001", "workspace"),
    ]);
    expect(clone?.env).toMatchObject({ GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1" });
  });

  it("gives git an empty file of its own as its global configuration, on every system", async () => {
    const git = fakeGit();
    await prepareWorkspace({ run: git.run, home, randomId: () => "00000001" }, REQUEST);

    // Not the null device, which git for Windows cannot open as a file.
    const emptyConfig = join(home, ".greenwright", "runs", "acme-shop-7-00000001", "empty.gitconfig");
    expect(git.calls.map((call) => call.env?.GIT_CONFIG_GLOBAL)).toEqual([emptyConfig, emptyConfig]);
  });

  it("hands git the token in its environment, as a header for GitHub only, never as an argument", async () => {
    const git = fakeGit();
    await prepareWorkspace({ run: git.run, home }, REQUEST);

    const clone = git.calls[0];
    expect(clone?.args.join(" ")).not.toContain(TOKEN);
    expect(clone?.env).toMatchObject({
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`,
    });
  });

  it("reports a clone that fails, without the token, and leaves nothing behind", async () => {
    const basic = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
    const git = fakeGit(128, `fatal: could not read from remote with ${TOKEN} and ${basic}\n`);

    const prepared = await prepareWorkspace({ run: git.run, home, randomId: () => "00000001" }, REQUEST);
    expect(prepared).toEqual({ ok: false, error: "could not clone acme/shop: fatal: could not read from remote with [token] and [token]" });
    expect(existsSync(join(home, ".greenwright", "runs", "acme-shop-7-00000001"))).toBe(false);
  });

  it("refuses a commit that is not a full commit id, before running git", async () => {
    const git = fakeGit();
    expect(await prepareWorkspace({ run: git.run, home }, { ...REQUEST, commit: "main" })).toEqual({ ok: false, error: '"main" is not a full commit id' });
    expect(git.calls).toEqual([]);
  });

  describe("with real git, from a local repository", () => {
    /** A repository with one commit, as a bare remote; returns its file:// address and the commit. */
    async function remoteRepository(): Promise<{ url: string; commit: string }> {
      const source = join(home, "source");
      const git = (...args: string[]) =>
        execFileSync("git", args, {
          cwd: source,
          env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: "",
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@example.com",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@example.com",
          },
        });
      execFileSync("git", ["init", "--quiet", source]);
      await writeFile(join(source, "package.json"), '{ "name": "shop" }\n');
      git("add", ".");
      git("commit", "--quiet", "-m", "first");
      const commit = git("rev-parse", "HEAD").toString().trim();
      execFileSync("git", ["clone", "--quiet", "--bare", source, join(home, "remote.git")]);
      return { url: pathToFileURL(join(home, "remote.git")).href, commit };
    }

    it("clones into a private folder, says which commit, and removes it all when asked", async () => {
      const remote = await remoteRepository();
      const prepared = await prepareWorkspace({ run: runProcess, home, remoteUrl: () => remote.url, protocols: ["file"] }, REQUEST);

      // The error first, so a failing clone says why.
      expect(prepared.ok ? "" : prepared.error).toBe("");
      expect(prepared).toMatchObject({ ok: true, value: { commit: remote.commit } });
      if (!prepared.ok) return;
      expect(await readFile(join(prepared.value.workspace, "package.json"), "utf8")).toBe('{ "name": "shop" }\n');
      expect(existsSync(prepared.value.dependencies)).toBe(true);
      expect(await isPrivate(prepared.value.dir, "directory")).toBe(true);

      await prepared.value.remove();
      expect(existsSync(prepared.value.dir)).toBe(false);
    });

    it("checks out exactly the commit it is given, when one is, even after the branch has moved on", async () => {
      const remote = await remoteRepository();
      const source = join(home, "source");
      const git = (...args: string[]) =>
        execFileSync("git", args, {
          cwd: source,
          env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: "",
            GIT_AUTHOR_NAME: "t",
            GIT_AUTHOR_EMAIL: "t@example.com",
            GIT_COMMITTER_NAME: "t",
            GIT_COMMITTER_EMAIL: "t@example.com",
          },
        });
      await writeFile(join(source, "package.json"), '{ "name": "shop", "version": "2.0.0" }\n');
      git("commit", "--quiet", "-am", "second");
      git("push", "--quiet", join(home, "remote.git"), "HEAD");

      const prepared = await prepareWorkspace(
        { run: runProcess, home, remoteUrl: () => remote.url, protocols: ["file"] },
        { ...REQUEST, commit: remote.commit },
      );
      expect(prepared.ok ? "" : prepared.error).toBe("");
      expect(prepared).toMatchObject({ ok: true, value: { commit: remote.commit } });
      if (!prepared.ok) return;
      expect(await readFile(join(prepared.value.workspace, "package.json"), "utf8")).toBe('{ "name": "shop" }\n');
      await prepared.value.remove();
    });

    it("refuses a protocol it was not given", async () => {
      const remote = await remoteRepository();
      const prepared = await prepareWorkspace({ run: runProcess, home, remoteUrl: () => remote.url }, REQUEST);
      expect(prepared).toMatchObject({ ok: false, error: expect.stringContaining("could not clone acme/shop") });
    });
  });
});

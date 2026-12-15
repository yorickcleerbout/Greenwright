// Builds the real package from this workspace, then runs it as npm would
// install it: the command, the agents' files and the proxies' scripts must
// all be found from their new places.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPackage, type BuildResult } from "../src/index.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

let scratch: string;
let out: string;
let built: BuildResult;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gw-release-"));
  out = join(scratch, "greenwright");
  built = await buildPackage({ root: ROOT, out, version: "0.26.0" });
  if (!built.ok) return;
  // What `npm install greenwright` would add: its dependencies in node_modules,
  // here linked to the workspace's own copies. A junction needs no privileges on Windows.
  const fromConfig = createRequire(join(ROOT, "packages", "config", "package.json"));
  await mkdir(join(out, "node_modules"));
  for (const name of ["zod", "yaml"]) {
    await symlink(dirname(fromConfig.resolve(`${name}/package.json`)), join(out, "node_modules", name), "junction");
  }
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** Every file under `directory`, relative to it, with "/". */
async function filesIn(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1).replaceAll("\\", "/"));
}

describe("buildPackage", () => {
  it("writes the manifest, the command, and every package's code as JavaScript, without its tests or the release tooling", async () => {
    expect(built).toMatchObject({ ok: true });
    const manifest = JSON.parse(await readFile(join(out, "package.json"), "utf8"));
    expect(manifest).toMatchObject({ name: "greenwright", version: "0.26.0", bin: { greenwright: "bin/greenwright.mjs" } });

    const files = (await filesIn(out)).filter((file) => !file.startsWith("node_modules/"));
    expect(files).toEqual(expect.arrayContaining(["package.json", "README.md", "LICENSE", "bin/greenwright.mjs", "lib/cli/src/main.js", "lib/config/src/index.js", "lib/agents/agents/builder.md", "lib/agents/src/sandbox/agent-loop.mjs", "lib/proxy/src/model-proxy.ts"]));
    expect(files.filter((file) => file.includes("/test/") || file.startsWith("lib/release/") || file.endsWith("tsconfig.json"))).toEqual([]);
    expect(built.ok && built.files).toBe(files.length);
  });

  it("runs as the greenwright command", async () => {
    expect(built).toMatchObject({ ok: true });
    const run = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
      execFile(process.execPath, [join(out, "bin", "greenwright.mjs"), "no-such-command"], { cwd: scratch }, (error, stdout) => {
        resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout });
      });
    });
    expect(run.stdout).toContain("Usage:");
    expect(run.code).toBe(2);
  });

  it("prints the version it was built as", async () => {
    expect(built).toMatchObject({ ok: true });
    const stdout = await new Promise<string>((resolve) => {
      execFile(process.execPath, [join(out, "bin", "greenwright.mjs"), "--version"], { cwd: scratch }, (_error, output) => resolve(output));
    });
    expect(stdout.trim()).toBe("greenwright 0.26.0");
  });

  it("finds the agents' instructions and the proxies' scripts from their new places", async () => {
    expect(built).toMatchObject({ ok: true });
    const agents = await import(pathToFileURL(join(out, "lib", "agents", "src", "index.js")).href);
    expect(agents.INTAKE_SYSTEM).toMatch(/\S/);
    expect(agents.AGENT_LOOP).toMatch(/\S/);

    const proxy = await import(pathToFileURL(join(out, "lib", "proxy", "src", "index.js")).href);
    const sandbox = await import(pathToFileURL(join(out, "lib", "sandbox", "src", "index.js")).href);
    expect(await proxy.writeModelProxyScripts(join(scratch, "model"))).toEqual({ ok: true });
    expect(await sandbox.writeEgressProxyScripts(join(scratch, "egress"))).toEqual({ ok: true });
  });

  it("refuses a folder that already holds something, rather than mix an old build into the new one", async () => {
    const used = join(scratch, "used");
    await mkdir(used);
    await writeFile(join(used, "stale.js"), "");
    expect(await buildPackage({ root: ROOT, out: used, version: "0.26.0" })).toEqual({ ok: false, error: `${used} is not empty; build into a new folder` });
  });
});

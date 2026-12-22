import { generateKeyPairSync } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureDashboardToken, renderHostConfig, writeNewHostConfig, writeNewPrivateKey } from "@greenwright/config";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { makePrivate } from "@greenwright/platform";
import { IS_WINDOWS, makeReadableByOthers } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runDoctor, type DoctorDeps } from "../src/doctor.js";

/** A fresh RSA key for this test run, in memory. */
const { privateKey: PRIVATE_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

/** A models and agents section, as in a host config ready for agent runs. */
const AGENT_SETTINGS = `
models:
  claude-haiku-5-5:
    provider: anthropic
    prices: { input: 0.10, output: 0.50, cache_write: 0.20, cache_read: 0.01 }
agents:
  intake: { model: claude-haiku-5-5 }
  spec_writer: { model: claude-haiku-5-5 }
  planner: { model: claude-haiku-5-5 }
  builder: { model: claude-haiku-5-5 }
  reviewer: { model: claude-haiku-5-5 }
`;

/** How the runtime is described on this system: Podman runs in a virtual machine on macOS and Windows. */
const RUNTIME = process.platform === "darwin" || process.platform === "win32" ? "rootless podman in a virtual machine" : "rootless podman";

/** How doctor says to install Podman on this system. */
const INSTALL =
  process.platform === "darwin"
    ? "brew install podman, then podman machine init and podman machine start"
    : process.platform === "win32"
      ? "winget install RedHat.Podman, then podman machine init and podman machine start"
      : "sudo apt install podman";

const API_KEY = "sk-ant-test-only-not-a-real-key-0123456789";

const APP = {
  id: 123456,
  slug: "greenwright-test",
  name: "Greenwright (test)",
  html_url: "https://github.com/apps/greenwright-test",
  owner: { login: "acme" },
  installations_count: 1,
};

/** A temporary home with the files `greenwright init` would have written. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-doctor-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }) + AGENT_SETTINGS, {
    home,
  });
  await writeFile(join(home, ".greenwright", "anthropic.key"), `${API_KEY}\n`, { mode: 0o600 });
  await privateFile(join(home, ".greenwright", "anthropic.key"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Makes a file the test wrote private, by this platform's rule; fails the test if it cannot. */
async function privateFile(path: string): Promise<void> {
  const privacy = await makePrivate(path, "file");
  if (!privacy.ok) throw new Error(privacy.message);
}

/** What the fake container runtime says: rootless or not installed, and how the networks stand. */
interface FakeRuntime {
  readonly podman?: "rootless" | "root" | "missing";
  readonly networks?: Readonly<Record<string, string>>;
}

/** Doctor's outside world: a fake GitHub that answers GET /app with `status`, a fake Podman, and a recorded terminal. */
function world(status = 200, nodeVersion = "24.11.0", runtime: FakeRuntime = {}, env: Record<string, string> = {}) {
  const printed: string[] = [];
  const asked: string[] = [];
  const podman = runtime.podman ?? "rootless";
  const networks = runtime.networks ?? { "greenwright-model": "true false", "greenwright-egress": "true false" };
  const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } });
  const ran: string[] = [];
  const run: RunProcess = async (command, args) => {
    ran.push(`${command} ${args.join(" ")}`);
    if (command !== "podman" || podman === "missing") return { ok: false, error: `could not start ${command}` };
    if (args[0] === "info") return reply(0, podman === "rootless" ? "true\n" : "false\n");
    const name = args.at(-1) ?? "";
    if (args[0] === "network" && args[1] === "inspect") return name in networks ? reply(0, `${networks[name]}\n`) : reply(125);
    return reply(0);
  };
  const deps: DoctorDeps = {
    home,
    env,
    nodeVersion,
    run,
    print: (line) => printed.push(line),
    // Never the real port: a real start may be serving its dashboard there.
    probe: async () => "free",
    fetch: async (input) => {
      asked.push(String(input));
      return new Response(JSON.stringify(status === 200 ? APP : { message: "A JSON web token could not be decoded" }), { status });
    },
  };
  return { deps, printed, asked, ran };
}

describe("runDoctor", () => {
  it("checks everything and reports all is well", async () => {
    const { deps, printed } = world();
    expect(await runDoctor(deps)).toBe(0);
    expect(printed).toEqual([
      "✓ Node.js 24.11.0",
      "✓ ~/.greenwright is private to you",
      "✓ No store yet at ~/.greenwright/state.db; greenwright watch creates it",
      "✓ Host config is valid",
      "✓ Private key ~/.greenwright/app.pem is readable by its owner only",
      "✓ GitHub recognises Greenwright (test) (App ID 123456), installed on 1 account(s)",
      "✓ Every agent has a model with known prices (claude-haiku-5-5)",
      "✓ Anthropic API key from ~/.greenwright/anthropic.key, readable by its owner only",
      `✓ Container runtime: ${RUNTIME}`,
      "✓ Sandbox networks greenwright-model and greenwright-egress are internal, without DNS",
      "✓ Port 7333 is free for the dashboard, which greenwright start serves",
      "All checks passed.",
    ]);
  });

  it("says how the dashboard stands: served, turned off, kept from its port by another program, or with a token that is not private", async () => {
    const dashboard = async (probe: NonNullable<DoctorDeps["probe"]>) => {
      const { deps, printed } = world();
      const code = await runDoctor({ ...deps, probe });
      return { code, said: printed.filter((line) => /dashboard/i.test(line)) };
    };
    expect(await dashboard(async () => "ours")).toEqual({ code: 0, said: ["✓ The dashboard answers on http://127.0.0.1:7333"] });
    expect(await dashboard(async () => "other")).toEqual({
      code: 0,
      said: [
        "! Port 7333, the dashboard's, is answered by something else, so greenwright start cannot serve the dashboard: set another dashboard.port in ~/.greenwright/config.yml",
      ],
    });

    await ensureDashboardToken({ home });
    await makeReadableByOthers(join(home, ".greenwright", "dashboard.token"), "file");
    const open = await dashboard(async () => "ours");
    expect(open.code).toBe(1);
    expect(open.said).toEqual([expect.stringMatching(/^✗ Dashboard token: /)]);

    await rm(join(home, ".greenwright", "config.yml"));
    await writeNewHostConfig(
      "~/.greenwright/config.yml",
      `${renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" })}${AGENT_SETTINGS}dashboard:\n  enabled: false\n`,
      { home },
    );
    expect(await dashboard(async () => "other")).toEqual({ code: 0, said: ["✓ The dashboard is turned off (dashboard.enabled)"] });
  });

  it("keeps checking after a problem, and reports every one", async () => {
    await makeReadableByOthers(join(home, ".greenwright"), "directory");
    const { deps, printed } = world(200, "22.12.0");

    expect(await runDoctor(deps)).toBe(1);
    expect(printed.filter((line) => line.startsWith("✗"))).toEqual([
      "✗ Node.js 22.12.0 is too old; Greenwright needs 24 or later",
      expect.stringContaining(IS_WINDOWS ? "grants access to other accounts" : "~/.greenwright can be changed by other users (mode 777)"),
    ]);
    expect(printed).toContain("✓ Host config is valid");
    expect(printed.at(-1)).toBe("2 problem(s) found.");
  });

  // Listing versus changing is a Linux and macOS idea; on Windows any access
  // for others is refused, as the test above shows.
  it.skipIf(IS_WINDOWS)("passes with a warning when others can list the directory", async () => {
    await chmod(join(home, ".greenwright"), 0o755);
    const { deps, printed } = world();

    expect(await runDoctor(deps)).toBe(0);
    expect(printed.at(-1)).toBe("All checks passed, with 1 warning(s).");
  });

  it("does not ask GitHub anything when the host config is missing", async () => {
    await rm(join(home, ".greenwright", "config.yml"));
    const { deps, printed, asked } = world();

    expect(await runDoctor(deps)).toBe(1);
    expect(printed.join("\n")).toContain("run greenwright init first");
    expect(asked).toEqual([]);
  });

  it("checks an existing store, and refuses one from another version", async () => {
    const other = new DatabaseSync(join(home, ".greenwright", "state.db"));
    other.exec("PRAGMA user_version = 99");
    other.close();
    await privateFile(join(home, ".greenwright", "state.db"));
    const { deps, printed } = world();

    expect(await runDoctor(deps)).toBe(1);
    expect(printed.find((line) => line.startsWith("✗ Store:"))).toContain("different version");
  });

  it("warns about a store others can read", async () => {
    await writeFile(join(home, ".greenwright", "state.db"), "");
    await makeReadableByOthers(join(home, ".greenwright", "state.db"), "file");
    const { deps, printed } = world();

    expect(await runDoctor(deps)).toBe(0);
    if (IS_WINDOWS) {
      expect(printed.find((line) => line.startsWith("! Store ~/.greenwright/state.db:"))).toContain("icacls");
    } else {
      expect(printed).toContain(
        `! Store ~/.greenwright/state.db can be read by other users (mode 644); fix it with: chmod 600 ${join(home, ".greenwright", "state.db")}`,
      );
    }
  });

  it("reports GitHub's refusal of the App's key", async () => {
    const { deps, printed } = world(401);
    expect(await runDoctor(deps)).toBe(1);
    expect(printed.some((line) => line.startsWith("✗") && line.includes("401"))).toBe(true);
  });

  describe("what agent runs need", () => {
    it("warns, without failing, when agents have no model and there is no API key yet", async () => {
      await rm(join(home, ".greenwright", "config.yml"));
      await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }), { home });
      await rm(join(home, ".greenwright", "anthropic.key"));
      const { deps, printed } = world();

      expect(await runDoctor(deps)).toBe(0);
      expect(printed).toContain(
        "! No model yet for the intake, spec_writer, planner, builder, reviewer agent(s) (agents: in ~/.greenwright/config.yml); agents cannot run until each has one",
      );
      expect(printed.find((line) => line.startsWith("! No Anthropic API key"))).toContain("set ANTHROPIC_API_KEY, or save the key in");
    });

    it("uses the key from ANTHROPIC_API_KEY when it is set", async () => {
      const { deps, printed } = world(200, "24.11.0", {}, { ANTHROPIC_API_KEY: API_KEY });
      await runDoctor(deps);
      expect(printed).toContain("✓ Anthropic API key from ANTHROPIC_API_KEY");
    });

    it("refuses an API key file others can read", async () => {
      await makeReadableByOthers(join(home, ".greenwright", "anthropic.key"), "file");
      const { deps, printed } = world();

      expect(await runDoctor(deps)).toBe(1);
      expect(printed.find((line) => line.startsWith("✗ Anthropic API key"))).toContain(IS_WINDOWS ? "icacls" : "chmod 600");
    });

    it("warns when no container runtime is installed", async () => {
      const { deps, printed } = world(200, "24.11.0", { podman: "missing" });
      expect(await runDoctor(deps)).toBe(0);
      expect(printed).toContain(`! No container runtime found; install Podman (for example: ${INSTALL}), since agents run in containers`);
    });

    it("refuses a container runtime that runs as root", async () => {
      const { deps, printed } = world(200, "24.11.0", { podman: "root" });
      expect(await runDoctor(deps)).toBe(1);
      expect(printed.find((line) => line.startsWith("✗ Container runtime"))).toContain("runs as root");
    });

    it("is content with networks that do not exist yet, and creates none", async () => {
      const { deps, printed, ran } = world(200, "24.11.0", { networks: {} });
      expect(await runDoctor(deps)).toBe(0);
      expect(printed).toContain("✓ Sandbox networks are created when they are first needed");
      expect(ran.filter((call) => call.includes("network create"))).toEqual([]);
    });

    it("refuses a sandbox network with its own DNS, and says how to fix it", async () => {
      const { deps, printed } = world(200, "24.11.0", { networks: { "greenwright-model": "true false", "greenwright-egress": "true true" } });
      expect(await runDoctor(deps)).toBe(1);
      expect(printed).toContain(
        "✗ The network greenwright-egress is not internal without DNS; remove it (podman network rm greenwright-egress) and Greenwright creates it again",
      );
    });
  });

  describe("services from the per-repository guide (ADR-0023)", () => {
    /** Writes `name` in `folder` under the home. */
    const touch = async (folder: string[], name: string) => {
      await mkdir(join(home, ...folder), { recursive: true });
      await writeFile(join(home, ...folder, name), "");
    };

    it("warns about each one still installed next to greenwright service's own on Linux, and says nothing while that is not installed", async () => {
      await touch([".config", "systemd", "user"], "greenwright-acme-shop.service");
      await touch([".config", "systemd", "user"], "other.service");
      const before = world();
      await runDoctor({ ...before.deps, platform: "linux" });
      expect(before.printed.filter((line) => line.startsWith("!"))).toEqual([]);

      await touch([".config", "systemd", "user"], "greenwright.service");
      const { deps, printed } = world();
      expect(await runDoctor({ ...deps, platform: "linux" })).toBe(0);
      expect(printed.filter((line) => line.startsWith("!"))).toEqual([
        "! greenwright-acme-shop.service, from the per-repository service guide, runs next to greenwright.service, which serves every repository: remove it with systemctl --user disable --now greenwright-acme-shop.service, then delete the file",
      ]);
    });

    it("warns about launch agents on macOS", async () => {
      const { deps, printed } = world();
      await touch(["Library", "LaunchAgents"], "dev.greenwright.start.plist");
      await touch(["Library", "LaunchAgents"], "dev.greenwright.acme-shop.plist");

      await runDoctor({ ...deps, platform: "darwin" });
      expect(printed.filter((line) => line.startsWith("!"))).toEqual([
        '! dev.greenwright.acme-shop, from the per-repository service guide, runs next to dev.greenwright.start, which serves every repository: remove it with launchctl bootout "gui/$(id -u)/dev.greenwright.acme-shop", then delete its plist',
      ]);
    });

    it("warns about scheduled tasks on Windows, listed through Task Scheduler's interface", async () => {
      const { deps, printed } = world();
      const reply = (stdout: string): ProcessOutcome => ({ ok: true, value: { exitCode: 0, stdout, stderr: "", timedOut: false, truncated: false } });
      const run: RunProcess = async (command, args) =>
        command === "powershell.exe"
          ? reply("Greenwright\r\nGreenwright acme-shop\r\nOther\r\n")
          : (deps.run ?? (async () => reply("")))(command, args, { timeoutMs: 1 });

      await runDoctor({ ...deps, run, platform: "win32" });
      expect(printed.filter((line) => line.startsWith("!"))).toEqual([
        '! The task "Greenwright acme-shop", from the per-repository service guide, runs next to the task "Greenwright", which serves every repository: remove it with Unregister-ScheduledTask -TaskName "Greenwright acme-shop"',
      ]);
    });
  });
});

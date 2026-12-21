import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addRepoToHostConfig, readHostConfig, renderHostConfig, writeNewHostConfig } from "@greenwright/config";
import { describe, expect, it } from "vitest";
import { commandDeps, runCli, type CliDeps } from "../src/cli.js";

/** Deps for commands that must fail before touching anything: every call is recorded. */
function recordingDeps() {
  const printed: string[] = [];
  const deps: CliDeps = {
    home: "/nonexistent-home-for-tests",
    env: {},
    print: (line) => printed.push(line),
    fetch: async () => {
      throw new Error("no command in these tests may call GitHub");
    },
    browser: () => {
      throw new Error("no command in these tests may start the browser step");
    },
    sleep: async () => {},
    signal: new AbortController().signal,
    // No command in these tests may start a real container runtime either.
    run: async (command) => ({ ok: false, error: `could not start ${command}` }),
  };
  return { deps, printed };
}

describe("runCli", () => {
  it.each([[[]], [["help"]], [["--help"]]])("shows the usage for %j", async (args) => {
    const { deps, printed } = recordingDeps();
    expect(await runCli(args, deps)).toBe(0);
    expect(printed.join("\n")).toContain("greenwright init --user");
  });

  it.each([[["--version"]], [["-v"]], [["version"]]])("prints the version for %j, and nothing else", async (args) => {
    const { deps, printed } = recordingDeps();
    expect(await runCli(args, { ...deps, version: "greenwright 0.26.0" })).toBe(0);
    expect(printed).toEqual(["greenwright 0.26.0"]);
  });

  it("lists --version, and --no-color for every command, in the usage", async () => {
    const { deps, printed } = recordingDeps();
    await runCli(["help"], deps);
    expect(printed.join("\n")).toContain("greenwright --version");
    expect(printed.join("\n")).toContain("  --no-color (with any command)                 print without colours");
  });

  it("writes what watch prints to the log given with --log, as well as to the terminal", async () => {
    const { deps, printed } = recordingDeps();
    const dir = await mkdtemp(join(tmpdir(), "greenwright-cli-log-"));
    try {
      const log = join(dir, "watch.log");
      // No setup on this home: watch stops at once, saying why.
      expect(await runCli(["watch", "--repo", "acme/shop", "--log", log], deps)).toBe(1);
      expect(printed.length).toBeGreaterThan(0);
      const lines = (await readFile(log, "utf8").catch(() => "")).trimEnd().split("\n");
      expect(lines.map((line) => line.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /, ""))).toEqual(printed);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("does not watch without the log it was asked to keep", async () => {
    const { deps, printed } = recordingDeps();
    const dir = await mkdtemp(join(tmpdir(), "greenwright-cli-log-"));
    try {
      // A folder that cannot exist: its parent is a file.
      await writeFile(join(dir, "a-file"), "");
      expect(await runCli(["watch", "--repo", "acme/shop", "--log", join(dir, "a-file", "watch.log")], deps)).toBe(1);
      expect(printed[0]).toMatch(/^✗ cannot open the log at /);
      expect(printed).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses an unknown command with exit code 2", async () => {
    const { deps, printed } = recordingDeps();
    expect(await runCli(["deploy"], deps)).toBe(2);
    expect(printed.join("\n")).toContain("Usage:");
  });

  it("refuses init with wrong arguments, before doing anything", async () => {
    const { deps, printed } = recordingDeps();
    expect(await runCli(["init", "--usr", "yorick"], deps)).toBe(2);
    expect(printed[0]).toMatch(/^✗ /);
  });

  it("runs check, which reports a missing setup instead of calling GitHub", async () => {
    const { deps, printed } = recordingDeps();
    expect(await runCli(["check"], deps)).toBe(1);
    expect(printed.join("\n")).toContain("run greenwright init first");
  });

  it("refuses check with arguments", async () => {
    const { deps } = recordingDeps();
    expect(await runCli(["check", "--now"], deps)).toBe(2);
  });

  it("refuses check with a --repo that is not owner/name", async () => {
    const { deps, printed } = recordingDeps();
    expect(await runCli(["check", "--repo", "not-a-repo"], deps)).toBe(2);
    expect(printed[0]).toMatch(/^✗ /);
  });

  describe("watch", () => {
    it.each([
      ["without --repo", ["watch"]],
      ["with an interval below 10 seconds", ["watch", "--repo", "acme/shop", "--interval", "5"]],
      ["with an interval that is not a whole number", ["watch", "--repo", "acme/shop", "--interval", "1e3"]],
      ["with a label GitHub would read as two labels", ["watch", "--repo", "acme/shop", "--label", "wright,bug"]],
    ])("refuses %s", async (_description, args) => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(args, deps)).toBe(2);
      expect(printed[0]).toMatch(/^✗ /);
    });

    it("runs watch, which reports a missing setup instead of calling GitHub", async () => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(["watch", "--repo", "acme/shop"], deps)).toBe(1);
      expect(printed.join("\n")).toContain("run greenwright init first");
    });
  });

  describe("start", () => {
    it("is in the usage", async () => {
      const { deps, printed } = recordingDeps();
      await runCli(["help"], deps);
      expect(printed.join("\n")).toContain("  greenwright start                             work on every repository this machine lists");
    });

    it.each([
      ["with --repo, which only watch takes", ["start", "--repo", "acme/shop"]],
      ["with an interval below 10 seconds", ["start", "--interval", "5"]],
    ])("refuses %s", async (_description, args) => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(args, deps)).toBe(2);
      expect(printed[0]).toMatch(/^✗ /);
    });

    it("runs start, which reports a missing setup instead of calling GitHub, to the log given with --log as well", async () => {
      const { deps, printed } = recordingDeps();
      const dir = await mkdtemp(join(tmpdir(), "greenwright-cli-log-"));
      try {
        const log = join(dir, "greenwright.log");
        expect(await runCli(["start", "--log", log], deps)).toBe(1);
        expect(printed.join("\n")).toContain("run greenwright init first");
        const lines = (await readFile(log, "utf8").catch(() => "")).trimEnd().split("\n");
        expect(lines.map((line) => line.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /, ""))).toEqual(printed);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  describe("service", () => {
    it("is in the usage", async () => {
      const { deps, printed } = recordingDeps();
      await runCli(["help"], deps);
      expect(printed.join("\n")).toContain("  greenwright service install [--dry-run]       run greenwright start as a service of this system");
    });

    it("refuses a missing action", async () => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(["service"], deps)).toBe(2);
      expect(printed[0]).toBe("✗ say install, uninstall or status");
    });

    it("sets up only the installed Greenwright, not the one these tests run", async () => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(["service", "install", "--dry-run"], deps)).toBe(1);
      expect(printed.at(-1)).toMatch(/^✗ (greenwright service install sets up the installed Greenwright|Run greenwright service install as yourself)/);
    });
  });

  describe("doctor", () => {
    it("refuses arguments", async () => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(["doctor", "--fix"], deps)).toBe(2);
      expect(printed[0]).toBe("✗ greenwright doctor takes no arguments");
    });

    it("runs doctor, which reports a missing setup without calling GitHub", async () => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(["doctor"], deps)).toBe(1);
      expect(printed.join("\n")).toContain("run greenwright init first");
    });
  });

  describe("repo add and repo remove", () => {
    it.each([
      ["no repo command", ["repo"]],
      ["another repo command", ["repo", "delete", "acme/shop"]],
      ["no repository", ["repo", "add"]],
      ["two repositories", ["repo", "add", "acme/shop", "acme/billing"]],
      ["something that is not owner/name", ["repo", "add", "not-a-repo"]],
    ])("refuses %s", async (_description, args) => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(args, deps)).toBe(2);
      expect(printed[0]).toMatch(/^✗ /);
    });

    it("runs repo add, which reports a missing setup without calling GitHub", async () => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(["repo", "add", "acme/shop"], deps)).toBe(1);
      expect(printed.join("\n")).toContain("run greenwright init first");
    });

    it("runs repo remove, which takes the repository out of this machine's list, without calling GitHub, and says what it leaves", async () => {
      const home = await mkdtemp(join(tmpdir(), "greenwright-repo-remove-"));
      try {
        await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }), { home });
        await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home });
        const { deps, printed } = recordingDeps();

        expect(await runCli(["repo", "remove", "Acme/Shop"], { ...deps, home })).toBe(0);
        expect(printed).toEqual([
          "✓ Took Acme/Shop out of ~/.greenwright/config.yml: watch no longer works on it on this machine",
          "  Left as they are: its .greenwright/config.yml, its issues and pull requests, and the App's access to it on GitHub",
          "  (to end that too, remove the repository from the App: GitHub → Settings → Applications → Configure).",
        ]);
        const config = await readHostConfig("~/.greenwright/config.yml", { home });
        expect(config.ok && config.value.repos).toEqual({});

        printed.length = 0;
        expect(await runCli(["repo", "remove", "acme/shop"], { ...deps, home })).toBe(0);
        expect(printed).toEqual(["✓ acme/shop is not listed in ~/.greenwright/config.yml: there is nothing to take out"]);
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    });

    it("runs repo remove, which reports a missing setup, and refuses it without exactly one owner/name", async () => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(["repo", "remove", "acme/shop"], deps)).toBe(1);
      expect(printed.join("\n")).toContain("run greenwright init first");

      for (const args of [
        ["repo", "remove"],
        ["repo", "remove", "acme/shop", "acme/billing"],
        ["repo", "remove", "not-a-repo"],
      ]) {
        printed.length = 0;
        expect(await runCli(args, deps)).toBe(2);
        expect(printed[0]).toMatch(/^✗ /);
      }
    });
  });

  describe("sandbox test", () => {
    it.each([
      ["no sandbox command", ["sandbox"]],
      ["another sandbox command", ["sandbox", "run", "--image", "x"]],
      ["no image", ["sandbox", "test"]],
      ["an extra word", ["sandbox", "test", "--image", "x", "extra"]],
      ["no image for the egress test", ["sandbox", "test-egress"]],
      ["prices without a model", ["sandbox", "test-model", "--image", "x", "--input-price", "1", "--output-price", "5"]],
      ["only one of the two prices", ["sandbox", "test-model", "--image", "x", "--model", "claude-haiku-test", "--input-price", "1"]],
      ["a price that is not a number", ["sandbox", "test-model", "--image", "x", "--model", "m", "--input-price", "abc", "--output-price", "5"]],
      ["a price of nothing", ["sandbox", "test-model", "--image", "x", "--model", "m", "--input-price", "0", "--output-price", "5"]],
      ["model options for another test", ["sandbox", "test", "--image", "x", "--model", "m"]],
    ])("refuses %s", async (_description, args) => {
      const { deps, printed } = recordingDeps();
      expect(await runCli(args, deps)).toBe(2);
      expect(printed[0]).toMatch(/^✗ /);
    });

    it("runs the model test, which asks for an API key before anything else", async () => {
      const { deps, printed } = recordingDeps();
      const args = [
        "sandbox",
        "test-model",
        "--image",
        `docker.io/library/node@sha256:${"e".repeat(64)}`,
        "--model",
        "claude-haiku-test",
        "--input-price",
        "1",
        "--output-price",
        "5",
      ];
      expect(await runCli(args, { ...deps, env: {} })).toBe(1);
      expect(printed.join("\n")).toContain("set ANTHROPIC_API_KEY");
    });

    it("runs the egress test, which reports a machine without a container runtime", async () => {
      const { deps, printed } = recordingDeps();
      const noRuntime = async (command: string) => ({ ok: false as const, error: `could not start ${command}` });
      expect(await runCli(["sandbox", "test-egress", "--image", `docker.io/library/node@sha256:${"e".repeat(64)}`], { ...deps, run: noRuntime })).toBe(1);
      expect(printed.join("\n")).toContain("install Podman");
    });

    it("runs the sandbox test, which reports a machine without a container runtime", async () => {
      const { deps, printed } = recordingDeps();
      const noRuntime = async (command: string) => ({ ok: false as const, error: `could not start ${command}` });
      expect(await runCli(["sandbox", "test", "--image", `docker.io/library/alpine@sha256:${"d".repeat(64)}`], { ...deps, run: noRuntime })).toBe(1);
      expect(printed.join("\n")).toContain("install Podman");
    });
  });

  describe("commandDeps", () => {
    it("gives every command a fetch that retries GitHub, waiting with the command's sleep and saying so", async () => {
      const { deps, printed } = recordingDeps();
      const answers = [new Response("{}", { status: 503 }), new Response('{"ok":true}', { status: 200 })];
      const waits: number[] = [];
      const given: CliDeps = {
        ...deps,
        fetch: async () => answers.shift()!,
        sleep: async (ms) => {
          waits.push(ms);
        },
      };
      const answer = await commandDeps(given).fetch("https://api.github.com/repos/o/r", { method: "GET" });
      expect(answer.status).toBe(200);
      expect(waits).toHaveLength(1);
      expect(printed).toEqual([expect.stringMatching(/^↻ GitHub answered HTTP 503 to GET \/repos\/o\/r: trying again in [\d.]+ s \(retry 1 of 4\)$/)]);
    });
  });
});
